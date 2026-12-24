import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import {
  type Api,
  age,
  checkRepo,
  counts,
  formatRepo,
  ghError,
  type RepoResult,
  type Run,
  runState,
  type State,
  sortResults,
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
      'repos/goerwin/app/actions/runs/7/jobs?per_page=100': {
        jobs: [
          { name: 'build', conclusion: 'success' },
          { name: 'sign', conclusion: 'failure' },
          { name: 'publish', conclusion: 'cancelled' },
        ],
      },
    }),
    'app',
  );
  assert.equal(result.error, undefined);
  assert.equal(result.state, 'failed');
  assert.deepEqual(
    result.workflows.map(({ name, state, jobs }) => ({ name, state, jobs })),
    [
      { name: 'CI', state: 'passed', jobs: [] },
      { name: 'Release', state: 'failed', jobs: ['sign failed'] },
    ],
  );
});

test('names the cancelled jobs when no job failed', async () => {
  const result = await checkRepo(
    fakeApi({
      ...repoAnswers([workflow(1, 'CI')]),
      [runsPath(1)]: { workflow_runs: [makeRun({ conclusion: 'failure' })] },
      'repos/goerwin/app/actions/runs/1/jobs?per_page=100': {
        jobs: [{ name: 'test', conclusion: 'cancelled' }],
      },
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
        'repos/goerwin/app/actions/runs/1/jobs?per_page=100': { jobs: [] },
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

test('formats passing and broken repos', () => {
  const ok = {
    name: 'CI',
    state: 'passed' as const,
    startedAt: '2026-12-23T10:00:00Z',
    url: 'https://ok',
    jobs: [],
  };
  const format = (result: RepoResult) =>
    stripVTControlCharacters(formatRepo(result, 5, now));
  assert.equal(
    format({ repo: 'app', state: 'passed', workflows: [ok] }),
    '✅ app    CI · 2h ago',
  );
  assert.equal(
    format({
      repo: 'app',
      state: 'passed',
      workflows: [
        { ...ok, name: 'Publish', startedAt: '2026-12-22T10:00:00Z' },
        ok,
      ],
    }),
    '✅ app    CI · 2h ago, Publish · 1d ago',
  );
  assert.equal(
    format({
      repo: 'app',
      state: 'failed',
      workflows: [
        ok,
        {
          ...ok,
          name: 'Release',
          state: 'failed',
          url: 'https://bad',
          jobs: ['sign failed'],
        },
      ],
    }),
    [
      '❌ app    Release failed · 2h ago',
      '          sign failed',
      '          https://bad',
    ].join('\n'),
  );
  assert.equal(
    format({ repo: 'app', state: 'failed', workflows: [], error: 'offline' }),
    "❌ app    couldn't check: offline",
  );
});
