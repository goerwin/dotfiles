import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters, styleText } from 'node:util';
import {
  type AlertsResult,
  type Api,
  age,
  checkRepo,
  checkSecurity,
  counts,
  duration,
  formatResults,
  formatSecurity,
  ghError,
  hasProblems,
  type Job,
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

test('formats the repos as a table', () => {
  const release = { ...ci, name: 'Release', url: 'https://release' };
  const results: RepoResult[] = [
    {
      repo: 'broken',
      state: 'failed',
      workflows: [
        ci,
        { ...release, state: 'cancelled' },
        { ...ci, state: 'failed', workedMs: 8_000, jobs: ['sign failed'] },
      ],
    },
    { repo: 'gone', state: 'failed', workflows: [], error: 'offline' },
    {
      repo: 'app',
      state: 'passed',
      workflows: [
        { ...release, startedAt: '2026-12-22T10:00:00Z', workedMs: 5_000 },
        ci,
      ],
    },
    { repo: 'new', state: 'none', workflows: [] },
  ];
  const format = (links: boolean) =>
    stripVTControlCharacters(formatResults(results, now, links)).split('\n');
  const table = [
    '❌ broken  CI       8s              2h ago',
    '             sign failed',
    '           Release  cancelled       2h ago',
    "❌ gone    couldn't check: offline",
    '✅ app     CI       1m30s      ███  2h ago',
    '           Release  5s         █    1d ago',
    '⚪ new     no runs',
  ];
  assert.deepEqual(format(true), table);
  assert.deepEqual(
    format(false),
    table
      .toSpliced(3, 0, '             https://release')
      .toSpliced(2, 0, '             https://ci'),
  );
});

test('links the names in a terminal only', () => {
  const format = (repo: string, links: boolean) =>
    formatResults([{ repo, state: 'passed', workflows: [ci] }], now, links);
  const link = (text: string, url: string) =>
    `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
  const own = format('app', true);
  assert.ok(own.includes(link('app', 'https://github.com/goerwin/app')));
  assert.ok(own.includes(link('CI', 'https://ci')));
  assert.ok(
    format('someone/app', true).includes(
      link('someone/app', 'https://github.com/someone/app'),
    ),
  );
  assert.ok(!format('app', false).includes('\x1b]8'));
});

test('colors the time by how slow a passed workflow is', () => {
  // Colors are off when the tests' output isn't a terminal.
  const { FORCE_COLOR } = process.env;
  process.env.FORCE_COLOR = '1';
  try {
    const colorOf = (state: State, workedMs: number, time: string) => {
      const row = formatResults(
        [{ repo: 'app', state, workflows: [{ ...ci, state, workedMs }] }],
        now,
        true,
      );
      return (['green', 'yellow', 'red', 'dim'] as const).find((color) =>
        row.includes(styleText(color, time, { validateStream: false })),
      );
    };
    assert.equal(colorOf('passed', 179_000, '2m59s'), 'green');
    assert.equal(colorOf('passed', 180_000, '3m00s'), 'yellow');
    assert.equal(colorOf('passed', 299_000, '4m59s'), 'yellow');
    assert.equal(colorOf('passed', 300_000, '5m00s'), 'red');
    assert.equal(colorOf('failed', 300_000, '5m00s'), 'dim');
    assert.equal(colorOf('cancelled', 300_000, 'cancelled'), 'yellow');
  } finally {
    if (FORCE_COLOR === undefined) delete process.env.FORCE_COLOR;
    else process.env.FORCE_COLOR = FORCE_COLOR;
  }
});

test('shrinks the bars when a workflow takes very long', () => {
  const lines = formatResults(
    [
      {
        repo: 'app',
        state: 'passed',
        workflows: [
          { ...ci, workedMs: 3_600_000 },
          { ...ci, workedMs: 1_800_000 },
        ],
      },
    ],
    now,
    true,
  ).split('\n');
  assert.deepEqual(
    lines.map((line) => line.split('█').length - 1),
    [20, 10],
  );
});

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

test('formats the security alerts, repos with open ones first', () => {
  const [clear, off] = [alertsResult('clear'), alertsResult('off')];
  const unknown = alertsResult('unknown', { error: 'offline' });
  const open = alertsResult('open', {
    severities: ['low', 'critical', 'low', 'new-severity'],
  });
  const format = (links: boolean) =>
    stripVTControlCharacters(
      formatSecurity(
        [
          { repo: 'safe', alerts: [clear, clear, clear] },
          { repo: 'partly', alerts: [clear, off, off] },
          { repo: 'gone', alerts: [unknown, unknown, unknown] },
          { repo: 'risky', alerts: [open, off, clear] },
        ],
        links,
      ),
    ).split('\n');
  const table = [
    '           packages                   secrets         code',
    '🚨 risky   1 critical, 2 low, 1 open  off             none',
    "❓ gone    couldn't check             couldn't check  couldn't check",
    '             offline',
    '✅ safe    none                       none            none',
    '⚪ partly  none                       off             off',
  ];
  assert.deepEqual(format(true), table);
  assert.deepEqual(
    format(false),
    table.toSpliced(2, 0, '             https://alerts'),
  );
});

test('says when there may be more alerts than it read', () => {
  const alerts = [
    alertsResult('open', { severities: Array(100).fill('high') }),
  ];
  assert.match(
    formatSecurity([{ repo: 'app', alerts }], true),
    /100\+ \(100 high\)/,
  );
});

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
