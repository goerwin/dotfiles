import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const script = new URL('../work.mjs', import.meta.url).pathname;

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
  const work = (...args) =>
    spawnSync('node', [script, ...args], { cwd: repo, env, encoding: 'utf8' });
  const succeed = (...args) => {
    const result = work(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  let entries = 0;
  return {
    repo,
    storage: join(home, '.goerwin-work/app/feat/calendar'),
    head: () => git(repo, 'rev-parse', 'HEAD'),
    commit,
    write,
    setPr,
    hash: (file) => git(repo, 'hash-object', file),
    hashText: (text) =>
      execFileSync('git', ['hash-object', '--stdin'], {
        input: text,
        encoding: 'utf8',
      }).trim(),
    work,
    succeed,
    facts: (...args) => succeed('facts', ...args),
    append: (kind, text, ...args) => {
      entries += 1;
      const file = join(root, `entry-${entries}.md`);
      writeFileSync(file, text);
      return work('append', kind, file, ...args);
    },
  };
}

function pass(head) {
  return `# Pass · claude-opus-5-5

\`\`\`yaml
skill: goerwin-code-review
head: ${head}
task: null
merge_base: null
worktree: /tmp/app
uncommitted: false
scope: .
model: claude-opus-5-5
effort: high
rubric: null
\`\`\`

One bug.

## Areas reviewed

- Bugs: F1
- Design: clean

### F1: Off by one

\`src/date.ts:4\` · Bugs · high

The loop skips the last day.
`;
}

function reconcile(head, covers, findings = ['L1']) {
  const sections = findings.map(
    (id) => `## ${id}: Off by one

\`src/date.ts:4\` · Bugs · high · accepted

Passes: ${covers} F1 (1/1)
`,
  );
  return `# Reconcile · claude-opus-5-5

\`\`\`yaml
covers:
  - ${covers}
head: ${head}
task: null
decided_by: feedback-bar
\`\`\`

${sections.join('\n')}`;
}

const answers = {
  'your exact model ID': 'claude-opus-5-5',
  'your reasoning effort, or default': 'high',
  'the rubric used, or null': 'null',
  'user or feedback-bar': 'user',
  'the IDs of the findings you applied, as a list': '[L1]',
  'the URLs of the replies you posted, as a list': '[]',
  'one or two lines on what the step did': 'Did the step.',
};

// Fills a draft's placeholders the way an agent would.
function filled(draft, extra = {}) {
  const values = { ...answers, ...extra };
  return draft.replace(/<fill: ([^>]*)>/g, (match, what) => {
    assert.ok(what in values, `no answer for ${match}`);
    return values[what];
  });
}

function appendedPass(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.match(/# Pass ([0-9a-f]{8}) /)[1];
}

function refused(result, ...problems) {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /Not appended/);
  for (const problem of problems)
    assert.ok(result.stderr.includes(problem), result.stderr);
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

test('prints the storage folder and the task fingerprint', () => {
  const work = setup();
  assert.equal(work.succeed('path').trim(), work.storage);
  assert.equal(work.succeed('fingerprint').trim(), 'null');

  const taskFile = join(work.storage, 'task.md');
  work.write(taskFile, '# Task: calendar\n');
  assert.equal(work.succeed('fingerprint').trim(), work.hash(taskFile));
});

test('appends a pass with its ID and time, starting the ledger', () => {
  const work = setup();
  const result = work.append('code', pass(work.head()));
  assert.match(
    result.stdout,
    /^Appended "# Pass [0-9a-f]{8} · \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ · claude-opus-5-5" to ~\/\.goerwin-work\/app\/feat\/calendar\/code-ledger\.md$/m,
  );
  const id = appendedPass(result);

  const ledger = readFileSync(join(work.storage, 'code-ledger.md'), 'utf8');
  assert.match(
    ledger,
    /^---\nproject: app\nrepository: goerwin\/app\nbranch: feat\/calendar\nbase: main\npr: null\n---\n/,
  );
  assert.match(ledger, /### F1: Off by one/);
  assert.match(
    section(work.facts(), 'code_ledger'),
    new RegExp(`pending_passes:\\n {4}- ${id} claude-opus-5-5\\n`),
  );
});

test('refuses a malformed pass and writes nothing', () => {
  const work = setup();
  const head = work.head();
  refused(
    work.append(
      'code',
      pass(head)
        .replace('rubric: null\n', '')
        .replace('`src/date.ts:4` · Bugs · high', '`src/date.ts:4` · Bugs')
        .concat('\n### F2: Unlisted\n\n`src/a.ts:1` · Design · low\n'),
    ),
    'add the yaml keys: rubric',
    'F1 needs the line',
    'list F2 under its area',
  );
  refused(
    work.append('code', pass(head).replace('task: null', 'task: abc123')),
    'task must be a full 40-character hash or null',
  );
  assert.equal(existsSync(join(work.storage, 'code-ledger.md')), false);

  const timed = work.append(
    'code',
    pass(head).replace('# Pass ·', '# Pass 1234abcd · 2026-12-12T10:00:00Z ·'),
  );
  assert.equal(timed.status, 1);
  assert.match(timed.stderr, /Start the entry with/);
});

test('checks a reconcile against the passes and reconciles before it', () => {
  const work = setup();
  const head = work.head();
  const id = appendedPass(work.append('code', pass(head)));

  refused(
    work.append('code', reconcile(head, 'deadbeef'), '--after', 'none'),
    "covers lists deadbeef, which isn't a pass in this ledger",
  );
  refused(
    work.append('code', reconcile(head, id)),
    'pass --after with the newest # Reconcile heading you read, or none',
  );
  const first = work.append('code', reconcile(head, id), '--after', 'none');
  assert.equal(first.status, 0, first.stderr);
  const heading = first.stdout.match(/"(# Reconcile [^"]+)"/)[1];

  refused(
    work.append('code', reconcile(head, id, ['L2']), '--after', 'none'),
    'another reconcile was added since you read the ledger',
    'keep L1',
  );
  const second = work.append(
    'code',
    reconcile(head, id, ['L1', 'L2']),
    '--after',
    heading,
  );
  assert.equal(second.status, 0, second.stderr);

  refused(
    work.append(
      'code',
      `# Address · claude-opus-5-5

\`\`\`yaml
head: ${head}
task: null
applied:
  - L9
threads: []
pushed: false
\`\`\`
`,
    ),
    "applied lists L9, which the newest reconcile entry doesn't have",
  );
});

test('drafts a reconcile that appends once its placeholders are edited', () => {
  const work = setup();
  const taskFile = join(work.storage, 'task.md');
  work.write(taskFile, '# Task: calendar\n');
  const head = work.head();
  const first = appendedPass(work.append('code', pass(head)));
  const reconciled = work.append(
    'code',
    reconcile(head, first, ['L1', 'L2']).concat(
      '\n```md\n## L9: Not a finding\n```\n',
    ),
    '--after',
    'none',
  );
  const heading = reconciled.stdout.match(/"(# Reconcile [^"]+)"/)[1];

  const none = work.work('draft', 'reconcile', 'code');
  assert.equal(none.status, 1);
  assert.match(none.stderr, /No pending passes in code-ledger\.md/);

  const second = appendedPass(work.append('code', pass(head)));
  const result = work.work('draft', 'Reconcile', 'code');
  assert.equal(result.status, 0, result.stderr);
  const draft = result.stdout;
  assert.match(draft, new RegExp(`^covers:\\n  - ${second}\\n`, 'm'));
  has(draft, `head: ${head}`);
  has(draft, `task: ${work.hash(taskFile)}`);
  assert.match(
    draft,
    /## L1: Off by one\n\n`src\/date.ts:4` · Bugs · high · accepted/,
  );
  assert.match(
    draft,
    /## L2: Off by one[\s\S]*```md\n## L9: Not a finding\n```/,
  );
  assert.match(
    result.stderr,
    new RegExp(`Covers ${second} \\(claude-opus-5-5\\)`),
  );
  assert.match(result.stderr, /New findings start at L3/);
  assert.ok(result.stderr.includes(`--after "${heading}"`), result.stderr);

  refused(
    work.append('code', draft, '--after', heading),
    'line 1: # Reconcile · <fill: your exact model ID>',
    'decided_by: <fill: user or feedback-bar>',
  );
  const appended = work.append('code', filled(draft), '--after', heading);
  assert.equal(appended.status, 0, appended.stderr);
});

test('drafts a pass from the checkout before the review starts', () => {
  const work = setup();
  const base = work.head();
  const head = work.commit('src/date.ts', 'code\n');
  work.write(join(work.repo, 'src/new.ts'), 'new\n');

  const result = work.work(
    'draft',
    'pass',
    'code',
    '--skill',
    'goerwin-code-review',
    '--scope',
    '.',
  );
  assert.equal(result.status, 0, result.stderr);
  const draft = result.stdout;
  assert.match(
    draft,
    new RegExp(
      `skill: goerwin-code-review\\nhead: ${head}\\ntask: null\\nmerge_base: ${base}\\nworktree: .*/app\\nuncommitted: true\\nscope: \\.\\nmodel: <fill: your exact model ID>\\n`,
    ),
  );
  assert.match(result.stderr, /Draft a pass before reviewing/);
  const review = pass(head).split('\n```\n')[1].trim();
  const appended = work.append(
    'code',
    filled(draft, { 'a short assessment, then the findings format': review }),
  );
  assert.equal(appended.status, 0, appended.stderr);

  const task = work.succeed(
    'draft',
    'Pass',
    'task',
    '--skill',
    'goerwin-task-review',
  );
  has(task, 'merge_base: null');
  has(task, 'uncommitted: false');
  has(task, 'scope: task.md');
});

test('drafts step entries with what the script can fill in', () => {
  const work = setup();
  const head = work.head();

  const implement = work.succeed('draft', 'Implement', 'code');
  assert.match(implement, new RegExp(`^head: ${head}\\ntask: null\\n`, 'm'));
  refused(
    work.append('code', implement),
    'line 1: # Implement · <fill: your exact model ID>',
  );
  assert.equal(work.append('code', filled(implement)).status, 0);
  const wrongLedger = work.work('draft', 'Implement', 'task');
  assert.equal(wrongLedger.status, 1);
  assert.match(wrongLedger.stderr, /belongs in the code ledger/);

  const id = appendedPass(work.append('code', pass(head)));
  const reconciled = work.append(
    'code',
    reconcile(head, id),
    '--after',
    'none',
  );
  assert.equal(reconciled.status, 0, reconciled.stderr);
  const address = work.work('draft', 'Address', 'code');
  assert.equal(address.status, 0, address.stderr);
  has(address.stdout, 'pushed: false');
  assert.match(
    address.stderr,
    /Accepted in the newest reconcile: L1 high: Off by one/,
  );
  assert.equal(work.append('code', filled(address.stdout)).status, 0);

  work.setPr({
    url: 'https://github.com/goerwin/app/pull/42',
    number: 42,
    state: 'OPEN',
    isDraft: true,
    author: { login: 'goerwin' },
    headRefName: 'feat/calendar',
    headRefOid: head,
    baseRefName: 'main',
    isCrossRepository: false,
    headRepositoryOwner: { login: 'goerwin' },
    body: 'Build the calendar',
  });
  const publish = work.succeed('draft', 'Publish', 'code');
  has(publish, `task: ${work.hashText('Build the calendar\n')}`);
  has(publish, 'pr: https://github.com/goerwin/app/pull/42');
  assert.equal(work.append('code', filled(publish)).status, 0);
});

test('stops at a lock held for over 10 minutes', () => {
  const work = setup();
  const lock = join(work.storage, 'code-ledger.lock');
  mkdirSync(lock, { recursive: true });
  writeFileSync(
    join(lock, 'since'),
    String(Math.floor(Date.now() / 1000) - 700),
  );

  const result = work.append('code', pass(work.head()));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Ask the user; never remove someone else's lock/);
  assert.equal(existsSync(lock), true);
});
