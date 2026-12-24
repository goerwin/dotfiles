#!/usr/bin/env node
// alfred-title: Verify Repo CI Status
// alfred-subtitle: GitHub Actions status of my repos, failed ones first, then newest

// Shows the last run of each GitHub Actions workflow in REPOS, on the default
// branch or a version tag, with the failed jobs and a link for broken ones.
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

type Job = { name: string; conclusion: string | null };

export type WorkflowResult = {
  name: string;
  state: State;
  startedAt: string;
  url: string;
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

// The jobs that broke a run; none when the run failed before starting any.
async function brokenJobs(api: Api, runPath: string): Promise<string[]> {
  const { jobs } = (await api(`${runPath}/jobs?per_page=100`)) as {
    jobs: Job[];
  };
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

export async function checkRepo(api: Api, repo: string): Promise<RepoResult> {
  const base = `repos/${repo.includes('/') ? repo : `${OWNER}/${repo}`}`;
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
          let jobs: string[] = [];
          if (state === 'failed') {
            jobs = await brokenJobs(api, `${base}/actions/runs/${last.id}`);
            if (!jobs.length) {
              if (await isFixed(api, base, defaultBranch, last)) return [];
              jobs = ['no job started: check the workflow file'];
            }
          }
          return [
            {
              // A workflow without a name is named after its path.
              name: name === path ? basename(path) : name,
              state,
              startedAt: last.run_started_at,
              url: last.html_url,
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

// A repo's row: its workflows, or only the ones that didn't pass, with their
// broken jobs and links below.
export function formatRepo(
  result: RepoResult,
  width: number,
  now: number,
): string {
  const { repo, state, workflows, error } = result;
  const dim = (text: string) => styleText('dim', text);
  const paint = (of: State, text: string) => styleText(LOOKS[of].color, text);
  const row = (text: string) =>
    `${LOOKS[state].icon} ${repo.padEnd(width)}  ${text}`;

  if (error) return row(paint('failed', `couldn't check: ${error}`));
  if (!workflows.length) return row(dim('no runs'));
  if (state === 'passed') {
    // Each with its own age, as they may have run on different commits.
    const passed = workflows
      .toSorted((a, b) => newestFirst(a.startedAt, b.startedAt))
      .map(
        ({ name, startedAt }) => `${name} ${dim(`· ${age(startedAt, now)}`)}`,
      );
    return row(passed.join(', '));
  }

  // The icon is two columns wide, then a space, and two after the name.
  const indent = ' '.repeat(width + 5);
  const problems = workflows
    .filter((workflow) => workflow.state !== 'passed')
    .sort(
      (a, b) =>
        STATES.indexOf(a.state) - STATES.indexOf(b.state) ||
        newestFirst(a.startedAt, b.startedAt),
    )
    .map((workflow) =>
      [
        `${workflow.name} ${paint(workflow.state, workflow.state)} ${dim(`· ${age(workflow.startedAt, now)}`)}`,
        ...(workflow.jobs.length ? [indent + workflow.jobs.join(', ')] : []),
        indent + dim(workflow.url),
      ].join('\n'),
    );
  return row(problems.join(`\n${indent}`));
}

async function main(): Promise<void> {
  const progress = process.stdout.isTTY;
  if (progress) process.stdout.write(`Checking ${REPOS.length} repos…`);
  const results = sortResults(
    await Promise.all(REPOS.map((repo) => checkRepo(ghApi, repo))),
  );
  if (progress) process.stdout.write('\r\x1b[K');

  const width = Math.max(...REPOS.map((repo) => repo.length));
  const now = Date.now();
  for (const result of results) console.log(formatRepo(result, width, now));
  if (results.some(({ state }) => state === 'failed')) process.exitCode = 1;
}

if (import.meta.main) await main();
