import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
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
const prUrl = 'https://github.com/goerwin/app/pull/42';

const fakeGh = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const fixture = JSON.parse(readFileSync(process.env.FAKE_GH_FIXTURE, 'utf8'));
const log = process.env.FAKE_GH_LOG;
const args = process.argv.slice(2);
const stdin = args.includes('--input') ? readFileSync(0, 'utf8') : '';
appendFileSync(log, JSON.stringify({ args, stdin }) + '\\n');
const print = (value) =>
  process.stdout.write(typeof value === 'string' ? value + '\\n' : JSON.stringify(value));
const fail = (message) => { process.stderr.write(message); process.exit(1); };
const [command, subcommand] = args;
const path = args.find((arg) => arg.startsWith('repos/')) ?? '';
const posting = args.includes('POST');
const field = (name) => args.find((arg) => arg.startsWith(name + '='))?.slice(name.length + 1);
const pr = '${prUrl}';
if (command === 'repo') {
  print({ nameWithOwner: 'goerwin/app', defaultBranchRef: { name: 'main' } });
} else if (command === 'pr' && subcommand === 'diff') {
  print(fixture.diff ?? '');
} else if (command === 'pr') {
  fixture.pr ? print(fixture.pr) : fail('no pull requests found');
} else if (subcommand === 'user') {
  print('goerwin');
} else if (subcommand === 'graphql' && field('query').includes('addPullRequestReviewThreadReply')) {
  print({ data: { addPullRequestReviewThreadReply: { comment: { databaseId: 900, url: pr + '#discussion_r900' } } } });
} else if (subcommand === 'graphql') {
  print({ data: { repository: { pullRequest: { reviewThreads: { nodes: fixture.threads ?? [] } } } } });
} else if (posting && path.endsWith('/reviews')) {
  writeFileSync(log + '.review', stdin);
  print({ id: 77, html_url: pr + '#pullrequestreview-77' });
} else if (path.includes('/reviews/77/comments')) {
  const review = JSON.parse(readFileSync(log + '.review', 'utf8'));
  print(review.comments.map((comment, index) => ({
    id: 500 + index, path: comment.path, body: comment.body, html_url: pr + '#discussion_r' + (500 + index),
  })));
} else if (path.includes('/reviews')) {
  print(fixture.reviews ?? []);
} else if (posting && path.endsWith('/comments')) {
  print({ id: 800, html_url: pr + '#issuecomment-800' });
} else if (path.includes('/comments')) {
  print(fixture.comments ?? []);
} else {
  fail('unexpected gh call: ' + args.join(' '));
}
`;

const bugReview = `One bug.

## Areas reviewed

- Bugs: F1
- Design: clean

### F1: Off by one

\`src/date.ts:4\` · Bugs · high

The loop skips the last day.

## Checks

Ran the date tests.
`;

const cleanReview = `Looks fine.

## Areas reviewed

- Bugs: clean

No actionable findings.
`;

const taskReview = `One gap.

## Areas reviewed

- Requirements: F1

### F1: Missing time zones

\`task.md#Requirements\` · Requirements · medium

Nothing says which time zone dates use.
`;

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'goerwin-work-'));
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const repo = join(root, 'app');
  mkdirSync(home);
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), fakeGh);
  chmodSync(join(bin, 'gh'), 0o755);
  const fixtureFile = join(root, 'gh.json');
  const log = join(root, 'gh.log');
  writeFileSync(log, '');
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_GH_FIXTURE: fixtureFile,
    FAKE_GH_LOG: log,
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

  let fixture = { pr: null };
  const github = (changes) => {
    fixture = { ...fixture, ...changes };
    writeFileSync(fixtureFile, JSON.stringify(fixture));
  };
  github({});
  const storage = join(home, '.goerwin-work/app/feat/calendar');
  const work = (...args) =>
    spawnSync('node', [script, ...args], { cwd: repo, env, encoding: 'utf8' });
  const succeed = (...args) => {
    const result = work(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  let files = 0;
  const file = (text) => {
    files += 1;
    const path = join(root, `file-${files}.md`);
    writeFileSync(path, text);
    return path;
  };
  const startPass = (kind, ...extra) =>
    succeed(
      'pass',
      'start',
      kind,
      '--skill',
      kind === 'task' ? 'goerwin-task-review' : 'goerwin-code-review',
      '--model',
      'claude-opus-5-5',
      ...extra,
    ).match(/Started pass ([0-9a-f]{8})/)[1];
  const finishPass = (id, text) => succeed('pass', 'finish', id, file(text));
  return {
    repo,
    storage,
    head: () => git(repo, 'rev-parse', 'HEAD'),
    commit,
    write,
    github,
    work,
    succeed,
    file,
    startPass,
    finishPass,
    reviewed: (kind, text) => {
      const id = startPass(kind);
      finishPass(id, text);
      return id;
    },
    status: () => succeed('status'),
    store: () => JSON.parse(readFileSync(join(storage, 'work.json'), 'utf8')),
    calls: () =>
      lines(readFileSync(log, 'utf8')).map((line) => JSON.parse(line).args),
    postedReview: () => JSON.parse(readFileSync(`${log}.review`, 'utf8')),
  };
}

function lines(text) {
  return text.split('\n').filter(Boolean);
}

function pr(head, author = 'goerwin') {
  return {
    url: prUrl,
    number: 42,
    state: 'OPEN',
    isDraft: true,
    author: { login: author },
    headRefName: 'feat/calendar',
    headRefOid: head,
    baseRefName: 'main',
    isCrossRepository: false,
    headRepositoryOwner: { login: 'goerwin' },
    body: 'Build the calendar',
  };
}

function thread(id, path, line, ...comments) {
  return {
    id,
    path,
    line,
    originalLine: line,
    comments: {
      nodes: comments.map(([databaseId, login]) => ({
        databaseId,
        url: `${prUrl}#discussion_r${databaseId}`,
        author: { login },
        originalCommit: { oid: 'a'.repeat(40) },
      })),
    },
  };
}

function failed(result, ...messages) {
  assert.equal(result.status, 1, result.stdout);
  for (const message of messages) {
    assert.ok(result.stderr.includes(message), result.stderr);
  }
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

test('reports a branch with no task, work, or PR', () => {
  const work = setup();
  const output = work.status();
  has(output, 'target: feat/calendar');
  has(output, 'storage: ~/.goerwin-work/app/feat/calendar');
  has(output, 'task: null');
  has(output, 'pr: null');
  has(output, 'unpushed: no upstream');
  has(output, 'implemented: false');
  assert.match(output, /^checkout: .*\/app$/m);
  assert.equal(work.succeed('path'), work.storage);
});

test('records a pass from start to finish with the checkout as it was', () => {
  const work = setup();
  const base = work.head();
  const head = work.commit('src/date.ts', 'code\n');
  work.write(join(work.repo, 'src/new.ts'), 'new\n');

  const id = work.startPass('code', '--effort', 'high');
  assert.match(
    section(work.status(), 'code_work'),
    new RegExp(`unfinished_passes:\\n {4}- ${id} claude-opus-5-5\\n`),
  );

  const broken = bugReview
    .replace('## Areas reviewed', '## Areas')
    .replace(' · Bugs · high', ' · Bugs');
  failed(
    work.work('pass', 'finish', id, work.file(broken)),
    'Not recorded',
    'add the "## Areas reviewed" list',
    'F1 needs the line',
  );
  assert.equal(
    work.finishPass(id, bugReview),
    `Finished pass ${id} with 1 report(s).`,
  );
  failed(
    work.work('pass', 'finish', id, work.file(bugReview)),
    'is already finished',
  );

  const { passes, reports } = work.store();
  assert.equal(passes[0].started.head, head);
  assert.equal(passes[0].merge_base, base);
  assert.equal(passes[0].uncommitted, true);
  assert.equal(passes[0].effort, 'high');
  assert.match(passes[0].worktree, /\/app$/);
  assert.deepEqual(
    {
      id: reports[0].id,
      location: reports[0].location,
      area: reports[0].area,
      severity: reports[0].severity,
      body: reports[0].body,
    },
    {
      id: `${id}/1`,
      location: 'src/date.ts:4',
      area: 'Bugs',
      severity: 'high',
      body: 'The loop skips the last day.',
    },
  );
  assert.match(
    section(work.status(), 'code_work'),
    new RegExp(`untriaged:\\n {4}- ${id}/1 high: Off by one\\n`),
  );

  work.startPass('task');
  const task = work.store().passes[1];
  assert.equal(task.scope, 'task.md');
  assert.equal(task.merge_base, null);
  assert.equal(task.uncommitted, false);
});

test('triages reports into findings, decides, and fixes them', () => {
  const work = setup();
  const first = work.reviewed('code', bugReview);
  const second = work.reviewed('code', bugReview);

  failed(work.work('triage', `${first}/1`), 'either --new or --to');
  failed(work.work('triage', 'nope/1', '--new'), 'No report nope/1');
  assert.equal(
    work.succeed('triage', `${first}/1`, '--new'),
    `Triaged ${first}/1 to C1.`,
  );
  work.succeed('triage', `${second}/1`, '--to', 'C1');

  const taskPass = work.reviewed('task', taskReview);
  assert.match(work.succeed('triage', `${taskPass}/1`, '--new'), /to T1\.$/);
  failed(
    work.work('triage', `${taskPass}/1`, '--to', 'C1'),
    'C1 is a code finding',
  );

  failed(work.work('decide', 'C1', 'accepted'), 'decide needs');
  work.succeed('decide', 'C1', 'accepted', 'breaks', 'the', 'last', 'day');
  let code = section(work.status(), 'code_work');
  has(code, 'untriaged: []');
  assert.match(code, /accepted:\n {4}- C1 high: Off by one\n/);
  has(code, 'rounds: 1');

  assert.equal(work.succeed('fix', 'C1'), 'C1: fixed');
  failed(work.work('fix', 'C1'), 'C1 is already fixed');
  code = section(work.status(), 'code_work');
  assert.match(code, /fixed_since_newest_pass:\n {4}- C1 high: Off by one\n/);

  const third = work.reviewed('code', bugReview);
  code = section(work.status(), 'code_work');
  has(code, 'fixed_since_newest_pass: []');
  has(code, 'rounds: 2');
  assert.match(
    work.succeed('triage', `${third}/1`, '--to', 'C1'),
    /C1 is fixed: decide whether that still holds\.$/,
  );

  const shown = work.succeed('show', 'code');
  assert.match(shown, /^## C1: Off by one$/m);
  has(shown, '`src/date.ts:4` · Bugs · high · fixed');
  has(shown, `Reports: ${first}/1, ${second}/1, ${third}/1`);
  assert.match(shown, /accepted: breaks the last day$/m);
  assert.match(shown, new RegExp(`fixed in ${work.head().slice(0, 12)}$`, 'm'));
  assert.doesNotMatch(shown, /T1/);
});

test('tracks the build, and HEAD and task changes outside the flow', () => {
  const work = setup();
  work.write(join(work.storage, 'task.md'), '# Task: calendar\n');
  work.reviewed('task', cleanReview);
  work.reviewed('code', cleanReview);

  assert.match(work.succeed('implemented'), /^Recorded the build at/);
  const output = work.status();
  has(output, 'head_changed: false');
  let code = section(output, 'code_work');
  has(code, 'implemented: true');
  has(code, 'passes: 0');
  has(code, 'task_changed_since_implemented: false');

  work.commit('src/date.ts', 'code\n');
  has(work.status(), 'head_changed: true');

  work.write(join(work.storage, 'task.md'), '# Task: calendar, edited\n');
  work.reviewed('task', cleanReview);
  code = section(work.status(), 'code_work');
  has(code, 'task_changed_since_implemented: true');
});

test('imports comments on your PR, skips your thread replies, and reopens on new ones', () => {
  const work = setup();
  work.github({
    pr: pr(work.head()),
    threads: [thread('PRRT_1', 'src/a.ts', 4, [1, 'reviewer'], [2, 'goerwin'])],
    reviews: [
      {
        id: 10,
        body: 'Overall fine',
        user: { login: 'bot[bot]' },
        html_url: `${prUrl}#pullrequestreview-10`,
        commit_id: work.head(),
      },
      { id: 11, body: '', user: { login: 'reviewer' } },
    ],
    comments: [
      {
        id: 20,
        user: { login: 'goerwin' },
        html_url: `${prUrl}#issuecomment-20`,
      },
    ],
  });

  has(section(work.status(), 'pr'), 'unimported_comments: 3');
  assert.equal(
    work.succeed('import-github'),
    'Imported 3 comment(s). New findings: C1, C2, C3.',
  );
  assert.equal(work.succeed('import-github'), 'No new PR comments.');
  const [first] = work.store().findings;
  assert.equal(first.location, 'src/a.ts:4');
  assert.equal(first.status, 'open');
  assert.equal(first.github.key, 'thread:PRRT_1');
  let output = work.status();
  has(section(output, 'pr'), 'unimported_comments: 0');
  assert.match(
    section(output, 'code_work'),
    /open:\n {4}- C1 unrated: Comment by @reviewer on src\/a\.ts\n/,
  );

  work.succeed('decide', 'C1', 'rejected', 'fine as is', '--severity', 'low');
  work.github({
    threads: [
      thread(
        'PRRT_1',
        'src/a.ts',
        4,
        [1, 'reviewer'],
        [2, 'goerwin'],
        [3, 'reviewer'],
      ),
    ],
  });
  assert.equal(
    work.succeed('import-github'),
    'Imported 1 comment(s). New comments on: C1.',
  );
  const reopened = work.store().findings[0];
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.reason, 'new comment by @reviewer');
  assert.equal(reopened.severity, 'low');

  assert.equal(
    work.succeed('reply', 'C1', 'Still', 'fine'),
    `Replied on C1: ${prUrl}#discussion_r900`,
  );
  assert.ok(
    work
      .calls()
      .some(
        (call) =>
          call.includes('thread=PRRT_1') && call.includes('body=Still fine'),
      ),
  );
  work.succeed('reply', 'C3', 'Noted');
  work.github({
    comments: [
      {
        id: 20,
        user: { login: 'goerwin' },
        html_url: `${prUrl}#issuecomment-20`,
      },
      {
        id: 800,
        user: { login: 'goerwin' },
        html_url: `${prUrl}#issuecomment-800`,
      },
    ],
  });
  output = work.status();
  has(section(output, 'pr'), 'unimported_comments: 0');
});

test("on someone else's PR, keeps their comments as raised and posts only new findings", () => {
  const work = setup();
  const head = work.commit('src/date.ts', 'code\n');
  work.github({
    pr: pr(head, 'someone'),
    threads: [thread('PRRT_1', 'src/date.ts', 4, [1, 'someone-else'])],
    diff: [
      'diff --git a/src/date.ts b/src/date.ts',
      '--- a/src/date.ts',
      '+++ b/src/date.ts',
      '@@ -1,2 +1,10 @@',
      '+code',
    ].join('\n'),
  });
  assert.match(work.succeed('import-github'), /New findings: C1\.$/);
  const imported = work.store().findings[0];
  assert.equal(imported.status, 'accepted');
  assert.equal(imported.reason, 'already on GitHub, by @someone-else');

  const id = work.reviewed(
    'code',
    `Two bugs.

## Areas reviewed

- Bugs: F1, F2

### F1: Wrong month

\`src/date.ts:2-3\` · Bugs · high

Months start at zero.

### F2: Leaks a timer

\`src/other.ts:9\` · Bugs · medium

The interval is never cleared.
`,
  );
  has(section(work.status(), 'code_work'), 'pass_at_pr_head: true');
  work.succeed('triage', `${id}/1`, '--new');
  work.succeed('triage', `${id}/2`, '--new');
  work.succeed('decide', 'C2', 'C3', 'accepted', 'real bugs');

  failed(
    work.work('post', work.file('## C1\n\nSame as above\n')),
    'C1 is already on GitHub',
  );
  const posted = work.succeed(
    'post',
    work.file(
      '## C2\n\nMonths start at zero here.\n\n## C3\n\nThis interval never stops.\n',
    ),
  );
  assert.equal(
    posted,
    `C2: ${prUrl}#discussion_r500\nC3: ${prUrl}#pullrequestreview-77`,
  );
  const review = work.postedReview();
  assert.equal(review.commit_id, head);
  assert.deepEqual(review.comments, [
    {
      path: 'src/date.ts',
      line: 3,
      side: 'RIGHT',
      start_line: 2,
      start_side: 'RIGHT',
      body: 'Months start at zero here.',
    },
  ]);
  assert.equal(review.body, '`src/other.ts:9`: This interval never stops.');

  work.github({
    threads: [
      thread('PRRT_1', 'src/date.ts', 4, [1, 'someone-else']),
      thread('PRRT_2', 'src/date.ts', 3, [500, 'goerwin'], [501, 'someone']),
    ],
  });
  assert.equal(
    work.succeed('import-github'),
    'Imported 1 comment(s). New comments on: C2.',
  );
  assert.equal(work.store().findings[1].status, 'accepted');
});

test('archives the work of an earlier PR on the same branch', () => {
  const work = setup();
  work.github({
    pr: { ...pr(work.head()), url: 'https://github.com/goerwin/app/pull/41' },
  });
  work.reviewed('code', cleanReview);
  work.github({ pr: pr(work.head()) });
  work.reviewed('code', cleanReview);

  assert.ok(existsSync(join(work.storage, '.archive/pr-41/work.json')));
  const store = work.store();
  assert.equal(store.pr, prUrl);
  assert.equal(store.passes.length, 1);
});

test('stops at a lock held for over 10 minutes', () => {
  const work = setup();
  const lock = join(work.storage, 'work.lock');
  mkdirSync(lock, { recursive: true });
  writeFileSync(
    join(lock, 'since'),
    String(Math.floor(Date.now() / 1000) - 700),
  );

  failed(
    work.work('implemented'),
    "Ask the user; never remove someone else's lock",
  );
  assert.equal(existsSync(lock), true);
});
