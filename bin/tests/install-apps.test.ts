import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  appInstalls,
  createLogDir,
  type Install,
  isCurrent,
  libVersion,
  parseArguments,
  recordInstall,
  type StateOptions,
  selectInstalls,
  UsageError,
} from '../install-apps.ts';

const installs = appInstalls('/projects');
const names = (selected: Install[]) => selected.map((install) => install.name);
const find = (name: string) => {
  const install = installs.find((candidate) => candidate.name === name);
  assert.ok(install);
  return install;
};

test('parses flags, the platform and a multi-word app', () => {
  assert.deepEqual(parseArguments(['--no-update', 'mic muter', 'ios']), {
    update: false,
    force: false,
    help: false,
    platform: 'ios',
    app: 'mic muter',
  });
});

test('parses everything passed as one string, in any case', () => {
  assert.deepEqual(parseArguments(['Financer --FORCE macOS']), {
    update: true,
    force: true,
    help: false,
    platform: 'mac',
    app: 'financer',
  });
});

test('ignores the empty arguments the Makefile passes', () => {
  assert.deepEqual(parseArguments(['', '']), {
    update: true,
    force: false,
    help: false,
    platform: undefined,
    app: undefined,
  });
});

test('asks for help with help, h or --help', () => {
  for (const args of [['help'], ['h'], ['--help'], ['-h']]) {
    assert.equal(parseArguments(args).help, true, args.join(' '));
  }
});

test('rejects two platforms and unknown flags', () => {
  assert.throws(() => parseArguments(['ios', '--mac']), {
    message: 'Choose one platform: ios or mac.',
  });
  assert.throws(() => parseArguments(['--bogus']), UsageError);
});

test('selects every install, or one platform', () => {
  const all = { update: true, force: false, help: false };
  assert.equal(selectInstalls(installs, all).length, installs.length);
  assert.deepEqual(
    names(selectInstalls(installs, { ...all, platform: 'ios' })),
    ['Financer (iOS)', 'Daylier (iOS)', 'Flyder (iOS)'],
  );
});

test('selects one app by name, with optional dashes and spaces', () => {
  const options = { update: true, force: false, help: false };
  assert.deepEqual(
    names(selectInstalls(installs, { ...options, app: 'mic muter' })),
    ['Mic Muter'],
  );
  assert.deepEqual(
    names(
      selectInstalls(installs, { ...options, app: 'flyder', platform: 'mac' }),
    ),
    ['Flyder'],
  );
  assert.throws(
    () => selectInstalls(installs, { ...options, app: 'nope' }),
    UsageError,
  );
  assert.throws(
    () =>
      selectInstalls(installs, { ...options, app: 'chatter', platform: 'ios' }),
    { message: 'chatter has no iOS install.' },
  );
});

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim();
}

// A repo with one commit, and state options for it, with the expiry of the
// profile an iOS install would report.
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'install-apps-'));
  const repo = join(root, 'app');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'main.swift'), 'print("hi")\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'first');
  const now = 1_000_000;
  const options: StateOptions = {
    stateDir: join(root, 'state'),
    libTree: 'lib-tree',
    now,
    renewDays: 3,
  };
  const resultFile = join(root, 'result');
  writeFileSync(resultFile, `${now + 5 * 86_400}\n`);
  return { repo, options, resultFile };
}

const mac = find('Mic Muter');
const ios = find('Flyder (iOS)');

test('an install is current once recorded, until its repo changes', () => {
  const { repo, options, resultFile } = setup();
  assert.equal(isCurrent(mac, repo, options), false);
  recordInstall(mac, repo, options, resultFile);
  assert.equal(isCurrent(mac, repo, options), true);

  writeFileSync(join(repo, 'main.swift'), 'print("changed")\n');
  assert.equal(isCurrent(mac, repo, options), false, 'uncommitted change');
  git(repo, 'commit', '-qam', 'second');
  assert.equal(isCurrent(mac, repo, options), false, 'new commit');
});

test('an install is not current after lib/ changes', () => {
  const { repo, options, resultFile } = setup();
  recordInstall(mac, repo, options, resultFile);
  assert.equal(isCurrent(mac, repo, { ...options, libTree: 'other' }), false);
  assert.equal(isCurrent(mac, repo, { ...options, libTree: '' }), false);
});

test('nothing is recorded from a dirty repo or with uncommitted lib/', () => {
  const { repo, options, resultFile } = setup();
  recordInstall(mac, repo, { ...options, libTree: '' }, resultFile);
  assert.equal(isCurrent(mac, repo, options), false);

  writeFileSync(join(repo, 'new.swift'), '');
  recordInstall(mac, repo, options, resultFile);
  git(repo, 'clean', '-qf');
  assert.equal(isCurrent(mac, repo, options), false);
});

test('an iOS install stays current while its profile is valid', () => {
  const { repo, options, resultFile } = setup();
  recordInstall(ios, repo, options, resultFile);
  assert.equal(isCurrent(ios, repo, options), true, '5 days left');
  const later = { ...options, now: options.now + 3 * 86_400 };
  assert.equal(isCurrent(ios, repo, later), false, '2 days left');
});

test('an iOS install without a profile expiry is not recorded', () => {
  const { repo, options } = setup();
  recordInstall(ios, repo, options, join(repo, 'missing'));
  assert.equal(isCurrent(ios, repo, options), false);
});

test('libVersion follows the committed install files only', () => {
  const { repo } = setup();
  const files = ['lib/a.zsh', 'lib/b.zsh'];
  mkdirSync(join(repo, 'lib'));
  for (const name of [...files, 'lib/other.ts']) {
    writeFileSync(join(repo, name), 'one\n');
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'lib');
  const version = libVersion(repo, files);
  assert.match(version, /^[0-9a-f]{40}$/);

  writeFileSync(join(repo, 'lib/other.ts'), 'two\n');
  git(repo, 'commit', '-qam', 'other');
  assert.equal(libVersion(repo, files), version, 'other lib/ files');

  writeFileSync(join(repo, 'lib/b.zsh'), 'two\n');
  assert.equal(libVersion(repo, files), '', 'uncommitted change');
  git(repo, 'commit', '-qam', 'b');
  assert.notEqual(libVersion(repo, files), version, 'committed change');
});

test('createLogDir names folders by time and keeps the latest runs', () => {
  const base = mkdtempSync(join(tmpdir(), 'install-apps-logs-'));
  mkdirSync(join(base, 'other'));
  const at = (minute: number) => new Date(2026, 11, 19, 4, minute, 5);
  for (let minute = 1; minute <= 4; minute++) createLogDir(base, at(minute), 3);
  const second = createLogDir(base, at(4), 3);
  assert.match(second, /2026-12-19_04-04-05-\w+$/, 'same second gets a suffix');
  assert.deepEqual(readdirSync(base).sort().slice(0, 3), [
    '2026-12-19_04-03-05',
    '2026-12-19_04-04-05',
    second.split('/').at(-1),
  ]);
  assert.ok(readdirSync(base).includes('other'), 'leaves other folders');
});
