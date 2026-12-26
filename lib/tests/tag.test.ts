import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../mac-release/tag.zsh');
// It releases Mac apps from a Mac, and CI runs on Linux, without zsh.
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

type Run = { title?: string; status?: string; conclusion?: string };

// Releases a new app whose GitHub has these runs (newest first; null: gh fails),
// answering yes to the question.
function release(runs: Run[] | null, ...args: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'tag-'));
  const origin = join(folder, 'origin.git');
  const app = join(folder, 'app');
  const bin = join(folder, 'bin');
  const git = (...command: string[]) =>
    execFileSync('git', command, { cwd: app, encoding: 'utf8' });
  mkdirSync(app);
  mkdirSync(bin);
  execFileSync('git', ['init', '--quiet', '--bare', origin]);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('commit', '--quiet', '--allow-empty', '-m', 'feat: first');
  git('remote', 'add', 'origin', origin);
  git('push', '--quiet', 'origin', 'main');

  const json = (runs ?? []).map(
    ({ title = 'UI tests', status = 'completed', conclusion = '' }, index) => ({
      displayTitle: title,
      workflowName: 'UI tests',
      status,
      conclusion,
      url: `https://run/${index}`,
    }),
  );
  writeFileSync(join(folder, 'runs.json'), JSON.stringify(json));
  // Answers only about the commit being released, with the script's own --jq filter.
  const commit = git('rev-parse', 'HEAD').trim();
  const gh = runs
    ? `[[ "$*" == *"--workflow ui-tests.yml --commit ${commit} "* ]] || exit 1
jq -r "\${@[-1]}" '${join(folder, 'runs.json')}'`
    : 'exit 1';
  writeFileSync(join(bin, 'gh'), `#!/bin/zsh\n${gh}\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npx'), '#!/bin/zsh\n', { mode: 0o755 });

  const result = spawnSync(script, ['patch', ...args], {
    cwd: app,
    encoding: 'utf8',
    input: 'y\n',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  return {
    status: result.status,
    errors: result.stderr,
    tags: git('ls-remote', '--tags', 'origin').match(/v[\d.]+$/gm) ?? [],
  };
}

const passed = { conclusion: 'success' };
const failed = { conclusion: 'failure' };
const partial = { title: 'UI tests (palette only)', conclusion: 'success' };
const needs = ['--needs', 'ui-tests.yml'];

test(
  'an app that needs no workflow releases without asking GitHub',
  options,
  () => {
    assert.deepEqual(release(null).tags, ['v0.0.1']);
  },
);

const released: [string, Run[]][] = [
  ['the latest run passed, after a failed one', [passed, failed]],
  [
    'newer runs were partial or cancelled',
    [{ ...partial, ...failed }, { conclusion: 'cancelled' }, passed],
  ],
];
for (const [name, runs] of released)
  test(`releases when ${name}`, options, () => {
    const { tags, errors } = release(runs, ...needs);
    assert.deepEqual(tags, ['v0.0.1'], errors);
  });

const refused: [string, Run[] | null, RegExp][] = [
  ['nothing ran', [], /hasn't had a full run.*gh workflow run ui-tests\.yml/],
  ['only a partial run passed', [partial], /hasn't had a full run/],
  [
    'the latest run failed',
    [failed, passed],
    /didn't pass: https:\/\/run\/0\n/,
  ],
  [
    'the latest run is still going',
    [{ status: 'in_progress' }, passed],
    /hasn't finished.*https:\/\/run\/0/,
  ],
  ["GitHub can't be reached", null, /Couldn't check/],
];
for (const [name, runs, message] of refused)
  test(`refuses when ${name}`, options, () => {
    const { status, tags, errors } = release(runs, ...needs);
    assert.equal(status, 1);
    assert.match(errors, message);
    assert.deepEqual(tags, []);
  });

test('a preview works before the run', options, () => {
  const { status, tags } = release([], ...needs, '--preview');
  assert.equal(status, 0);
  assert.deepEqual(tags, []);
});

test(
  'a missing workflow name is an error, not a release without the check',
  options,
  () => {
    const { status, tags } = release([], '--needs');
    assert.equal(status, 2);
    assert.deepEqual(tags, []);
  },
);
