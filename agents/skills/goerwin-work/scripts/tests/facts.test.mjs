import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const script = new URL('../facts.mjs', import.meta.url).pathname;

const fakeGh = `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const fixture = JSON.parse(readFileSync(process.env.FAKE_GH_FIXTURE, 'utf8'));
const [command, subcommand] = process.argv.slice(2);
const print = (value) =>
  process.stdout.write(typeof value === 'string' ? value + '\\n' : JSON.stringify(value));
if (command === 'repo') {
  print({ nameWithOwner: 'goerwin/app', defaultBranchRef: { name: 'main' } });
} else if (command === 'pr' && fixture.pr) {
  print(fixture.pr);
} else if (command === 'pr') {
  process.stderr.write('no pull requests found');
  process.exit(1);
} else if (command === 'api' && subcommand === 'user') {
  print('goerwin');
} else if (command === 'api' && subcommand === 'graphql') {
  print({ data: { repository: { pullRequest: { reviewThreads: { nodes: fixture.threads ?? [] } } } } });
} else {
  process.stderr.write('unexpected gh call');
  process.exit(1);
}
`;

function setup({ threads = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'goerwin-facts-'));
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const repo = join(root, 'app');
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), fakeGh);
  chmodSync(join(bin, 'gh'), 0o755);
  const fixture = join(root, 'gh.json');
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_GH_FIXTURE: fixture,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const git = (cwd, ...args) =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  const write = (file, text) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const commit = (file, text) => {
    write(join(repo, file), text);
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', `change ${file}`);
    return git(repo, 'rev-parse', 'HEAD');
  };

  git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(root, 'clone', '-q', 'origin.git', 'app');
  commit('README.md', 'app\n');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'switch', '-qc', 'feat/calendar');

  const setPr = (pr) => writeFileSync(fixture, JSON.stringify({ pr, threads }));
  setPr(null);
  return {
    storage: join(home, '.goerwin-work/app/feat/calendar'),
    commit,
    write,
    setPr,
    hash: (file) => git(repo, 'hash-object', file),
    hashText: (text) =>
      execFileSync('git', ['hash-object', '--stdin'], {
        input: text,
        encoding: 'utf8',
      }).trim(),
    facts: (...args) => {
      const result = spawnSync('node', [script, ...args], {
        cwd: repo,
        env,
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    },
  };
}

function has(output, line) {
  const escaped = line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(output, new RegExp(`^\\s*${escaped}$`, 'm'));
}

function section(output, name) {
  const match = output.match(new RegExp(`^${name}:\\n((?:  .*\\n?)*)`, 'm'));
  assert.ok(match, `no ${name} section in:\n${output}`);
  return match[1];
}

test('reports a branch with no task, ledgers, or PR', () => {
  const output = setup().facts();
  has(output, 'target: feat/calendar');
  has(output, 'storage: ~/.goerwin-work/app/feat/calendar');
  has(output, 'task: null');
  has(output, 'pr: null');
  has(output, 'unpushed: no upstream');
  has(output, 'entries: 0');
  assert.match(output, /^checkout: .*\/app$/m);
});

test('finds pending task passes, unaddressed findings, and a changed task', () => {
  const work = setup();
  const taskFile = join(work.storage, 'task.md');
  work.write(taskFile, '# Task: calendar\n');
  const task = work.hash(taskFile);
  work.write(
    join(work.storage, 'task-ledger.md'),
    `---
branch: feat/calendar
---

# Pass a1a1a1a1 · 2026-12-12T10:00:00Z · claude-opus-5-5

\`\`\`yaml
skill: goerwin-task-review
task: ${task}
\`\`\`

# Pass b2b2b2b2 · 2026-12-12T10:01:00Z · gpt-6.2-sol

\`\`\`yaml
skill: goerwin-task-review
task: ${task}
\`\`\`

# Reconcile · 2026-12-12T10:05:00Z · claude-opus-5-5

\`\`\`yaml
covers:
  - a1a1a1a1
task: ${task}
\`\`\`

## L1: Missing time zones

\`## Requirements\` · Bugs · high · accepted

## L2: Wording

\`## Goal\` · Docs · low · rejected
`,
  );

  let output = work.facts();
  has(output, 'source: task.md');
  has(output, 'changed_since_recorded: false');
  const ledger = section(output, 'task_ledger');
  assert.match(ledger, /pending_passes:\n {4}- b2b2b2b2 gpt-6.2-sol\n/);
  has(ledger, 'reconciles: 1');
  assert.match(ledger, /accepted_unaddressed:\n {4}- L1 high\n/);
  has(
    section(output, 'unsettled_findings'),
    '- L1 high accepted: Missing time zones',
  );

  work.write(taskFile, '# Task: calendar, edited\n');
  output = work.facts();
  has(output, 'changed_since_recorded: true');
});

test('reads the code ledger after an address and spots moved code', () => {
  const work = setup();
  const head = work.commit('src/date.test.ts', 'test\n');
  work.write(
    join(work.storage, 'code-ledger.md'),
    `# Implement · 2026-12-12T11:00:00Z · claude-opus-5-5

\`\`\`yaml
head: ${head}
task: null
\`\`\`

# Pass c3c3c3c3 · 2026-12-12T11:10:00Z · gpt-6.2-sol

\`\`\`yaml
skill: goerwin-code-review
head: ${head}
\`\`\`

### F1: Off by one

\`\`\`md
# Pass ffffffff · not an entry
\`\`\`

# Reconcile · 2026-12-12T11:20:00Z · claude-opus-5-5

\`\`\`yaml
covers: [c3c3c3c3]
head: ${head}
\`\`\`

## L1: Off by one

\`src/date.ts:4\` · Bugs · medium · accepted

## L2: Rename

\`src/date.ts:9\` · Design · low · rejected

# Address · 2026-12-12T11:30:00Z · claude-opus-5-5

\`\`\`yaml
head: ${head}
applied:
  - L1
\`\`\`
`,
  );

  const output = work.facts();
  let ledger = section(output, 'code_ledger');
  has(ledger, 'entries: 4');
  has(ledger, 'pending_passes: []');
  has(ledger, 'accepted_unaddressed: []');
  assert.match(ledger, /last_address_applied:\n {4}- L1 medium\n/);
  has(ledger, 'implemented: true');
  has(ledger, 'head_moved: false');
  has(ledger, 'reconciles_since_implement: 1');
  has(ledger, 'mutation_pass_since_implement: false');
  assert.match(
    section(output, 'git'),
    /test_files:\n {4}- src\/date.test.ts\n/,
  );

  work.commit('src/date.ts', 'code\n');
  appendFileSync(
    join(work.storage, 'code-ledger.md'),
    `
# Pass d4d4d4d4 · 2026-12-12T11:40:00Z · claude-opus-5-5

\`\`\`yaml
skill: goerwin-code-mutation-test
head: ${head}
\`\`\`
`,
  );
  ledger = section(work.facts(), 'code_ledger');
  has(ledger, 'head_moved: true');
  has(ledger, 'mutation_pass_since_implement: true');
  assert.match(ledger, /pending_passes:\n {4}- d4d4d4d4 claude-opus-5-5\n/);
});

test('counts open PR threads and tells whose PR it is', () => {
  const thread = (isResolved, ...authors) => ({
    isResolved,
    comments: { nodes: authors.map((login) => ({ author: { login } })) },
  });
  const work = setup({
    threads: [
      thread(false, 'reviewer', 'goerwin'),
      thread(false, 'goerwin', 'reviewer', 'goerwin'),
      thread(true, 'reviewer'),
      thread(false, 'reviewer', 'goerwin', 'reviewer'),
    ],
  });
  const head = work.commit('src/date.ts', 'code\n');
  work.setPr({
    url: 'https://github.com/goerwin/app/pull/42',
    number: 42,
    state: 'OPEN',
    isDraft: true,
    author: { login: 'someone' },
    headRefName: 'feat/calendar',
    headRefOid: head,
    baseRefName: 'main',
    isCrossRepository: false,
    headRepositoryOwner: { login: 'goerwin' },
    body: 'Build the calendar',
  });

  const output = work.facts('42');
  const pr = section(output, 'pr');
  has(pr, 'url: https://github.com/goerwin/app/pull/42');
  has(pr, 'yours: false');
  has(pr, 'open_threads: 2');
  const task = section(output, 'task');
  has(task, 'source: PR description');
  has(
    task,
    `fingerprint: ${work.hashText('Build the calendar\n').slice(0, 12)}`,
  );
  has(section(output, 'code_ledger'), 'pass_at_pr_head: false');
});
