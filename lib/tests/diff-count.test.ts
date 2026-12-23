import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  countFiles,
  defaultExclude,
  globToRegExp,
} from '../diff-count/count.ts';
import {
  type Comparison,
  compare,
  parseDiff,
  readChanges,
} from '../diff-count/git.ts';

const lines = (count: number, text = 'line') =>
  Array.from({ length: count }, (_, i) => `${text} ${i}\n`).join('');

function makeRepo(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'diff-count-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: root, stdio: 'pipe' },
    );
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  git('init', '-q');
  return { root, git, write };
}

test('globToRegExp matches like the editor, dot folders included', () => {
  const matches = (glob: string, path: string) => globToRegExp(glob).test(path);
  assert.ok(matches('**/tests/**', 'tests/a.ts'));
  assert.ok(matches('**/tests/**', 'home/.claude/tests/a.ts'));
  assert.ok(!matches('**/tests/**', 'src/latests/a.ts'));
  assert.ok(matches('**/*.{test,spec}.*', '.github/a.spec.ts'));
  assert.ok(!matches('**/*.{test,spec}.*', 'src/test.ts'));
  assert.ok(matches('*.md', 'README.md'));
  assert.ok(!matches('*.md', 'docs/README.md'));
  assert.ok(matches('app/[id]/?.ts', 'app/[id]/a.ts'));
  assert.ok(!matches('app/[id]/?.ts', 'app/i/a.ts'));
  assert.ok(!matches('a.ts', 'a_ts'));
  assert.throws(() => globToRegExp('**/*.{test,spec'), /Unclosed/);
});

test('defaultExclude leaves out tests and lockfiles, not source', () => {
  const patterns = defaultExclude.map(globToRegExp);
  const excluded = (path: string) => patterns.some((p) => p.test(path));
  for (const path of [
    'src/cart.test.ts',
    'test/cart.mjs',
    'src/__snapshots__/cart.snap',
    'pnpm-lock.yaml',
    'apps/web/yarn.lock',
  ]) {
    assert.ok(excluded(path), path);
  }
  for (const path of ['src/cart.ts', 'src/latest/a.ts', 'src/lock.ts']) {
    assert.ok(!excluded(path), path);
  }
});

test('parseDiff reads statuses, renames, binary files and odd names', () => {
  const raw = (letter: string) => `:100644 100644 aaa bbb ${letter}\0`;
  assert.deepEqual(
    parseDiff(
      `${raw('M')}a b\t"c".ts\0${raw('R090')}old.ts\0new.ts\0` +
        `${raw('A')}logo.png\0${raw('D')}:gone.ts\0` +
        '3\t1\ta b\t"c".ts\0' +
        '2\t0\t\0old.ts\0new.ts\0' +
        '-\t-\tlogo.png\0' +
        '0\t4\t:gone.ts\0',
    ),
    [
      {
        path: 'a b\t"c".ts',
        status: 'modified',
        added: 3,
        deleted: 1,
        binary: false,
      },
      {
        path: 'new.ts',
        previousPath: 'old.ts',
        status: 'renamed',
        added: 2,
        deleted: 0,
        binary: false,
      },
      {
        path: 'logo.png',
        status: 'added',
        added: 0,
        deleted: 0,
        binary: true,
      },
      {
        path: ':gone.ts',
        status: 'deleted',
        added: 0,
        deleted: 4,
        binary: false,
      },
    ],
  );
  assert.deepEqual(parseDiff(''), []);
});

test('countFiles splits any list of files and keeps their fields', () => {
  const files = [
    { path: 'a.ts', added: 3, deleted: 1, status: 'modified' },
    { path: 'a.test.ts', added: 5, deleted: 0, status: 'added' },
  ];
  assert.deepEqual(countFiles(files, ['*.md', '*.test.*', 'a.*']), {
    totals: {
      counted: { files: 0, added: 0, deleted: 0 },
      excluded: { files: 2, added: 8, deleted: 1 },
      all: { files: 2, added: 8, deleted: 1 },
    },
    counted: [],
    excluded: [
      { ...files[0], excludedBy: 'a.*' },
      { ...files[1], excludedBy: '*.test.*' },
    ],
    excludeGlobs: ['*.md', '*.test.*', 'a.*'],
  });
  const byDefault = countFiles(files);
  assert.deepEqual(byDefault.counted, [files[0]]);
  assert.deepEqual(byDefault.excluded, [
    { ...files[1], excludedBy: '**/*.{test,spec}.*' },
  ]);
  assert.deepEqual(byDefault.excludeGlobs, defaultExclude);
  assert.deepEqual(countFiles(files, []).counted, files);
});

const countRepo = async (folder: string) =>
  countFiles((await readChanges(folder, compare.uncommitted)).files);

test('uncommitted reads staged, unstaged and new files, minus excluded', async (t) => {
  const { root, git, write } = makeRepo(t);
  write('.gitignore', 'dist/\n');
  write('src/a.ts', lines(10));
  write('src/b.ts', lines(5));
  write('src/a.test.ts', lines(4));
  git('add', '.');
  git('commit', '-qm', 'first');

  write('src/a.ts', lines(12)); // Staged: +2.
  git('add', '.');
  write('src/b.ts', lines(4)); // Unstaged: −1.
  write('src/a.test.ts', lines(9)); // Excluded: +5.
  write('src/new.ts', 'one\ntwo'); // New, without a last newline: +2.
  write('src/new.test.ts', lines(7)); // New and excluded: +7.
  write('logo.png', Buffer.from([1, 0, 2, 10]));
  write('dist/out.js', lines(100));
  symlinkSync('src/a.ts', join(root, 'link.ts')); // +1.

  // From a subfolder it still counts the whole repo.
  const changes = await readChanges(join(root, 'src'), compare.uncommitted);
  assert.equal(changes.root, root);
  const count = countFiles(changes.files);
  assert.deepEqual(count.totals.counted, { files: 5, added: 5, deleted: 1 });
  assert.deepEqual(count.totals.excluded, { files: 2, added: 12, deleted: 0 });
  assert.deepEqual(count.totals.all, { files: 7, added: 17, deleted: 1 });
});

test('uncommitted counts only the edits of a moved file', async (t) => {
  const { root, git, write } = makeRepo(t);
  write('old.ts', lines(50));
  git('add', '.');
  git('commit', '-qm', 'first');
  renameSync(join(root, 'old.ts'), join(root, 'new.ts'));
  write('new.ts', lines(51));
  const moved = { files: 1, added: 1, deleted: 0 };
  const status = () => String(git('status', '--porcelain'));

  const before = status();
  assert.deepEqual((await countRepo(root)).totals.all, moved);
  assert.equal(status(), before, 'the index stays as it was');
  git('add', '.');
  assert.deepEqual((await countRepo(root)).totals.all, moved);
});

test('uncommitted skips repos inside the repo', async (t) => {
  const { root, git, write } = makeRepo(t);
  git('init', '-q', 'nested');
  write('nested/a.ts', lines(9));
  write('[id].ts', lines(2));
  assert.deepEqual((await countRepo(root)).totals.all, {
    files: 1,
    added: 2,
    deleted: 0,
  });
});

test('uncommitted works before the first commit and with no changes', async (t) => {
  const { root, git, write } = makeRepo(t);
  assert.deepEqual((await countRepo(root)).counted, []);
  write('staged.ts', lines(3));
  git('add', '.');
  write('new.ts', lines(2));
  assert.deepEqual((await countRepo(root)).totals.counted, {
    files: 2,
    added: 5,
    deleted: 0,
  });
});

test('uncommitted fails outside a repo', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'diff-count-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  await assert.rejects(
    readChanges(folder, compare.uncommitted),
    /not a git repository/,
  );
});

// Each file as "path +added −deleted", to compare results at a glance.
async function changed(folder: string, comparison: Comparison) {
  const { files } = await readChanges(folder, comparison);
  return files.map((f) => `${f.path} +${f.added} −${f.deleted}`).sort();
}

// main:    first ── second
//            └── feat (checked out), with staged, unstaged and new files
function makeBranches(t: TestContext) {
  const repo = makeRepo(t);
  const { git, write } = repo;
  const commit = (message: string) => {
    git('add', '.');
    git('commit', '-qm', message);
  };
  git('checkout', '-q', '-b', 'main');
  write('a.ts', lines(10));
  commit('first');
  git('checkout', '-q', '-b', 'feat');
  write('feat.ts', lines(5));
  commit('feat 1');
  write('feat.ts', lines(2));
  write('more.ts', lines(4));
  commit('feat 2');
  git('checkout', '-q', 'main');
  write('others.ts', lines(100));
  commit('second');
  git('checkout', '-q', 'feat');
  write('staged.ts', lines(3));
  git('add', '.');
  write('a.ts', lines(11));
  write('new.ts', lines(7));
  return repo;
}

test('readChanges compares any two points', async (t) => {
  const { root } = makeBranches(t);
  const cases: [string, Comparison, string[]][] = [
    [
      'uncommitted',
      compare.uncommitted,
      ['a.ts +1 −0', 'new.ts +7 −0', 'staged.ts +3 −0'],
    ],
    ['staged', compare.staged, ['staged.ts +3 −0']],
    ['unstaged', compare.unstaged, ['a.ts +1 −0', 'new.ts +7 −0']],
    ['a commit', compare.commit('feat'), ['feat.ts +0 −3', 'more.ts +4 −0']],
    ['the first commit', compare.commit('feat~2'), ['a.ts +10 −0']],
    [
      'a range is the net difference',
      compare.range('feat~2', 'feat'),
      ['feat.ts +2 −0', 'more.ts +4 −0'],
    ],
    [
      'a range with its first commit',
      { from: { parentOf: 'feat~1' }, to: { commit: 'feat' } },
      ['feat.ts +2 −0', 'more.ts +4 −0'],
    ],
    [
      'a branch, without what main gained since',
      compare.branch('main', { commit: 'feat' }),
      ['feat.ts +2 −0', 'more.ts +4 −0'],
    ],
    [
      'a branch and what is staged',
      compare.branch('main', 'staged'),
      ['feat.ts +2 −0', 'more.ts +4 −0', 'staged.ts +3 −0'],
    ],
    [
      'a branch and its uncommitted changes',
      compare.branch('main'),
      [
        'a.ts +1 −0',
        'feat.ts +2 −0',
        'more.ts +4 −0',
        'new.ts +7 −0',
        'staged.ts +3 −0',
      ],
    ],
    [
      'the tips of two branches',
      compare.range('main', 'feat'),
      ['feat.ts +2 −0', 'more.ts +4 −0', 'others.ts +0 −100'],
    ],
  ];
  await Promise.all(
    cases.map(async ([name, comparison, expected]) =>
      assert.deepEqual(await changed(root, comparison), expected, name),
    ),
  );
});

test('readChanges gives the commits it compared', async (t) => {
  const { root, git } = makeBranches(t);
  const id = (name: string) => String(git('rev-parse', name)).trim();
  const ids = async (comparison: Comparison) => {
    const { from, to } = await readChanges(root, comparison);
    return { from, to };
  };
  assert.deepEqual(await ids(compare.branch('main', { commit: 'feat' })), {
    from: id('main~1'),
    to: id('feat'),
  });
  assert.deepEqual(await ids(compare.uncommitted), {
    from: id('HEAD'),
    to: undefined,
  });
  assert.deepEqual(await ids(compare.unstaged), {
    from: undefined,
    to: undefined,
  });
});

test('readChanges gives the status and old path of each file', async (t) => {
  const { root, git, write } = makeRepo(t);
  write('old.ts', lines(20));
  write('edited.ts', lines(5));
  write('gone.ts', lines(3, 'other'));
  git('add', '.');
  git('commit', '-qm', 'first');
  renameSync(join(root, 'old.ts'), join(root, 'moved.ts'));
  rmSync(join(root, 'gone.ts'));
  write('edited.ts', lines(6));
  write('new.ts', 'something else\n');
  const { files } = await readChanges(root, compare.unstaged);
  assert.deepEqual(
    Object.fromEntries(files.map((f) => [f.path, [f.status, f.previousPath]])),
    {
      'edited.ts': ['modified', undefined],
      'gone.ts': ['deleted', undefined],
      'moved.ts': ['renamed', 'old.ts'],
      'new.ts': ['added', undefined],
    },
  );
});

test('readChanges counts a file with conflicts once', async (t) => {
  const { root, git, write } = makeRepo(t);
  git('checkout', '-q', '-b', 'main');
  write('a.ts', 'base\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  git('checkout', '-q', '-b', 'feat');
  write('a.ts', 'feat\n');
  git('commit', '-qam', 'feat');
  git('checkout', '-q', 'main');
  write('a.ts', 'main\n');
  git('commit', '-qam', 'main');
  assert.throws(() => git('merge', 'feat'));
  // The three conflict markers, "=======" included, and the other side's line.
  assert.deepEqual(await changed(root, compare.uncommitted), ['a.ts +4 −0']);
  assert.equal((await changed(root, compare.unstaged)).length, 1);
});

test('readChanges says what is missing', async (t) => {
  const { root, git, write } = makeBranches(t);
  await assert.rejects(
    readChanges(root, compare.branch('origin/main')),
    /no commit "origin\/main"/,
  );
  await assert.rejects(
    readChanges(root, compare.commit('--all')),
    /no commit "--all"/,
  );
  git('stash', '-qu');
  git('checkout', '-q', '--orphan', 'apart');
  write('apart.ts', lines(1));
  git('add', '.');
  git('commit', '-qm', 'apart');
  await assert.rejects(
    readChanges(root, compare.branch('main')),
    /Nothing in common with "main"/,
  );
});

test("a shallow clone's oldest commit doesn't count as all new", async (t) => {
  const { root } = makeBranches(t);
  const { root: other, git } = makeRepo(t);
  git('clone', '-q', '--depth=1', '--branch=feat', `file://${root}`, 'clone');
  await assert.rejects(
    readChanges(join(other, 'clone'), compare.commit('HEAD')),
    /Git has no commit/,
  );
});
