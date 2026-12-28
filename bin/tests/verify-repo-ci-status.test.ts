import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import {
  type AlertsResult,
  type Api,
  age,
  canPull,
  checkLocal,
  checkRepo,
  checkSecurity,
  counts,
  duration,
  formatSummary,
  ghError,
  hasProblems,
  type Job,
  type LocalResult,
  localText,
  pull,
  type RepoResult,
  type Run,
  runState,
  type State,
  sortResults,
  type WorkflowResult,
  workedMs,
} from '../verify-repo-ci-status.ts';

const now = Date.parse('2026-12-23T12:00:00Z');

const makeRun = (run: Partial<Run> = {}): Run => ({
  id: 1,
  event: 'push',
  head_branch: 'main',
  head_sha: 'aaa',
  status: 'completed',
  conclusion: 'success',
  run_started_at: '2026-12-23T10:00:00Z',
  html_url: 'https://github.com/runs/1',
  ...run,
});

// A job that worked between two minutes of the same hour.
const makeJob = (from: number, to: number, job: Partial<Job> = {}): Job => ({
  name: 'test',
  conclusion: 'success',
  started_at: new Date(now + from * 60_000).toISOString(),
  completed_at: new Date(now + to * 60_000).toISOString(),
  ...job,
});

const workflow = (id: number, name: string, more = {}) => ({
  id,
  name,
  path: `.github/workflows/${name.toLowerCase()}.yml`,
  state: 'active',
  ...more,
});

// Answers from a map of paths; any other path fails, like a 404.
const fakeApi =
  (answers: Record<string, unknown>): Api =>
  async (path) => {
    if (path in answers) return answers[path];
    throw new Error(`Not Found: ${path}`);
  };

const repoAnswers = (workflows: unknown[], base = 'repos/goerwin/app') => ({
  [base]: { default_branch: 'main' },
  [`${base}/actions/workflows?per_page=100`]: { workflows },
});

const jobsPath = (runId: number) =>
  `repos/goerwin/app/actions/runs/${runId}/jobs?per_page=100`;

const runsPath = (id: number) =>
  `repos/goerwin/app/actions/workflows/${id}/runs?per_page=30`;

test('counts runs on the default branch and version tags only', () => {
  assert.ok(counts(makeRun(), 'main'));
  assert.ok(counts(makeRun({ head_branch: 'v1.2.0' }), 'main'));
  assert.ok(!counts(makeRun({ head_branch: 'feat/x' }), 'main'));
  assert.ok(!counts(makeRun({ head_branch: 'vite-update' }), 'main'));
  assert.ok(!counts(makeRun({ head_branch: null }), 'main'));
  assert.ok(!counts(makeRun({ event: 'pull_request' }), 'main'));
  assert.ok(!counts(makeRun({ event: 'pull_request_target' }), 'main'));
  assert.ok(!counts(makeRun({ conclusion: 'skipped' }), 'main'));
});

test('maps a run to its state', () => {
  const state = (status: string, conclusion: string | null) =>
    runState(makeRun({ status, conclusion }));
  assert.equal(state('queued', null), 'running');
  assert.equal(state('in_progress', null), 'running');
  assert.equal(state('completed', 'success'), 'passed');
  assert.equal(state('completed', 'cancelled'), 'cancelled');
  assert.equal(state('completed', 'failure'), 'failed');
  assert.equal(state('completed', 'timed_out'), 'failed');
  assert.equal(state('completed', 'startup_failure'), 'failed');
});

test('uses the last run of each workflow, so an older failure still shows', async () => {
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, 'CI'), workflow(2, 'Release')]),
      [runsPath(1)]: {
        workflow_runs: [makeRun(), makeRun({ conclusion: 'failure' })],
      },
      [runsPath(2)]: {
        workflow_runs: [
          makeRun({ id: 7, head_branch: 'v1.0.0', conclusion: 'failure' }),
        ],
      },
      [jobsPath(1)]: { jobs: [makeJob(0, 3)] },
      [jobsPath(7)]: {
        jobs: [
          makeJob(0, 1, { name: 'build' }),
          makeJob(1, 2, { name: 'sign', conclusion: 'failure' }),
          makeJob(2, 2, { name: 'publish', conclusion: 'cancelled' }),
        ],
      },
    }),
    'app',
  );
  assert.equal(result.error, undefined);
  assert.equal(result.state, 'failed');
  assert.deepEqual(
    result.workflows.map(({ name, state, workedMs, jobs }) => ({
      name,
      state,
      workedMs,
      jobs,
    })),
    [
      { name: 'CI', state: 'passed', workedMs: 180_000, jobs: [] },
      {
        name: 'Release',
        state: 'failed',
        workedMs: 120_000,
        jobs: ['sign failed'],
      },
    ],
  );
});

test('adds up the time when some job was working', () => {
  assert.equal(workedMs([]), 0);
  // The two minutes between the jobs were spent waiting for a machine.
  assert.equal(workedMs([makeJob(3, 4), makeJob(0, 1)]), 120_000);
  // Jobs that work at the same time count once.
  assert.equal(
    workedMs([makeJob(0, 5), makeJob(1, 2), makeJob(4, 6)]),
    360_000,
  );
  assert.equal(
    workedMs([
      makeJob(0, 1),
      makeJob(1, 5, { conclusion: 'skipped' }),
      makeJob(1, 5, { completed_at: null }),
      makeJob(3, 2),
    ]),
    60_000,
  );
});

test("doesn't ask for the jobs of a running workflow", async () => {
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, 'CI')]),
      [runsPath(1)]: {
        workflow_runs: [makeRun({ status: 'in_progress', conclusion: null })],
      },
    }),
    'app',
  );
  assert.equal(result.state, 'running');
  assert.equal(result.workflows[0]?.workedMs, 0);
});

test('names the cancelled jobs when no job failed', async () => {
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, 'CI')]),
      [runsPath(1)]: { workflow_runs: [makeRun({ conclusion: 'failure' })] },
      [jobsPath(1)]: { jobs: [makeJob(0, 1, { conclusion: 'cancelled' })] },
    }),
    'app',
  );
  assert.deepEqual(result.workflows[0]?.jobs, ['test cancelled']);
});

test('reports an invalid workflow file until a later commit fixes it', async () => {
  const check = (latestCommit: string) =>
    checkRepo(
      fakeApi({
        ...repoAnswers([workflow(1, 'CI')]),
        [runsPath(1)]: { workflow_runs: [makeRun({ conclusion: 'failure' })] },
        [jobsPath(1)]: { jobs: [] },
        'repos/goerwin/app/commits/main': { sha: latestCommit },
      }),
      'app',
    );
  const broken = await check('aaa');
  assert.equal(broken.state, 'failed');
  assert.deepEqual(broken.workflows[0]?.jobs, [
    'no job started: check the workflow file',
  ]);
  assert.equal((await check('bbb')).state, 'none');
});

test('skips disabled, Dependabot and never-run workflows', async () => {
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([
        workflow(1, 'Old', { state: 'disabled_manually' }),
        workflow(2, 'Updates', {
          path: 'dynamic/dependabot/dependabot-updates',
        }),
        workflow(3, 'Shared'),
      ]),
      [runsPath(3)]: { workflow_runs: [] },
    }),
    'app',
  );
  assert.deepEqual(result, { repo: 'app', state: 'none', workflows: [] });
});

test('asks for the default branch when a full page has only other runs', async () => {
  const pullRequests = Array.from({ length: 30 }, () =>
    makeRun({ event: 'pull_request' }),
  );
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, 'CI')]),
      [runsPath(1)]: { workflow_runs: pullRequests },
      [`${runsPath(1)}&branch=main`]: { workflow_runs: [makeRun()] },
      [jobsPath(1)]: { jobs: [] },
    }),
    'app',
  );
  assert.equal(result.state, 'passed');
});

test('names a workflow without a name after its file', async () => {
  const path = '.github/workflows/ci.yml';
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, path, { path })]),
      [runsPath(1)]: { workflow_runs: [makeRun()] },
      [jobsPath(1)]: { jobs: [] },
    }),
    'app',
  );
  assert.equal(result.workflows[0]?.name, 'ci.yml');
});

test("accepts another owner's repo", async () => {
  const result = await checkRepo(
    fakeApi(repoAnswers([], 'repos/someone/app')),
    'someone/app',
  );
  assert.equal(result.state, 'none');
});

test("reports a repo that can't be read as failed", async () => {
  const result = await checkRepo(fakeApi({}), 'app');
  assert.equal(result.state, 'failed');
  assert.match(result.error ?? '', /^Not Found/);
});

test('describes gh errors in one line', () => {
  assert.equal(ghError({ code: 'ENOENT' }), "gh isn't installed");
  assert.equal(ghError({ killed: true }), 'no answer after 20s');
  assert.equal(
    ghError({ code: 1, stderr: 'gh: Not Found (HTTP 404)\nmore\n' }),
    'Not Found (HTTP 404)',
  );
});

test('sorts failed repos first, then the rest from newest to oldest', () => {
  const result = (
    repo: string,
    ...runs: [state: State, day: number][]
  ): RepoResult => ({
    repo,
    state: runs[0]?.[0] ?? 'none',
    workflows: runs.map(([state, day]) => ({
      name: 'CI',
      state,
      startedAt: `2026-12-${day}T10:00:00Z`,
      url: '',
      workedMs: 0,
      jobs: [],
    })),
  });
  assert.deepEqual(
    sortResults([
      result('no-runs'),
      result('passed-old', ['passed', 11]),
      result('passed-new', ['passed', 10], ['passed', 20]),
      result('cancelled', ['cancelled', 15]),
      result('running', ['running', 22]),
      { ...result('unreadable'), state: 'failed', error: 'offline' },
      // Its newer passing run isn't shown, so it doesn't count.
      result('failed-old', ['failed', 12], ['passed', 23]),
      result('failed-new', ['failed', 14]),
    ]).map(({ repo }) => repo),
    [
      'failed-new',
      'failed-old',
      'unreadable',
      'running',
      'passed-new',
      'cancelled',
      'passed-old',
      'no-runs',
    ],
  );
});

test('shows how long ago a run started', () => {
  assert.equal(age('2026-12-23T11:59:30Z', now), 'just now');
  assert.equal(age('2026-12-23T11:01:00Z', now), '59m ago');
  assert.equal(age('2026-12-23T11:00:00Z', now), '1h ago');
  assert.equal(age('2026-12-22T12:00:00Z', now), '1d ago');
});

test('shows how long a workflow worked', () => {
  assert.equal(duration(400), '0s');
  assert.equal(duration(59_000), '59s');
  assert.equal(duration(59_600), '1m00s');
  assert.equal(duration(185_000), '3m05s');
  assert.equal(duration(3_900_000), '1h05m');
});

const ci: WorkflowResult = {
  name: 'CI',
  state: 'passed',
  startedAt: '2026-12-23T10:00:00Z',
  url: 'https://ci',
  workedMs: 90_000,
  jobs: [],
};

const alertsPath = (kind: string, more = '') =>
  `repos/goerwin/app/${kind}/alerts?state=open&per_page=100${more}`;

test('reads the severity of open alerts and never asks for the secrets', async () => {
  const { alerts } = await checkSecurity(
    fakeApi({
      [alertsPath('dependabot')]: [
        { security_advisory: { severity: 'medium' } },
      ],
      [alertsPath('secret-scanning', '&hide_secret=true')]: [{ number: 1 }],
      [alertsPath('code-scanning')]: [
        { rule: { severity: 'error', security_severity_level: 'high' } },
        { rule: { severity: 'warning', security_severity_level: null } },
      ],
    }),
    'app',
  );
  assert.deepEqual(
    alerts.map(({ state, severities }) => ({ state, severities })),
    [
      { state: 'open', severities: ['medium'] },
      { state: 'open', severities: ['open'] },
      { state: 'open', severities: ['high', 'warning'] },
    ],
  );
});

test('tells apart no alerts, alerts turned off and alerts it cannot read', async () => {
  const states = async (answer: () => unknown) =>
    (await checkSecurity(async () => answer(), 'app')).alerts.map(
      ({ state }) => state,
    );
  const failing = (message: string) => () => {
    throw new Error(message);
  };
  const all = (state: string) => [state, state, state];
  assert.deepEqual(await states(() => []), all('clear'));
  for (const message of [
    'Dependabot alerts are disabled for this repository. (HTTP 403)',
    'Secret scanning is disabled on this repository. (HTTP 404)',
    'Code scanning is not enabled for this repository. (HTTP 403)',
    'no analysis found (HTTP 404)',
  ])
    assert.deepEqual(await states(failing(message)), all('off'));
  for (const message of [
    'Not Found (HTTP 404)',
    'Resource not accessible by personal access token (HTTP 403)',
    'no answer after 20s',
  ])
    assert.deepEqual(await states(failing(message)), all('unknown'));
});

const alertsResult = (
  state: AlertsResult['state'],
  more: Partial<AlertsResult> = {},
): AlertsResult => ({ state, severities: [], url: 'https://alerts', ...more });

test('fails on a failed repo, an open alert or one it cannot read', () => {
  const problems = (state: State, alerts: AlertsResult['state']) =>
    hasProblems(
      [{ repo: 'app', state, workflows: [] }],
      [{ repo: 'app', alerts: [alertsResult('clear'), alertsResult(alerts)] }],
    );
  assert.ok(!problems('passed', 'clear'));
  assert.ok(!problems('passed', 'off'));
  assert.ok(problems('failed', 'clear'));
  assert.ok(problems('passed', 'open'));
  assert.ok(problems('passed', 'unknown'));
});

// A GitHub repo with one commit, its copy in projects/app, and a second copy to
// push from. Each commit adds a file named after it.
function withCopies(
  check: (copies: {
    projects: string;
    git: (copy: 'app' | 'other', ...args: string[]) => string;
    commit: (copy: 'app' | 'other', name: string) => void;
  }) => Promise<void>,
) {
  return async () => {
    const projects = mkdtempSync(join(tmpdir(), 'repo-status-'));
    const run = (folder: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', folder, ...args],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
        },
      ).trim();
    const git = (copy: string, ...args: string[]) =>
      run(join(projects, copy), ...args);
    const commit = (copy: string, name: string) => {
      writeFileSync(join(projects, copy, name), name);
      git(copy, 'add', name);
      git(copy, 'commit', '-qm', name);
    };
    try {
      run(projects, 'init', '-q', '--bare', '-b', 'main', 'github');
      run(projects, 'clone', '-q', 'github', 'other');
      commit('other', 'first');
      git('other', 'push', '-q', 'origin', 'HEAD:main');
      run(projects, 'clone', '-q', 'github', 'app');
      await check({ projects, git, commit });
    } finally {
      rmSync(projects, { recursive: true, force: true });
    }
  };
}

const appApi = fakeApi({ 'repos/goerwin/app': { default_branch: 'main' } });

test(
  'finds and pulls commits that only GitHub has',
  withCopies(async ({ projects, git, commit }) => {
    const check = () => checkLocal(appApi, 'app', projects);
    assert.equal(localText(await check()), '');
    commit('other', 'second');
    commit('other', 'third');
    git('other', 'push', '-q', 'origin', 'HEAD:main');
    const head = git('app', 'rev-parse', 'HEAD');
    const behind = await check();
    assert.equal(localText(behind), '2 commits to pull');
    assert.equal(git('app', 'rev-parse', 'HEAD'), head);
    assert.ok(canPull(behind));
    assert.equal(await pull(behind, projects), '✅ app: pulled 2 commits');
    assert.equal(readFileSync(join(projects, 'app/third'), 'utf8'), 'third');
    assert.equal(localText(await check()), '');
  }),
);

test(
  'never merges when both sides have new commits',
  withCopies(async ({ projects, git, commit }) => {
    commit('other', 'second');
    git('other', 'push', '-q', 'origin', 'HEAD:main');
    commit('app', 'mine');
    const head = git('app', 'rev-parse', 'HEAD');
    const both = await checkLocal(appApi, 'app', projects);
    assert.equal(localText(both), '1 commit to push, 1 to pull');
    assert.ok(!canPull(both));
    assert.match(await pull(both, projects), /^❌ app: /);
    assert.equal(git('app', 'rev-parse', 'HEAD'), head);
  }),
);

test(
  'flags another branch, uncommitted files and no branch',
  withCopies(async ({ projects, git }) => {
    const text = async () =>
      localText(await checkLocal(appApi, 'app', projects));
    git('app', 'switch', '-qc', 'feat/x');
    assert.equal(await text(), 'on feat/x, not main, branch not on GitHub');
    git('app', 'push', '-q', 'origin', 'feat/x');
    writeFileSync(join(projects, 'app/first'), 'changed');
    writeFileSync(join(projects, 'app/new'), 'new');
    assert.equal(await text(), 'on feat/x, not main, 2 uncommitted files');
    git('app', 'switch', '-q', '--detach');
    assert.equal(await text(), 'not on a branch, 2 uncommitted files');
  }),
);

test(
  "says why a local copy can't be compared",
  withCopies(async ({ projects, git }) => {
    git('app', 'remote', 'set-url', 'origin', join(projects, 'gone'));
    const broken = await checkLocal(appApi, 'app', projects);
    assert.match(localText(broken), /^couldn't check: .*gone/);
    assert.ok(!canPull(broken));
    assert.equal(
      localText(await checkLocal(appApi, 'missing', projects)),
      "couldn't check: no copy on this Mac",
    );
  }),
);

const local = (repo: string, more: Partial<LocalResult> = {}): LocalResult => ({
  repo,
  branch: 'main',
  defaultBranch: 'main',
  ahead: 0,
  behind: 0,
  pushed: true,
  uncommitted: 0,
  ...more,
});

test('offers to pull only a clean default branch that is only behind', () => {
  const offers = (more: Partial<LocalResult>) =>
    canPull(local('app', { behind: 2, ...more }));
  assert.ok(offers({}));
  assert.ok(!offers({ behind: 0 }));
  assert.ok(!offers({ ahead: 1 }));
  assert.ok(!offers({ uncommitted: 1 }));
  assert.ok(!offers({ branch: 'feat/x' }));
  assert.ok(!offers({ error: 'offline' }));
});

test('sums up every repo, worst first, with what to know about it', () => {
  const [clear, off] = [alertsResult('clear'), alertsResult('off')];
  const unknown = alertsResult('unknown', { error: 'offline' });
  const open = alertsResult('open', { severities: ['high'] });
  const repos: [RepoResult, AlertsResult[], LocalResult][] = [
    [
      {
        repo: 'fine',
        state: 'passed',
        workflows: [
          { ...ci, name: 'Site', startedAt: '2026-12-19T10:00:00Z' },
          ci,
        ],
      },
      [clear, off, off],
      local('fine'),
    ],
    [
      { repo: 'behind', state: 'passed', workflows: [ci] },
      [clear, clear, off],
      local('behind', { behind: 3 }),
    ],
    [
      {
        repo: 'busy',
        state: 'running',
        workflows: [{ ...ci, state: 'running', workedMs: 0 }],
      },
      [clear, clear, off],
      local('busy'),
    ],
    [
      { repo: 'new', state: 'none', workflows: [] },
      [clear, clear, off],
      local('new'),
    ],
    [
      { repo: 'gone', state: 'failed', workflows: [], error: 'offline' },
      [unknown, unknown, unknown],
      local('gone', { error: 'offline' }),
    ],
    [
      {
        repo: 'risky',
        state: 'passed',
        workflows: [{ ...ci, name: 'UI tests', workedMs: 502_000 }],
      },
      [open, unknown, off],
      local('risky'),
    ],
    [
      {
        repo: 'broken',
        state: 'failed',
        workflows: [
          ci,
          { ...ci, name: 'Release', state: 'cancelled' },
          { ...ci, state: 'failed', jobs: ['sign failed'] },
        ],
      },
      [clear, clear, off],
      local('broken', { ahead: 1 }),
    ],
  ];
  const format = (links: boolean) =>
    stripVTControlCharacters(
      formatSummary(
        repos.map(([result]) => result),
        repos.map(([{ repo }, alerts]) => ({ repo, alerts })),
        repos.map(([, , each]) => each),
        now,
        links,
      ),
    ).split('\n');
  const summary = [
    '❌ broken  CI        sign failed  2h ago',
    '           Release   cancelled    2h ago',
    '           CI 2h ago',
    '           local     1 commit to push',
    '🚨 risky   UI tests 2h ago',
    '           packages  1 high',
    "           secrets   couldn't check: offline",
    "❓ gone    CI        couldn't check: offline",
    "           alerts    couldn't check: offline",
    "           local     couldn't check: offline",
    '🔨 busy    CI        running      2h ago',
    '🔄 behind  CI 2h ago',
    '           local     3 commits to pull',
    '⚪ new     CI        no runs',
    '✅ fine    CI 2h ago · Site 4d ago',
    '',
    '🐢 Slow: risky UI tests 8m22s',
    '⚪ Off, not checked by GitHub: code (fine, behind, busy, new, risky, broken), secrets (fine)',
  ];
  assert.deepEqual(format(true), summary);
  assert.deepEqual(
    format(false),
    summary
      .toSpliced(11, 0, '             https://ci')
      .toSpliced(6, 0, '             https://alerts')
      .toSpliced(2, 0, '             https://ci')
      .toSpliced(1, 0, '             https://ci'),
  );
});

test('says when a check is off in every repo', () => {
  const summary = formatSummary(
    [{ repo: 'app', state: 'passed', workflows: [ci] }],
    [{ repo: 'app', alerts: [alertsResult('clear'), alertsResult('off')] }],
    [local('app')],
    now,
    true,
  );
  assert.match(summary, /Off, not checked by GitHub: secrets \(all repos\)/);
});

// The summary of one repo.
const summaryOf = (
  repo: string,
  workflow: Partial<WorkflowResult>,
  alerts: AlertsResult,
  links = true,
) =>
  formatSummary(
    [{ repo, state: 'passed', workflows: [{ ...ci, ...workflow }] }],
    [{ repo, alerts: [alerts] }],
    [local(repo)],
    now,
    links,
  );

test('links the names in a terminal only', () => {
  const failed: Partial<WorkflowResult> = { state: 'failed' };
  const open = alertsResult('open', { severities: ['high'] });
  const link = (text: string, url: string) =>
    `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
  const own = summaryOf('app', failed, open);
  assert.ok(own.includes(link('app', 'https://github.com/goerwin/app')));
  assert.ok(own.includes(link('CI', 'https://ci')));
  assert.ok(own.includes(link('packages', 'https://alerts')));
  assert.ok(summaryOf('app', {}, open).includes(link('CI', 'https://ci')));
  assert.ok(
    summaryOf('someone/app', failed, open).includes(
      link('someone/app', 'https://github.com/someone/app'),
    ),
  );
  assert.ok(!summaryOf('app', failed, open, false).includes('\x1b]8'));
});

test('lists a passed workflow as slow from 5 minutes', () => {
  const summary = (more: Partial<WorkflowResult>) =>
    summaryOf('app', more, alertsResult('clear'));
  assert.doesNotMatch(summary({ workedMs: 299_000 }), /Slow/);
  assert.match(summary({ workedMs: 300_000 }), /Slow/);
  assert.doesNotMatch(summary({ workedMs: 300_000, state: 'failed' }), /Slow/);
});

test('counts open alerts by severity, and says when there may be more', () => {
  const summary = (severities: string[]) =>
    summaryOf('app', {}, alertsResult('open', { severities }));
  assert.match(
    summary(['low', 'critical', 'low', 'new-severity']),
    /1 critical, 2 low, 1 open/,
  );
  assert.match(summary(Array(100).fill('high')), /100\+ \(100 high\)/);
});
