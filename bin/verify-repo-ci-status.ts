#!/usr/bin/env node
// alfred-title: Verify Repo CI Status
// alfred-subtitle: GitHub Actions status of my repos, failed ones first, then newest

// Shows the last run of each GitHub Actions workflow in REPOS, on the default
// branch or a version tag, with how long its jobs worked and the failed jobs of
// broken ones. In a terminal, repo and workflow names are links.
// Uses gh and its login. Exits with 1 when a workflow failed or a repo
// couldn't be read.

import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify, styleText } from 'node:util';

// The repos to check. Add owner/name for one that isn't OWNER's.
const OWNER = 'goerwin';
const REPOS = [
  'dotfiles',
  'agentdesk',
  'daylier',
  'financer',
  'flyder',
  'mic-muter',
  'chatter',
  'key-remapper',
  'directory-validator',
  'goerwin.github.io',
];

const REQUEST_TIMEOUT_MS = 20_000;
const RUNS_PER_PAGE = 30;

// A bar gets one block per this many ms, or more when the longest wouldn't fit.
const BLOCK_MS = 30_000;
const MAX_BLOCKS = 20;

// A workflow that passed turns yellow, then red, when its jobs work this long.
const SLOW_MS = 3 * 60_000;
const VERY_SLOW_MS = 5 * 60_000;

// Worst first: a repo takes the worst state of its workflows.
const STATES = ['failed', 'cancelled', 'running', 'passed', 'none'] as const;
export type State = (typeof STATES)[number];

type Workflow = { id: number; name: string; path: string; state: string };

export type Run = {
  id: number;
  event: string;
  head_branch: string | null;
  head_sha: string;
  status: string;
  conclusion: string | null;
  run_started_at: string;
  html_url: string;
};

export type Job = {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
};

export type WorkflowResult = {
  name: string;
  state: State;
  startedAt: string;
  url: string;
  // How long its jobs worked; 0 while running.
  workedMs: number;
  // The jobs that broke the run, such as "ios failed".
  jobs: string[];
};

export type RepoResult = {
  repo: string;
  state: State;
  workflows: WorkflowResult[];
  // Why the repo couldn't be read.
  error?: string;
};

// Gets a GitHub REST API path as JSON.
export type Api = (path: string) => Promise<unknown>;

const run = promisify(execFile);

const ghApi: Api = async (path) => {
  try {
    const { stdout } = await run('gh', ['api', path], {
      timeout: REQUEST_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(ghError(error));
  }
};

// A failed gh call in one line.
export function ghError(error: unknown): string {
  const { code, killed, stderr, message } = error as {
    code?: unknown;
    killed?: boolean;
    stderr?: string;
    message?: string;
  };
  if (code === 'ENOENT') return "gh isn't installed";
  if (killed) return `no answer after ${REQUEST_TIMEOUT_MS / 1000}s`;
  const line = stderr?.trim().split('\n')[0] || message || String(error);
  return line.replace(/^gh: /, '');
}

// Whether a run says how the repo itself is doing: on the default branch or a
// version tag, and not from a pull request. A skipped run checked nothing.
export function counts(run: Run, defaultBranch: string): boolean {
  if (run.event.startsWith('pull_request')) return false;
  if (run.conclusion === 'skipped') return false;
  const ref = run.head_branch ?? '';
  return ref === defaultBranch || /^v\d/.test(ref);
}

export function runState({ status, conclusion }: Run): State {
  if (status !== 'completed') return 'running';
  if (conclusion === 'success' || conclusion === 'neutral') return 'passed';
  if (conclusion === 'cancelled') return 'cancelled';
  return 'failed';
}

function worst(states: State[]): State {
  return STATES.find((state) => states.includes(state)) ?? 'none';
}

// The workflow's last run that counts. When a full page has none (say, many
// pull requests), asks again for the default branch only.
async function lastRun(
  api: Api,
  runsPath: string,
  defaultBranch: string,
): Promise<Run | undefined> {
  const get = async (query: string) =>
    ((await api(`${runsPath}?${query}`)) as { workflow_runs: Run[] })
      .workflow_runs;
  const page = `per_page=${RUNS_PER_PAGE}`;
  const runs = await get(page);
  const found = runs.find((run) => counts(run, defaultBranch));
  if (found || runs.length < RUNS_PER_PAGE) return found;
  const branch = encodeURIComponent(defaultBranch);
  return (await get(`${page}&branch=${branch}`)).find((run) =>
    counts(run, defaultBranch),
  );
}

async function runJobs(api: Api, runPath: string): Promise<Job[]> {
  const { jobs } = (await api(`${runPath}/jobs?per_page=100`)) as {
    jobs: Job[];
  };
  return jobs;
}

// How long at least one job was working. Leaves out the time spent waiting for
// a machine, which GitHub includes in a run's total duration.
export function workedMs(jobs: Job[]): number {
  const spans = jobs
    .filter(({ conclusion }) => conclusion !== 'skipped')
    .map((job) => ({
      start: Date.parse(job.started_at ?? ''),
      end: Date.parse(job.completed_at ?? ''),
    }))
    .filter(({ start, end }) => end > start)
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let countedUntil = 0;
  for (const { start, end } of spans) {
    total += Math.max(0, end - Math.max(start, countedUntil));
    countedUntil = Math.max(countedUntil, end);
  }
  return total;
}

// The jobs that broke a run; none when the run failed before starting any.
function brokenJobs(jobs: Job[]): string[] {
  const broken = jobs.filter(
    ({ conclusion }) =>
      conclusion && !['success', 'neutral', 'skipped'].includes(conclusion),
  );
  // Cancelled jobs are usually a side effect of the one that failed.
  const failed = broken.filter(({ conclusion }) => conclusion !== 'cancelled');
  return (failed.length ? failed : broken).map(
    ({ name, conclusion }) =>
      `${name} ${conclusion === 'failure' ? 'failed' : conclusion?.replaceAll('_', ' ')}`,
  );
}

// Whether a run that started no jobs is out of date. GitHub adds such a run on
// every push while a workflow file is invalid, so one for an older commit means
// the file was fixed since. Without this, a fixed workflow that hasn't run
// again would stay red.
async function isFixed(
  api: Api,
  base: string,
  defaultBranch: string,
  { conclusion, head_branch, head_sha }: Run,
): Promise<boolean> {
  if (conclusion !== 'failure' || head_branch !== defaultBranch) return false;
  const branch = encodeURIComponent(defaultBranch);
  const { sha } = (await api(`${base}/commits/${branch}`)) as { sha: string };
  return sha !== head_sha;
}

function fullName(repo: string): string {
  return repo.includes('/') ? repo : `${OWNER}/${repo}`;
}

export async function checkRepo(api: Api, repo: string): Promise<RepoResult> {
  const base = `repos/${fullName(repo)}`;
  try {
    const [{ default_branch: defaultBranch }, { workflows }] =
      (await Promise.all([
        api(base),
        api(`${base}/actions/workflows?per_page=100`),
      ])) as [{ default_branch: string }, { workflows: Workflow[] }];

    const results = await Promise.all(
      workflows
        .filter(
          ({ state, path }) =>
            state === 'active' && !path.startsWith('dynamic/dependabot/'),
        )
        .map(async ({ id, name, path }): Promise<WorkflowResult[]> => {
          const last = await lastRun(
            api,
            `${base}/actions/workflows/${id}/runs`,
            defaultBranch,
          );
          if (!last) return [];
          const state = runState(last);
          const ran =
            state === 'running'
              ? []
              : await runJobs(api, `${base}/actions/runs/${last.id}`);
          let jobs = state === 'failed' ? brokenJobs(ran) : [];
          if (state === 'failed' && !jobs.length) {
            if (await isFixed(api, base, defaultBranch, last)) return [];
            jobs = ['no job started: check the workflow file'];
          }
          return [
            {
              // A workflow without a name is named after its path.
              name: name === path ? basename(path) : name,
              state,
              startedAt: last.run_started_at,
              url: last.html_url,
              workedMs: workedMs(ran),
              jobs,
            },
          ];
        }),
    );
    const found = results.flat();
    return {
      repo,
      state: worst(found.map(({ state }) => state)),
      workflows: found,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { repo, state: 'failed', workflows: [], error: message };
  }
}

// When the workflows behind the repo's state last ran, which is the first age in
// its row. Empty without runs.
function lastStartedAt({ state, workflows }: RepoResult): string {
  return workflows
    .filter((workflow) => workflow.state === state)
    .reduce((last, { startedAt }) => (startedAt > last ? startedAt : last), '');
}

function newestFirst(a: string, b: string): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

// Failed first, then the rest; each from newest to oldest, without runs last.
export function sortResults(results: RepoResult[]): RepoResult[] {
  return results.toSorted(
    (a, b) =>
      Number(b.state === 'failed') - Number(a.state === 'failed') ||
      newestFirst(lastStartedAt(a), lastStartedAt(b)),
  );
}

export function age(startedAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(startedAt)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (24 * 60))}d ago`;
}

const LOOKS = {
  failed: { icon: '❌', color: 'red' },
  cancelled: { icon: '🟡', color: 'yellow' },
  running: { icon: '🔨', color: 'blue' },
  passed: { icon: '✅', color: 'green' },
  none: { icon: '⚪', color: 'dim' },
} as const;

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${pad(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h${pad(minutes % 60)}m`;
}

// Text that opens a URL when clicked. The terminal reads the URL from an escape
// code (OSC 8) and shows only the text.
function link(text: string, url: string): string {
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

// All of a repo's workflows, or only the ones that didn't pass.
function shownWorkflows({ state, workflows }: RepoResult): WorkflowResult[] {
  return workflows
    .filter((workflow) => state === 'passed' || workflow.state !== 'passed')
    .sort(
      (a, b) =>
        STATES.indexOf(a.state) - STATES.indexOf(b.state) ||
        newestFirst(a.startedAt, b.startedAt),
    );
}

// How long the workflow worked, or its state when that says more.
function timeCell({ state, workedMs }: WorkflowResult): string {
  const finished = state === 'passed' || state === 'failed';
  return finished && workedMs ? duration(workedMs) : state;
}

// The color of a workflow's time and bar. A failed run's time is dim: it stopped
// early, and red would read as slow.
function timeColor({ state, workedMs }: WorkflowResult) {
  if (state === 'failed') return 'dim';
  if (state !== 'passed') return LOOKS[state].color;
  if (workedMs >= VERY_SLOW_MS) return 'red';
  return workedMs >= SLOW_MS ? 'yellow' : 'green';
}

// A table with a line per workflow, and the broken jobs below theirs. Without
// links, for output that isn't a terminal, broken workflows show their URL.
export function formatResults(
  results: RepoResult[],
  now: number,
  links: boolean,
): string {
  const dim = (text: string) => styleText('dim', text);
  const linked = (text: string, url: string) =>
    links ? link(text, url) : text;
  const widest = (texts: string[]) =>
    Math.max(0, ...texts.map((text) => text.length));

  const shown = results.flatMap(shownWorkflows);
  const longestMs = Math.max(
    0,
    ...shown.map(({ state, workedMs }) => (state === 'passed' ? workedMs : 0)),
  );
  const blockMs = Math.max(BLOCK_MS, longestMs / MAX_BLOCKS);
  // Only for runs that passed, as the others stop early.
  const bar = ({ state, workedMs }: WorkflowResult) =>
    state === 'passed' && workedMs
      ? '█'.repeat(Math.max(1, Math.round(workedMs / blockMs)))
      : '';

  const repoWidth = widest(results.map(({ repo }) => repo));
  const nameWidth = widest(shown.map(({ name }) => name));
  const timeWidth = widest(shown.map(timeCell));
  const barWidth = widest(shown.map(bar));
  // The icon is two columns wide, then a space, and two after the name.
  const indent = ' '.repeat(repoWidth + 5);

  const formatWorkflow = (workflow: WorkflowResult): string => {
    const { name, state, startedAt, url, jobs } = workflow;
    const color = timeColor(workflow);
    const line = [
      linked(name, url) + ' '.repeat(nameWidth - name.length),
      styleText(color, timeCell(workflow).padEnd(timeWidth)),
      styleText(color, bar(workflow).padEnd(barWidth)),
      dim(age(startedAt, now)),
    ].join('  ');
    return [
      line,
      ...(jobs.length ? [`${indent}  ${dim(jobs.join(', '))}`] : []),
      ...(state !== 'passed' && !links ? [`${indent}  ${dim(url)}`] : []),
    ].join('\n');
  };

  return results
    .map((result) => {
      const { repo, state, error } = result;
      const name = linked(repo, `https://github.com/${fullName(repo)}`);
      const start = `${LOOKS[state].icon} ${name}${' '.repeat(repoWidth - repo.length)}  `;
      if (error) return start + styleText('red', `couldn't check: ${error}`);
      const workflows = shownWorkflows(result);
      if (!workflows.length) return start + dim('no runs');
      return start + workflows.map(formatWorkflow).join(`\n${indent}`);
    })
    .join('\n');
}

async function main(): Promise<void> {
  console.log('◆ Repo CI Status Verifier\n');

  const isTerminal = process.stdout.isTTY;
  if (isTerminal) process.stdout.write(`Checking ${REPOS.length} repos…`);
  const results = sortResults(
    await Promise.all(REPOS.map((repo) => checkRepo(ghApi, repo))),
  );
  if (isTerminal) process.stdout.write('\r\x1b[K');

  console.log(formatResults(results, Date.now(), isTerminal));
  if (results.some(({ state }) => state === 'failed')) process.exitCode = 1;
}

if (import.meta.main) await main();
