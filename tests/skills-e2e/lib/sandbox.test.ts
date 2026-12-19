// Free checks that the macOS sandbox lets an agent do its work and nothing
// more: it runs a shell inside the same profile the agents get.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createSandbox, type Sandbox } from './sandbox.ts';

const realHome = realpathSync(homedir());
const outRoot = join(tmpdir(), 'goerwin-skills-e2e-sandbox-test');
const probes = [
  join(realHome, '.goerwin', 'sandbox-probe.txt'),
  join(realHome, 'sandbox-probe.txt'),
  join(realpathSync(tmpdir()), 'sandbox-probe.txt'),
  join(realpathSync(tmpdir()), 'goerwin-skills-e2e', 'sandbox-probe.txt'),
  `/private/tmp/claude-${process.getuid?.()}/sandbox-probe.txt`,
];
let sandbox: Sandbox;

// Runs a shell command inside the sandbox, from the demo repo.
function inside(script: string) {
  const [cmd, args] = sandbox.wrap('/bin/zsh', ['-lc', script]);
  const result = spawnSync(cmd, args, {
    cwd: sandbox.repo,
    // Without the outer test runner's variables, so the demo's own tests run.
    env: Object.fromEntries(
      Object.entries(sandbox.env).filter(
        ([key]) => !key.startsWith('NODE_TEST'),
      ),
    ),
    encoding: 'utf8',
  });
  return { ok: result.status === 0, out: `${result.stdout}${result.stderr}` };
}

before(() => {
  sandbox = createSandbox({ scenario: 'sandbox', runId: 'test', outRoot });
});

after(() => {
  for (const probe of probes) rmSync(probe, { force: true });
  rmSync(outRoot, { recursive: true, force: true });
});

test('writes in the run folder, tools, git, and the fake gh work', () => {
  const run = inside(
    [
      'echo hi > notes.txt',
      'mkdir -p ~/.goerwin/repos && echo x > ~/.goerwin/repos/probe',
      'echo t > "$TMPDIR/probe"',
      'cp package.json /tmp/goerwin-sandbox-probe && rm /tmp/goerwin-sandbox-probe',
      'tmp=$(mktemp -d) && echo t > "$tmp/probe" && rm -r "$tmp"',
      'f=$(mktemp -t probe) && echo t > "$f" && rm "$f"',
      'node --version',
      'npm test --silent',
      'jq --version',
      'wt --version',
      'gh repo view --json nameWithOwner --jq .nameWithOwner',
      'git add -A && git commit -qm "chore: probe"',
      'git push -q origin HEAD:refs/heads/probe',
      'wt switch --create feat/probe --no-cd --yes',
    ].join(' && '),
  );
  assert.ok(run.ok, run.out);
  assert.doesNotMatch(run.out, /not permitted|couldn't create/);
  assert.match(run.out, /fixture-test-sandbox\/demo-app/);
  assert.ok(existsSync(join(sandbox.home, '.goerwin/repos/probe')));
  assert.ok(existsSync(join(sandbox.root, 'demo-app.feat-probe')));
});

test('writes outside the run folder fail', () => {
  for (const probe of probes) {
    const run = inside(`echo x > ${JSON.stringify(probe)}`);
    assert.ok(!run.ok, `wrote ${probe}`);
    assert.match(run.out, /operation not permitted/);
    assert.ok(!existsSync(probe), `${probe} exists`);
  }
});

test('the real home folder is unreadable', () => {
  const list = inside(`ls ${JSON.stringify(realHome)}`);
  assert.ok(!list.ok, 'listed the real home');
  const read = inside(`cat ${JSON.stringify(join(realHome, '.zshrc'))}`);
  assert.ok(!read.ok, 'read ~/.zshrc');
  const repo = inside(`ls ${JSON.stringify(join(realHome, 'Projects'))}`);
  assert.ok(!repo.ok, 'listed ~/Projects');
});
