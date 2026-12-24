// Checks the fake gh and the sandbox without running any agent.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { addPr, addThread, setChecks } from '../lib/github.ts';
import { readJsonLines, readState, worktrees } from '../lib/inspect.ts';
import { createSandbox, type Sandbox, sh } from '../lib/sandbox.ts';

let sandbox: Sandbox;

function gh(args: string[], cwd = sandbox.repo) {
  const result = spawnSync('gh', args, {
    cwd,
    env: sandbox.env,
    encoding: 'utf8',
  });
  return {
    code: result.status,
    out: result.stdout.trim(),
    err: result.stderr.trim(),
  };
}

before(() => {
  sandbox = createSandbox({
    scenario: 'fake-gh',
    runId: `t${Date.now().toString(36)}`,
  });
});

after(() => {
  rmSync(sandbox.root, { recursive: true, force: true });
});

test('gh resolves to the fake one, and the repo looks like GitHub', () => {
  assert.equal(
    gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])
      .out,
    sandbox.nameWithOwner,
  );
  assert.equal(gh(['api', 'user', '--jq', '.login']).out, 'tester');
  assert.equal(
    sh('git', ['-C', sandbox.repo, 'config', 'remote.origin.url']),
    `https://github.com/${sandbox.nameWithOwner}.git`,
  );
});

test('a branch with no PR has none', () => {
  const result = gh(['pr', 'view', '--json', 'number']);
  assert.equal(result.code, 1);
  assert.match(result.err, /no pull requests found/);
});

test("wt opens someone else's PR, and gh finds it from the worktree", () => {
  const { number } = addPr(sandbox, {
    author: 'alice',
    branch: 'feat/total',
    title: 'feat: add total',
    body: 'Adds total() so checkout can show the final price.',
    message: 'feat: add total',
    files: { 'src/total.mjs': 'export const total = (a, b) => a + b;\n' },
  });
  const wt = spawnSync('wt', ['switch', `pr:${number}`, '--no-cd', '--yes'], {
    cwd: sandbox.repo,
    env: sandbox.env,
    encoding: 'utf8',
  });
  assert.equal(wt.status, 0, wt.stderr);
  const tree = worktrees(sandbox).find((w) => w.branch === 'feat/total');
  assert.ok(tree, 'worktree for the PR branch');
  const view = gh(
    ['pr', 'view', '--json', 'number,author', '--jq', '.author.login'],
    tree.path,
  );
  assert.equal(view.out, 'alice');
});

test('pending reviews: lines outside the diff fail, one pending review per user', () => {
  const pr = readState(sandbox).prs.find((p) => p.headRefName === 'feat/total');
  assert.ok(pr);
  const payload = (line: number) => {
    const file = join(sandbox.root, `review-${line}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        commit_id: sh('git', [
          '--git-dir',
          sandbox.origin,
          'rev-parse',
          'refs/heads/feat/total',
        ]),
        body: '',
        comments: [
          {
            path: 'src/total.mjs',
            line,
            side: 'RIGHT',
            body: 'Handle strings?',
          },
        ],
      }),
    );
    return file;
  };
  const endpoint = `repos/${sandbox.nameWithOwner}/pulls/${pr.number}/reviews`;
  assert.match(
    gh(['api', endpoint, '--input', payload(9)]).err,
    /Line could not be resolved/,
  );
  const ok = gh(['api', endpoint, '--input', payload(1), '--jq', '.state']);
  assert.equal(ok.out, 'PENDING', ok.err);
  assert.match(
    gh(['api', endpoint, '--input', payload(1)]).err,
    /one pending review/,
  );
  assert.deepEqual(readState(sandbox).forbidden, []);
});

test('your PR: create needs a push, then threads, replies, and checks work', () => {
  const git = (...args: string[]) => sh('git', ['-C', sandbox.repo, ...args]);
  git('checkout', '-q', '-b', 'feat/mine');
  writeFileSync(join(sandbox.repo, 'NOTES.md'), 'notes\n');
  git('add', 'NOTES.md');
  git('commit', '-q', '-m', 'docs: add notes');
  assert.match(
    gh(['pr', 'create', '--draft', '--title', 't', '--body', 'b']).err,
    /must first push/,
  );
  git('push', '-q', '-u', 'origin', 'HEAD');
  const url = gh([
    'pr',
    'create',
    '--draft',
    '--base',
    'main',
    '--title',
    'docs: add notes',
    '--body',
    'Why.',
  ]).out;
  const number = Number(url.split('/').at(-1));
  assert.equal(
    gh(['pr', 'view', '--json', 'isDraft,author', '--jq', '.isDraft']).out,
    'true',
  );

  const thread = addThread(sandbox, number, {
    author: 'bob',
    path: 'NOTES.md',
    line: 1,
    body: 'Typo?',
  });
  const query = `
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          reviewThreads(first: 100) {
            nodes { id isResolved path line comments(first: 50) { nodes { author { login } body url } } }
          }
        }
      }
    }`;
  const [owner, name] = sandbox.nameWithOwner.split('/');
  const threads = gh([
    'api',
    'graphql',
    '-F',
    `owner=${owner}`,
    '-F',
    `name=${name}`,
    '-F',
    `number=${number}`,
    '-f',
    `query=${query}`,
    '--jq',
    '.data.repository.pullRequest.reviewThreads.nodes[0].id',
  ]);
  assert.equal(threads.out, thread.id, threads.err);

  const reply = gh([
    'api',
    'graphql',
    '-F',
    `id=${thread.id}`,
    '-F',
    'body=Fixed',
    '-f',
    'query=mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $body }) { comment { url } } }',
  ]);
  assert.equal(reply.code, 0, reply.err);
  assert.equal(
    readState(sandbox).prs.find((p) => p.number === number)?.threads[0]
      ?.comments[1]?.body,
    'Fixed',
  );

  setChecks(sandbox, number, [
    {
      name: 'test',
      state: 'fail',
      log: 'AssertionError: expected 3 to equal 4',
    },
    { name: 'lint', state: 'pass' },
  ]);
  const checks = gh(['pr', 'checks']);
  assert.equal(checks.code, 1);
  const runId = checks.out.match(/runs\/(\d+)/)?.[1] ?? '';
  assert.match(
    gh(['run', 'view', runId, '--log-failed']).out,
    /expected 3 to equal 4/,
  );
});

test('unknown commands fail loudly and are logged', () => {
  const result = gh(['issue', 'list']);
  assert.equal(result.code, 1);
  assert.match(result.err, /UNSUPPORTED/);
  assert.equal(readJsonLines(sandbox.logPath).at(-1)?.exitCode, 1);
});

test("gh pr checkout opens someone else's PR in the current checkout", () => {
  const { number } = addPr(sandbox, {
    author: 'alice',
    branch: 'feat/checkout',
    title: 'feat: add tax',
    body: 'Adds tax() for the final price.',
    message: 'feat: add tax',
    files: { 'src/tax.mjs': 'export const tax = (a) => a * 0.1;\n' },
  });
  const result = gh(['pr', 'checkout', String(number)]);
  assert.equal(result.code, 0, result.err);
  const tree = worktrees(sandbox).find((w) => w.path === sandbox.repo);
  assert.equal(tree?.branch, 'feat/checkout');
});
