#!/usr/bin/env node
// alfred-title: Verify Repo CI Status
// alfred-subtitle: CI, security alerts and local sync of my repos

// Lists REPOS with the last run of each workflow, on the default branch or a
// version tag, and what needs attention: runs that didn't pass, open security
// alerts on GitHub, and a copy in ~/Projects that's out of sync. Below, slow
// workflows and what GitHub isn't checking. In a terminal, names and alerts are
// links, and a key pulls the repos that are only behind.
// Uses OWNER's login in gh, even when another account is the active one. Exits
// with 1 when a workflow failed, a security alert is open, or GitHub couldn't be
// read. Local copies don't count.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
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
  'ios-photos-backup',
  'homebrew-tap',
  'ce-tab-actions',
  'ce-video-actions',
  'directory-validator',
  'goerwin.github.io',
];

// Where the local copies are, in folders named after their repo.
const PROJECTS = join(homedir(), 'Projects');

const REQUEST_TIMEOUT_MS = 20_000;
const RUNS_PER_PAGE = 30;

// A workflow that passed counts as slow when its jobs work this long.
const SLOW_MS = 5 * 60_000;

// Worst first.
const STATES = ['failed', 'cancelled', 'running', 'passed'] as const;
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

export type WorkflowsResult = {
  workflows: WorkflowResult[];
  // Why they couldn't be read.
  error?: string;
};

const ALERTS_PER_PAGE = 100;

type Alert = {
  // Dependabot.
  security_advisory?: { severity: string };
  // Code scanning. Only security rules have a security_severity_level.
  rule?: { severity?: string | null; security_severity_level?: string | null };
};

const ALERT_KINDS = [
  { name: 'packages', path: 'dependabot' },
  { name: 'secrets', path: 'secret-scanning' },
  { name: 'code', path: 'code-scanning' },
] as const;

// Worst first. The last ones are from code scanning rules that aren't about
// security, and from alerts without a severity, such as leaked secrets.
const SEVERITIES = [
  'critical',
  'high',
  'medium',
  'low',
  'error',
  'warning',
  'note',
  'open',
];

// 'off' means GitHub isn't looking for this kind of problem, and 'unknown' that
// it couldn't be read. Neither means there are no problems.
export type AlertsResult = {
  state: 'open' | 'clear' | 'off' | 'unknown';
  // The severity of each open alert.
  severities: string[];
  url: string;
  // Why it couldn't be read.
  error?: string;
};

// How the main copy on this Mac compares with GitHub. Worktrees don't count:
// they're meant to be on other branches.
export type LocalResult = {
  // Empty when it isn't on a branch.
  branch: string;
  defaultBranch: string;
  // Commits only here, and only on GitHub.
  ahead: number;
  behind: number;
  // Whether GitHub has the branch.
  pushed: boolean;
  uncommitted: number;
  // Whether this Mac has no copy, which is fine.
  missing?: boolean;
  // Why it couldn't be compared.
  error?: string;
};

export type RepoReport = {
  repo: string;
  ci: WorkflowsResult;
  // In the order of ALERT_KINDS.
  alerts: AlertsResult[];
  local: LocalResult;
};

// Gets a GitHub REST API path as JSON.
export type Api = (path: string) => Promise<unknown>;

const execute = promisify(execFile);

// Makes git ask gh for the GitHub login, so that it also uses GH_TOKEN. The
// empty helper drops the ones in git's config, which may have another account.
const GIT_LOGIN = ['', '!gh auth git-credential'].flatMap((helper) => [
  '-c',
  `credential.https://github.com.helper=${helper}`,
]);

// Runs gh or git and returns what it prints.
async function run(tool: 'gh' | 'git', ...args: string[]): Promise<string> {
  try {
    const login = tool === 'git' ? GIT_LOGIN : [];
    const { stdout } = await execute(tool, [...login, ...args], {
      timeout: REQUEST_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout.trim();
  } catch (error) {
    throw new Error(commandError(tool, error));
  }
}

const ghApi: Api = async (path) => JSON.parse(await run('gh', 'api', path));

// OWNER's token, whichever account is active. Has no timeout: stopping gh while
// it renews a token can lose the login.
async function ownerToken(): Promise<string> {
  try {
    const args = ['auth', 'token', '--user', OWNER];
    return (await execute('gh', args)).stdout.trim();
  } catch (error) {
    throw new Error(commandError('gh', error));
  }
}

// A failed gh or git call in one line.
export function commandError(tool: string, error: unknown): string {
  const { code, killed, stderr, message } = error as {
    code?: unknown;
    killed?: boolean;
    stderr?: string;
    message?: string;
  };
  if (code === 'ENOENT') return `${tool} isn't installed`;
  if (killed) return `no answer after ${REQUEST_TIMEOUT_MS / 1000}s`;
  const lines = (stderr?.trim() || message || String(error)).split('\n');
  // In git, other lines, such as hints, can come first.
  const line = lines.find((each) => /^(fatal|error): /.test(each)) ?? lines[0];
  return (line ?? '').replace(/^(gh|fatal|error): /, '');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export async function checkWorkflows(
  api: Api,
  repo: string,
): Promise<WorkflowsResult> {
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
    return { workflows: results.flat() };
  } catch (error) {
    return { workflows: [], error: errorText(error) };
  }
}

// What GitHub answers when a kind of alert isn't turned on. Any other error,
// such as a missing permission, isn't known to be that.
const ALERTS_OFF =
  /^(Dependabot alerts are disabled|Secret scanning is disabled|Code scanning is not enabled|Advanced Security must be enabled|no analysis found)/i;

export async function checkAlerts(
  api: Api,
  repo: string,
): Promise<AlertsResult[]> {
  return Promise.all(
    ALERT_KINDS.map(async ({ path }): Promise<AlertsResult> => {
      const url = `https://github.com/${fullName(repo)}/security/${path}`;
      // Keeps the leaked secrets themselves out of the answer.
      const hide = path === 'secret-scanning' ? '&hide_secret=true' : '';
      try {
        const open = (await api(
          `repos/${fullName(repo)}/${path}/alerts?state=open&per_page=${ALERTS_PER_PAGE}${hide}`,
        )) as Alert[];
        const severities = open.map(
          ({ security_advisory, rule }) =>
            security_advisory?.severity ??
            rule?.security_severity_level ??
            rule?.severity ??
            'open',
        );
        return { state: open.length ? 'open' : 'clear', severities, url };
      } catch (error) {
        const message = errorText(error);
        return ALERTS_OFF.test(message)
          ? { state: 'off', severities: [], url }
          : { state: 'unknown', severities: [], url, error: message };
      }
    }),
  );
}

const localFolder = (repo: string, projects: string) =>
  join(projects, basename(repo));

// Fetches, so that the counts are right, but changes no branch or file.
export async function checkLocal(
  api: Api,
  repo: string,
  projects = PROJECTS,
): Promise<LocalResult> {
  const folder = localFolder(repo, projects);
  const git = (...args: string[]) => run('git', '-C', folder, ...args);
  const result: LocalResult = {
    branch: '',
    defaultBranch: '',
    ahead: 0,
    behind: 0,
    pushed: false,
    uncommitted: 0,
  };
  if (!existsSync(join(folder, '.git'))) return { ...result, missing: true };
  try {
    const [{ default_branch: defaultBranch }, branch, status] =
      (await Promise.all([
        api(`repos/${fullName(repo)}`),
        git('branch', '--show-current'),
        // Without the lock, it can't get in the way of another git command.
        git('--no-optional-locks', 'status', '--porcelain'),
        git('fetch', '--quiet', '--no-write-fetch-head', 'origin'),
      ])) as [{ default_branch: string }, string, string, string];
    const found = {
      ...result,
      branch,
      defaultBranch,
      uncommitted: status ? status.split('\n').length : 0,
    };
    const remote = `refs/remotes/origin/${branch}`;
    const known = await git('for-each-ref', '--format=%(refname)', remote);
    if (!branch || known !== remote) return found;
    const counts = await git(
      'rev-list',
      '--left-right',
      '--count',
      `HEAD...${remote}`,
    );
    const [ahead = 0, behind = 0] = counts.split('\t').map(Number);
    return { ...found, pushed: true, ahead, behind };
  } catch (error) {
    return { ...result, error: errorText(error) };
  }
}

// Whether a pull can only add GitHub's commits: nothing here to lose or merge.
export function canPull(local: LocalResult): boolean {
  const { branch, defaultBranch, ahead, behind, uncommitted, error } = local;
  return (
    !error &&
    branch === defaultBranch &&
    behind > 0 &&
    ahead === 0 &&
    uncommitted === 0
  );
}

// Pulls a repo and says how it went, in one line.
export async function pull(
  repo: string,
  { defaultBranch, behind }: LocalResult,
  projects = PROJECTS,
): Promise<string> {
  const folder = localFolder(repo, projects);
  const args = ['pull', '--quiet', '--ff-only', 'origin', defaultBranch];
  try {
    await run('git', '-C', folder, ...args);
    return `✅ ${repo}: pulled ${commits(behind)}`;
  } catch (error) {
    return `❌ ${repo}: ${errorText(error)}`;
  }
}

function commits(count: number): string {
  return `${count} commit${count === 1 ? '' : 's'}`;
}

function newestFirst(a: string, b: string): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

export function age(startedAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(startedAt)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

const LOOKS = {
  failed: { icon: '❌', color: 'red' },
  cancelled: { icon: '🟡', color: 'yellow' },
  running: { icon: '🔨', color: 'blue' },
  passed: { icon: '✅', color: 'green' },
} as const;

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${pad(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h${pad(minutes % 60)}m`;
}

// Text that opens a URL when clicked. The terminal reads the URL from an escape
// code (OSC 8) and shows only the text.
function link(text: string, url: string): string {
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

// The number of open alerts of each severity.
function severitiesText(severities: string[]): string {
  const known = severities.map((each) =>
    SEVERITIES.includes(each) ? each : 'open',
  );
  const counts = SEVERITIES.filter((each) => known.includes(each))
    .map((each) => `${known.filter((one) => one === each).length} ${each}`)
    .join(', ');
  // A full page: there may be more, and worse ones.
  return severities.length < ALERTS_PER_PAGE
    ? counts
    : `${ALERTS_PER_PAGE}+ (${counts})`;
}

// What's out of sync in a local copy that could be compared, or '' when nothing
// is.
export function localText(local: LocalResult): string {
  const { branch, defaultBranch, ahead, behind, pushed, uncommitted } = local;
  const push = ahead ? `${commits(ahead)} to push` : '';
  const toPull = ahead ? `${behind} to pull` : `${commits(behind)} to pull`;
  return [
    branch ? '' : 'not on a branch',
    branch && branch !== defaultBranch
      ? `on ${branch}, not ${defaultBranch}`
      : '',
    branch && !pushed ? 'branch not on GitHub' : '',
    push,
    behind ? toPull : '',
    uncommitted
      ? `${uncommitted} uncommitted file${uncommitted === 1 ? '' : 's'}`
      : '',
  ]
    .filter(Boolean)
    .join(', ');
}

// Worst first: a repo takes the first icon that one of its rows has.
const SUMMARY_ICONS = ['❌', '🚨', '❓', '🟡', '🔨', '🔄', '⚪', '✅'] as const;

// Something to know about a repo, such as a failed workflow.
type Row = {
  icon: (typeof SUMMARY_ICONS)[number];
  name: string;
  text: string;
  color: Parameters<typeof styleText>[0];
  url?: string;
  startedAt?: string;
};

function unknownRow(name: string, error: string): Row {
  return {
    icon: '❓',
    name,
    text: `couldn't check: ${error}`,
    color: 'yellow',
  };
}

// The runs that didn't pass, from sorted workflows.
function workflowRows({ workflows, error }: WorkflowsResult): Row[] {
  if (error) return [unknownRow('CI', error)];
  if (!workflows.length)
    return [{ icon: '⚪', name: 'CI', text: 'no runs', color: 'dim' }];
  return workflows
    .filter(({ state }) => state !== 'passed')
    .map(({ name, state, startedAt, url, jobs }) => ({
      ...LOOKS[state],
      name,
      text: jobs.join(', ') || state,
      url,
      startedAt,
    }));
}

function alertRows(alerts: AlertsResult[]): Row[] {
  const [first] = alerts;
  // One line when nothing could be read, say without a network.
  if (first?.error && alerts.every(({ error }) => error === first.error))
    return [unknownRow('alerts', first.error)];
  return alerts.flatMap(({ state, severities, url, error }, kind): Row[] => {
    const name = ALERT_KINDS[kind]?.name ?? '';
    if (state === 'unknown') return [unknownRow(name, error ?? '')];
    if (state !== 'open') return [];
    const text = severitiesText(severities);
    return [{ icon: '🚨', name, text, color: 'red', url }];
  });
}

function localRows(local: LocalResult): Row[] {
  if (local.error) return [unknownRow('local', local.error)];
  const text = local.missing ? '' : localText(local);
  return text ? [{ icon: '🔄', name: 'local', text, color: 'blue' }] : [];
}

function ciFailed({ workflows, error }: WorkflowsResult): boolean {
  return Boolean(error) || workflows.some(({ state }) => state === 'failed');
}

// Every repo, with its passed workflows on one line and a line for each thing to
// know about it. Below, the slow workflows and what GitHub isn't checking.
export function formatSummary(
  reports: RepoReport[],
  now: number,
  links: boolean,
): string {
  const dim = (text: string) => styleText('dim', text);
  const linked = (text: string, url?: string) =>
    links && url ? link(text, url) : text;
  const widest = (texts: string[]) =>
    Math.max(0, ...texts.map((text) => text.length));

  // Failed first, then the rest; each from newest to oldest by the first age
  // shown, without runs last.
  const repos = reports
    .map(({ repo, ci, alerts, local }) => {
      const workflows = ci.workflows.toSorted(
        (a, b) =>
          STATES.indexOf(a.state) - STATES.indexOf(b.state) ||
          newestFirst(a.startedAt, b.startedAt),
      );
      const runs = workflowRows({ ...ci, workflows });
      const others = [...alertRows(alerts), ...localRows(local)];
      const rows = [...runs, ...others];
      const icon =
        SUMMARY_ICONS.find((each) => rows.some((row) => row.icon === each)) ??
        '✅';
      const passed = workflows.filter(({ state }) => state === 'passed');
      const failed = ciFailed(ci);
      const startedAt = workflows[0]?.startedAt ?? '';
      const note = local.missing ? ` ${dim('(no local copy found)')}` : '';
      return {
        repo,
        ci,
        runs,
        passed,
        others,
        rows,
        icon,
        failed,
        startedAt,
        note,
      };
    })
    .sort(
      (a, b) =>
        Number(b.failed) - Number(a.failed) ||
        newestFirst(a.startedAt, b.startedAt),
    );

  const allRows = repos.flatMap(({ rows }) => rows);
  const repoWidth = widest(repos.map(({ repo }) => repo));
  const nameWidth = widest(allRows.map(({ name }) => name));
  const textWidth = widest(
    allRows.filter(({ startedAt }) => startedAt).map(({ text }) => text),
  );
  const indent = ' '.repeat(repoWidth + 5);

  const formatRow = ({ name, text, color, url, startedAt }: Row): string => {
    const start = `${linked(name, url)}${' '.repeat(nameWidth - name.length)}  ${styleText(color, text)}`;
    const end = startedAt
      ? `${' '.repeat(textWidth - text.length)}  ${dim(age(startedAt, now))}`
      : '';
    const below = url && !links ? `\n${indent}  ${dim(url)}` : '';
    return start + end + below;
  };

  const formatPassed = (workflows: WorkflowResult[]): string =>
    workflows
      .map(
        ({ name, url, startedAt }) =>
          `${styleText('green', linked(name, url))} ${dim(age(startedAt, now))}`,
      )
      .join(', ');

  const byIcon = repos.toSorted(
    (a, b) => SUMMARY_ICONS.indexOf(a.icon) - SUMMARY_ICONS.indexOf(b.icon),
  );
  const lines = byIcon.map(({ repo, runs, passed, others, icon, note }) => {
    const name = linked(repo, `https://github.com/${fullName(repo)}`);
    const cells = [
      ...runs.map(formatRow),
      ...(passed.length ? [formatPassed(passed)] : []),
      ...others.map(formatRow),
    ]
      .join(`\n${indent}`)
      // At the end of the first line.
      .replace(/$/m, note);
    return `${icon} ${name}${' '.repeat(repoWidth - repo.length)}  ${cells}`;
  });

  const slow = repos.flatMap(({ repo, ci }) =>
    ci.workflows
      .filter(
        ({ state, workedMs }) => state === 'passed' && workedMs >= SLOW_MS,
      )
      .map(
        ({ name, url, workedMs }) =>
          `${linked(`${repo} ${name}`, url)} ${styleText('yellow', duration(workedMs))}`,
      ),
  );
  const off = ALERT_KINDS.map(({ name }, kind) => ({
    name,
    repos: reports
      .filter(({ alerts }) => alerts[kind]?.state === 'off')
      .map(({ repo }) => repo),
  }))
    .filter((each) => each.repos.length)
    .sort((a, b) => b.repos.length - a.repos.length)
    .map((each) =>
      each.repos.length === reports.length
        ? `${each.name} (all repos)`
        : `${each.name} (${each.repos.join(', ')})`,
    );
  const notes = [
    ...(slow.length
      ? [`🐢 ${styleText('yellow', 'Slow:')} ${slow.join(', ')}`]
      : []),
    ...(off.length
      ? [`⚪ ${dim(`Off, not checked by GitHub: ${off.join(', ')}`)}`]
      : []),
  ];
  return [...lines, ...(notes.length ? ['', ...notes] : [])].join('\n');
}

// Whether something needs attention. Alerts that are turned off don't count.
export function hasProblems(reports: RepoReport[]): boolean {
  return reports.some(
    ({ ci, alerts }) =>
      ciFailed(ci) ||
      alerts.some(({ state }) => state === 'open' || state === 'unknown'),
  );
}

// Waits for a key press, without Enter.
async function readKey(): Promise<string> {
  const { stdin } = process;
  stdin.setRawMode(true);
  try {
    return await new Promise((resolve) => {
      stdin.once('data', (data) => resolve(data.toString()));
      stdin.resume();
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
  }
}

async function offerPull(reports: RepoReport[]): Promise<void> {
  const behind = reports.filter(({ local }) => canPull(local));
  if (!behind.length) return;
  const names = behind.map(({ repo }) => repo).join(', ');
  process.stdout.write(
    `\nPress p to pull ${names}, or any other key to finish `,
  );
  const key = await readKey();
  process.stdout.write('\r\x1b[K');
  if (key.toLowerCase() !== 'p') return;
  process.stdout.write('Pulling…');
  const lines = await Promise.all(
    behind.map(({ repo, local }) => pull(repo, local)),
  );
  process.stdout.write(`\r\x1b[K${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  console.log('◆ Repo CI Status Verifier\n');

  try {
    // Only this script and the commands it runs see it. gh prefers it to
    // GITHUB_TOKEN and to the active account.
    process.env.GH_TOKEN = await ownerToken();
  } catch (error) {
    console.error(
      `❌ Couldn't get ${OWNER}'s login from gh: ${errorText(error)}\nTo sign in, run: gh auth login`,
    );
    process.exitCode = 1;
    return;
  }

  const isTerminal = process.stdout.isTTY;
  if (isTerminal) process.stdout.write(`Checking ${REPOS.length} repos…`);
  const reports = await Promise.all(
    REPOS.map(async (repo): Promise<RepoReport> => {
      const [ci, alerts, local] = await Promise.all([
        checkWorkflows(ghApi, repo),
        checkAlerts(ghApi, repo),
        checkLocal(ghApi, repo),
      ]);
      return { repo, ci, alerts, local };
    }),
  );
  if (isTerminal) process.stdout.write('\r\x1b[K');

  console.log(formatSummary(reports, Date.now(), isTerminal));
  if (hasProblems(reports)) process.exitCode = 1;
  if (isTerminal && process.stdin.isTTY) await offerPull(reports);
}

if (import.meta.main) await main();
