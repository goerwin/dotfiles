import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../clean-worktree-builds');
// Git's own variables are left out, so a test run from a Git hook stays in its temp repo.
const cleanEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
};

function git(cwd: string, ...args: string[]) {
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@localhost'];
  execFileSync('git', [...identity, ...args], {
    cwd,
    env: cleanEnv,
    stdio: 'pipe',
  });
}

function write(root: string, file: string, text = '') {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

// A project with a linked worktree, both with a build that holds a Git repo.
function setup(ignore = '.build/\n') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'clean-builds-')));
  const project = join(root, 'project');
  const worktree = join(root, 'work tree');
  write(project, '.gitignore', ignore);
  write(project, 'ios/App.swift');
  git(project, 'init', '-q');
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'first');
  git(project, 'worktree', 'add', '-q', '-b', 'feature', worktree);
  for (const checkout of [project, worktree]) addBuild(checkout, '.build');
  return { root, project, worktree };
}

function addBuild(checkout: string, folder: string) {
  const dependency = join(checkout, folder, 'checkouts/Sparkle');
  mkdirSync(dependency, { recursive: true });
  git(dependency, 'init', '-q');
}

function run(env: Record<string, string>) {
  const result = spawnSync('bash', [script], {
    encoding: 'utf8',
    cwd: tmpdir(),
    env: { ...cleanEnv, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const clean = (project: string, worktree: string) =>
  run({ T3CODE_PROJECT_ROOT: project, T3CODE_WORKTREE_PATH: worktree });

test('deletes every ignored .build of the worktree and nothing else', () => {
  const { project, worktree } = setup('.build/\n.env\ndist/\n');
  addBuild(worktree, 'ios/.build');
  addBuild(worktree, 'New Package/.build');
  write(worktree, 'New Package/Package.swift', 'untracked');
  write(worktree, 'ios/App.swift', 'edited');
  write(worktree, '.env', 'secret');
  write(worktree, 'dist/app', 'built');

  clean(project, worktree);

  for (const folder of ['.build', 'ios/.build', 'New Package/.build'])
    assert.ok(!existsSync(join(worktree, folder)), folder);
  for (const [file, text] of [
    ['New Package/Package.swift', 'untracked'],
    ['ios/App.swift', 'edited'],
    ['.env', 'secret'],
    ['dist/app', 'built'],
  ] as const)
    assert.equal(readFileSync(join(worktree, file), 'utf8'), text);
  assert.ok(existsSync(join(project, '.build')), "the project's build stays");
});

test('ignores Git variables that point at another repo', () => {
  const { project, worktree } = setup();
  run({
    T3CODE_WORKTREE_PATH: worktree,
    GIT_DIR: join(project, '.git'),
    GIT_WORK_TREE: project,
  });
  assert.ok(!existsSync(join(worktree, '.build')));
  assert.ok(existsSync(join(project, '.build')));
});

test('does nothing without a worktree', () => {
  const { project } = setup();
  assert.match(run({ T3CODE_PROJECT_ROOT: project }), /no worktree/);
  assert.match(clean(project, ''), /no worktree/);
  assert.ok(existsSync(join(project, '.build')));
});

test('does nothing in a main checkout, even with another project folder', () => {
  const { root, project } = setup();
  assert.match(clean(project, project), /project's folder/);
  assert.match(clean(root, project), /main checkout/);
  assert.ok(existsSync(join(project, '.build')));
});

test('does nothing when the project itself is a linked worktree', () => {
  const { worktree } = setup();
  assert.match(clean(worktree, worktree), /project's folder/);
  assert.ok(existsSync(join(worktree, '.build')));
});

test('does nothing in a folder that is not the top of a worktree', () => {
  const { root, project, worktree } = setup();
  addBuild(worktree, 'ios/.build');
  write(root, 'plain/.build/file');
  assert.match(clean(project, join(worktree, 'ios')), /folder inside/);
  assert.match(clean(project, join(root, 'plain')), /isn't a Git worktree/);
  assert.match(clean(project, join(root, 'gone')), /isn't a Git worktree/);
  assert.ok(existsSync(join(worktree, 'ios/.build')));
  assert.ok(existsSync(join(root, 'plain/.build/file')));
});

test('keeps a .build that Git does not ignore', () => {
  const { project, worktree } = setup('*.o\n');
  write(worktree, '.build/notes.txt', 'untracked work');
  // Everything in it is ignored, but the folder isn't.
  write(worktree, 'ios/.build/main.o');
  clean(project, worktree);
  assert.ok(existsSync(join(worktree, '.build/notes.txt')));
  assert.ok(existsSync(join(worktree, 'ios/.build/main.o')));
});

test('keeps a .build with tracked files, even just removed from the index', () => {
  const { project, worktree } = setup();
  write(worktree, '.build/config', 'tracked');
  git(worktree, 'add', '-f', '.build/config');
  clean(project, worktree);
  assert.ok(existsSync(join(worktree, '.build/config')), 'staged');

  git(worktree, 'commit', '-qm', 'track');
  git(worktree, 'rm', '-q', '--cached', '.build/config');
  clean(project, worktree);
  assert.ok(existsSync(join(worktree, '.build/config')), 'only in HEAD');
});

test('keeps a linked .build and what it points to', () => {
  const { root, project, worktree } = setup('.build\n');
  write(root, 'shared/file');
  mkdirSync(join(worktree, 'mac'));
  symlinkSync(join(root, 'shared'), join(worktree, 'mac/.build'));
  clean(project, worktree);
  assert.ok(existsSync(join(worktree, 'mac/.build/file')));
});

test('leaves other repos inside the worktree alone', () => {
  const { project, worktree } = setup('.build/\nplayground/\n');
  write(worktree, 'playground/.gitignore', '.build/\n');
  addBuild(worktree, 'playground/.build');
  git(join(worktree, 'playground'), 'init', '-q');
  write(worktree, 'mac/.build/notes.txt');
  git(join(worktree, 'mac/.build'), 'init', '-q');
  clean(project, worktree);
  assert.ok(existsSync(join(worktree, 'playground/.build')));
  assert.ok(existsSync(join(worktree, 'mac/.build/notes.txt')));
});
