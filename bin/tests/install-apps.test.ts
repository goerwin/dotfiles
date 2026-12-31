import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  appInstalls,
  createLogDir,
  type Install,
  iosRenewalDue,
  isCurrent,
  libVersion,
  parseArguments,
  recordInstall,
  removeReplaced,
  type StateOptions,
  selectInstalls,
  shownInstalls,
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
  assert.deepEqual(parseArguments(['--force', 'mic muter', 'ios']), {
    force: true,
    help: false,
    photos: false,
    platform: 'ios',
    app: 'mic muter',
  });
});

test('parses everything passed as one string, in any case', () => {
  assert.deepEqual(parseArguments(['Financer --FORCE macOS']), {
    force: true,
    help: false,
    photos: false,
    platform: 'mac',
    app: 'financer',
  });
});

test('ignores the empty arguments the Makefile passes', () => {
  assert.deepEqual(parseArguments(['', '']), {
    force: false,
    help: false,
    photos: false,
    platform: undefined,
    app: undefined,
  });
});

test('asks for help with help, h or --help', () => {
  for (const args of [['help'], ['h'], ['--help'], ['-h']]) {
    assert.equal(parseArguments(args).help, true, args.join(' '));
  }
});

test('takes photos as a flag or a word', () => {
  assert.equal(parseArguments(['--photos', 'ios']).photos, true);
  assert.equal(parseArguments(['photos']).photos, true);
  assert.equal(parseArguments(['photos']).app, undefined);
});

test('rejects two platforms and unknown flags', () => {
  assert.throws(() => parseArguments(['ios', '--mac']), {
    message: 'Choose one platform: ios or mac.',
  });
  assert.throws(() => parseArguments(['--bogus']), UsageError);
});

test('selects every install, or one platform', () => {
  const all = { force: false, help: false, photos: false };
  assert.equal(selectInstalls(installs, all).length, installs.length);
  assert.deepEqual(
    names(selectInstalls(installs, { ...all, platform: 'ios' })),
    ['Financer (iOS)', 'Daylier (iOS)', 'Flyder (iOS)'],
  );
});

test('photos puts Photos Backup in the place of Financer on the iPhone', () => {
  const options = { force: false, help: false, photos: true };
  const swapped = appInstalls('/projects', true);
  assert.deepEqual(
    names(selectInstalls(swapped, { ...options, platform: 'ios' })),
    ['Photos Backup (iOS)', 'Daylier (iOS)', 'Flyder (iOS)'],
  );
  assert.ok(
    names(swapped).includes('Financer (macOS)'),
    'Financer stays on the Mac',
  );
});

test('leaves out the app that is off the iPhone, unless it has an install', () => {
  const none = () => false;
  const apps = (photos: boolean, options = {}, isPending = none) =>
    names(shownInstalls(appInstalls('/projects', photos), options, isPending))
      .filter((name) => /Financer|Photos/.test(name))
      .sort();
  assert.deepEqual(apps(true), [
    'Photos Backup (iOS)',
    'Photos Backup (macOS)',
  ]);
  assert.deepEqual(apps(false), ['Financer (iOS)', 'Financer (macOS)']);
  assert.equal(apps(true, {}, () => true).length, 3, 'a Mac update shows');
  assert.equal(apps(true, { app: 'financer' }).length, 3, 'asked for by name');
  const mac = selectInstalls(installs, parseArguments(['mac']));
  assert.deepEqual(shownInstalls(mac, {}, none), mac, 'no iPhone in this run');
});

test('selects one app by name, with optional dashes and spaces', () => {
  const options = { force: false, help: false, photos: false };
  assert.deepEqual(
    names(selectInstalls(installs, { ...options, app: 'mic muter' })),
    ['Mic Muter'],
  );
  assert.deepEqual(
    names(
      selectInstalls(installs, { ...options, app: 'flyder', platform: 'mac' }),
    ),
    ['Flyder (macOS)'],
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
const ios = find('Financer (iOS)');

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

test('the iOS apps are renewed together, when one is due or dates differ', () => {
  const { repo, options, resultFile } = setup();
  const [financer, daylier, flyder] = installs.filter(
    ({ platform }) => platform === 'ios',
  );
  assert.ok(financer && daylier && flyder);
  const record = (install: Install, daysLeft: number) => {
    writeFileSync(resultFile, `${options.now + daysLeft * 86_400}\n`);
    recordInstall(install, repo, options, resultFile);
  };
  const isDue = () => iosRenewalDue(installs, options);

  record(financer, 5);
  record(daylier, 5.01);
  assert.equal(isDue(), false, 'one that failed to install keeps its profile');
  record(flyder, 5);
  assert.equal(isDue(), false, 'same day');
  record(flyder, 6.5);
  assert.equal(isDue(), true, 'another day');
  for (const install of [financer, daylier, flyder]) record(install, 2.9);
  assert.equal(isDue(), true, 'close to expiring');
  for (const install of [daylier, flyder]) record(install, 5);
  writeFileSync(join(options.stateDir, 'financer-ios'), '');
  assert.equal(isDue(), true, 'Financer is coming back to the iPhone');
});

test('an iOS install without a profile expiry is not recorded', () => {
  const { repo, options } = setup();
  recordInstall(ios, repo, options, join(repo, 'missing'));
  assert.equal(isCurrent(ios, repo, options), false);
});

test('replacing an app removes it, and puts it back in the next run', async () => {
  const { repo, options, resultFile } = setup();
  const photos = appInstalls('/projects', true).find((install) =>
    install.name.startsWith('Photos Backup (iOS)'),
  );
  assert.ok(photos);
  recordInstall(ios, repo, options, resultFile);
  const removed: string[] = [];
  const uninstall = async (bundleId: string) => {
    removed.push(bundleId);
    return 0;
  };
  assert.equal(await removeReplaced(photos, options.stateDir, uninstall), 0);
  assert.equal(isCurrent(ios, repo, options), false, 'Financer installs again');

  recordInstall(photos, repo, options, resultFile);
  await removeReplaced(ios, options.stateDir, uninstall);
  assert.equal(isCurrent(photos, repo, options), false);
  assert.deepEqual(removed, [
    'co.goerwin.ios.financer',
    'com.goerwin.photosbackup',
  ]);

  await removeReplaced(mac, options.stateDir, uninstall);
  assert.equal(removed.length, 2, 'other apps replace nothing');
});

const needsMac = process.platform !== 'darwin' && 'needs macOS';

test('uninstall-ios.zsh removes an app only when it is on the iPhone', {
  skip: needsMac,
}, () => {
  const bin = mkdtempSync(join(tmpdir(), 'install-apps-bin-'));
  const calls = join(bin, 'calls');
  // Fails the first uninstall, like a lost connection.
  const xcrun = `#!/bin/zsh
print -r -- "$*" >> ${calls}
if [[ "$*" == *"info apps"* ]]; then
  print "Apps installed:"
  [[ "$*" == *here* ]] && print "App   com.example.here   1.0   1"
  exit 0
fi
(( $(grep -c uninstall ${calls}) > 1 ))
`;
  writeFileSync(join(bin, 'xcrun'), xcrun, { mode: 0o755 });
  const uninstalls = (bundleId: string) => {
    writeFileSync(calls, '');
    execFileSync(
      'zsh',
      [join(import.meta.dirname, '../lib/uninstall-ios.zsh'), 'udid', bundleId],
      {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          UNINSTALL_RETRY_DELAY: '0',
        },
        stdio: 'ignore',
      },
    );
    return readFileSync(calls, 'utf8').match(/uninstall app/g)?.length ?? 0;
  };
  assert.equal(uninstalls('com.example.gone'), 0);
  assert.equal(uninstalls('com.example.here'), 2);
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
