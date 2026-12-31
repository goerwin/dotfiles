#!/usr/bin/env node
// alfred-title: Install Apps
// alfred-subtitle: Pull and install changed apps · Tab → an app, ios or mac, --photos and/or --force
// alfred-args: e.g. mic-muter, financer ios · ios or mac · photos = Photos Backup instead of Financer on the iPhone · --force · help
// alfred-priority: 9

// Pulls the app repos in ~/Projects, then installs the apps whose code changed
// since their last install, up to INSTALL_APPS_JOBS (default 3) apps at once.
// Each app's repo has its own install command; the shared install code they
// use is in lib/ (install-mac.zsh, install-ios.zsh, signing.zsh).

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, styleText } from 'node:util';
import { duration, Runner, type Step } from './lib/run-steps.ts';

export type Platform = 'mac' | 'ios';

export type Install = {
  app: string;
  platform: Platform;
  // Picks the signing preflight: "local" for the local certificate, "apple"
  // for apps that need an Apple provisioning profile (see lib/signing.zsh).
  signing: 'local' | 'apple';
  name: string;
  command: string[];
  // For the two apps that share a place among the 3 apps a free Apple account
  // can have on a phone. The other one is removed from the iPhone first, with
  // its data, and this one takes its position on the Home Screen.
  swap?: { bundleId: string; replaces: PhoneApp };
};

type PhoneApp = { app: string; bundleId: string };

// Financer is the one that makes room: it keeps its data online and needs no
// permissions, so little has to be set up again when it comes back.
const FINANCER: PhoneApp = {
  app: 'financer',
  bundleId: 'co.goerwin.ios.financer',
};
const PHOTOS_BACKUP: PhoneApp = {
  app: 'ios-photos-backup',
  bundleId: 'com.goerwin.photosbackup',
};

export type Options = {
  force: boolean;
  help: boolean;
  photos: boolean;
  platform?: Platform;
  app?: string;
};

// Raised for bad input, which also prints the usage.
export class UsageError extends Error {}

// Every install, in install order. Photos Backup takes Financer's place on the
// iPhone with `photos`, and Financer takes it back without it.
export function appInstalls(projects: string, photos = false): Install[] {
  const make = (dir: string, target: string) => [
    'make',
    '-C',
    join(projects, dir),
    target,
  ];
  return [
    {
      app: 'financer',
      platform: 'mac',
      signing: 'apple',
      name: 'Financer (macOS)',
      command: make('financer/ios', 'install-mac'),
    },
    photos
      ? {
          app: 'ios-photos-backup',
          platform: 'ios',
          signing: 'apple',
          name: 'Photos Backup (iOS)',
          command: make('ios-photos-backup', 'install'),
          swap: { bundleId: PHOTOS_BACKUP.bundleId, replaces: FINANCER },
        }
      : {
          app: 'financer',
          platform: 'ios',
          signing: 'apple',
          name: 'Financer (iOS)',
          command: ['zsh', join(projects, 'financer/ios/install.zsh')],
          swap: { bundleId: FINANCER.bundleId, replaces: PHOTOS_BACKUP },
        },
    {
      app: 'daylier',
      platform: 'mac',
      signing: 'apple',
      name: 'Daylier (macOS)',
      command: make('daylier', 'install-mac'),
    },
    {
      app: 'daylier',
      platform: 'ios',
      signing: 'apple',
      name: 'Daylier (iOS)',
      command: make('daylier', 'install'),
    },
    {
      app: 'mic-muter',
      platform: 'mac',
      signing: 'local',
      name: 'Mic Muter',
      command: make('mic-muter', 'install'),
    },
    {
      app: 'key-remapper',
      platform: 'mac',
      signing: 'local',
      name: 'Key Remapper',
      command: make('key-remapper', 'install'),
    },
    {
      app: 'chatter',
      platform: 'mac',
      signing: 'local',
      name: 'Chatter',
      command: make('chatter', 'install'),
    },
    {
      app: 'flyder',
      platform: 'mac',
      signing: 'local',
      name: 'Flyder (macOS)',
      command: make('flyder', 'install'),
    },
    {
      app: 'flyder',
      platform: 'ios',
      signing: 'apple',
      name: 'Flyder (iOS)',
      command: make('flyder', 'ios-install'),
    },
    {
      app: 'ios-photos-backup',
      platform: 'mac',
      signing: 'local',
      name: 'Photos Backup (macOS)',
      command: make('ios-photos-backup', 'install-mac'),
    },
  ];
}

export function appNames(installs: Install[]): string[] {
  return [...new Set(installs.map((install) => install.app))];
}

// Alfred may pass everything as one string, so arguments are split into words.
// Dashes, underscores and spaces in the app name are optional: "mic muter".
export function parseArguments(args: string[]): Options {
  const words = args
    .flatMap((arg) => arg.toLowerCase().split(/\s+/))
    .filter(Boolean);
  let parsed: ReturnType<typeof parseWords>;
  try {
    parsed = parseWords(words);
  } catch (error) {
    throw new UsageError(
      error instanceof Error ? error.message : String(error),
    );
  }
  const { values, positionals } = parsed;
  const platforms = new Set<Platform>();
  if (values.ios) platforms.add('ios');
  if (values.mac || values.macos) platforms.add('mac');
  let photos = values.photos ?? false;
  const appWords = positionals.filter((word) => {
    if (word === 'photos') photos = true;
    else if (word === 'ios') platforms.add('ios');
    else if (word === 'mac' || word === 'macos') platforms.add('mac');
    else return true;
    return false;
  });
  if (platforms.size > 1) {
    throw new UsageError('Choose one platform: ios or mac.');
  }
  const app = appWords.join(' ') || undefined;
  return {
    force: values.force ?? false,
    help:
      (values.help ?? false) || (app !== undefined && /^(help|h)$/.test(app)),
    photos,
    platform: [...platforms][0],
    app,
  };
}

function parseWords(words: string[]) {
  return parseArgs({
    args: words,
    allowPositionals: true,
    options: {
      force: { type: 'boolean' },
      photos: { type: 'boolean' },
      ios: { type: 'boolean' },
      mac: { type: 'boolean' },
      macos: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
}

export function usage(installs: Install[]): string {
  return [
    'Usage: install-apps.ts [--force] [--photos] [app] [ios|mac]',
    `Apps: ${appNames(installs).join(', ')}`,
    'Omit the app to install all. ios or mac installs only that platform.',
    '--photos puts Photos Backup on the iPhone in place of Financer; without it, Financer comes back.',
    'Apps already installed from their current commit are skipped; --force reinstalls them.',
    'INSTALL_APPS_JOBS sets how many apps install at once (default 3).',
  ].join('\n');
}

const platformName = (platform?: Platform) =>
  platform === 'ios' ? 'iOS' : 'macOS';
const compact = (text: string) => text.toLowerCase().replace(/[-_\s]/g, '');

// The installs to run for the options: one app's or all, on one platform or
// both.
export function selectInstalls(
  installs: Install[],
  options: Options,
): Install[] {
  const onPlatform = (install: Install) =>
    !options.platform || install.platform === options.platform;
  if (!options.app) return installs.filter(onPlatform);
  const wanted = compact(options.app);
  const app = appNames(installs).find((name) => compact(name) === wanted);
  if (!app) throw new UsageError(`Unknown app: ${options.app}`);
  const selected = installs.filter(
    (install) => install.app === app && onPlatform(install),
  );
  if (!selected.length) {
    throw new Error(`${app} has no ${platformName(options.platform)} install.`);
  }
  return selected;
}

// The installs to list. The app that isn't on the iPhone in this run is left
// out, unless its Mac app has something to install or it was asked for by name:
// "up to date" next to it reads as if it were on the iPhone.
export function shownInstalls(
  installs: Install[],
  options: Pick<Options, 'app'>,
  isPending: (install: Install) => boolean,
): Install[] {
  const swappedOut = installs.find((install) => install.swap)?.swap?.replaces;
  if (options.app || !swappedOut) return installs;
  return installs.filter(
    (install) => install.app !== swappedOut.app || isPending(install),
  );
}

function git(repo: string, ...args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

// The files in this repo that the app installs use.
export const INSTALL_LIB_FILES = [
  'lib/install-ios.zsh',
  'lib/install-mac.zsh',
  'lib/signing.zsh',
];

// A hash of the committed install files, or '' when they have uncommitted
// changes, so that nothing counts as up to date.
export function libVersion(dotfiles: string, files = INSTALL_LIB_FILES) {
  const blobs = git(dotfiles, 'ls-tree', 'HEAD', '--', ...files);
  if (!blobs || git(dotfiles, 'status', '--porcelain', '--', ...files) !== '') {
    return '';
  }
  return createHash('sha1').update(blobs).digest('hex');
}

export type StateOptions = {
  stateDir: string;
  libTree: string;
  // Seconds since the epoch.
  now: number;
  // An iOS install is redone when its profile expires within this many days.
  renewDays: number;
};

const statePath = (
  stateDir: string,
  install: Pick<Install, 'app' | 'platform'>,
) => join(stateDir, `${install.app}-${install.platform}`);

// The commit, lib/ version and profile expiry recorded by the last install.
function readState(stateDir: string, install: Install) {
  let state = '';
  try {
    state = readFileSync(statePath(stateDir, install), 'utf8');
  } catch {}
  const [commit, lib, expiry = ''] = state.trim().split(/\s+/);
  return { commit, lib, expiry: /^\d+$/.test(expiry) ? Number(expiry) : 0 };
}

// The iOS apps are renewed together, so the days left that one of them shows
// hold for all: when one is close to expiring, or they expire on different days.
export function iosRenewalDue(
  installs: Install[],
  options: Pick<StateOptions, 'stateDir' | 'now' | 'renewDays'>,
): boolean {
  const ios = installs.filter((install) => install.platform === 'ios');
  const states = ios.map((install) => ({
    install,
    expiry: readState(options.stateDir, install).expiry,
  }));
  // Without an expiry, its install failed, and it still has the same profile as
  // the others. Unless it's taking another app's place: its profile may be old.
  if (states.some(({ install, expiry }) => !expiry && install.swap))
    return true;
  const expiries = states.map(({ expiry }) => expiry).filter(Boolean);
  const first = Math.min(...expiries);
  return (
    first - options.now < options.renewDays * 86_400 ||
    Math.max(...expiries) - first > 86_400
  );
}

// An install is up to date when its repo, clean, is on the commit it was last
// installed from, with the same committed install files from lib/. An iOS install also needs its
// profile to stay valid for longer than the renewal window, or the app stops
// opening on the phone.
export function isCurrent(
  install: Install,
  repo: string,
  options: StateOptions,
): boolean {
  if (!options.libTree) return false;
  const { commit, lib, expiry } = readState(options.stateDir, install);
  if (lib !== options.libTree || commit !== git(repo, 'rev-parse', 'HEAD')) {
    return false;
  }
  if (git(repo, 'status', '--porcelain') !== '') return false;
  if (install.platform !== 'ios') return true;
  return expiry - options.now >= options.renewDays * 86_400;
}

// Records a successful install for isCurrent, unless the repo had uncommitted
// changes. iOS installs write the expiry of the profile they put on the phone
// to resultFile (IOS_INSTALL_RESULT_FILE in lib/install-ios.zsh).
export function recordInstall(
  install: Install,
  repo: string,
  options: Pick<StateOptions, 'stateDir' | 'libTree'>,
  resultFile: string,
): void {
  if (!options.libTree || git(repo, 'status', '--porcelain') !== '') return;
  const commit = git(repo, 'rev-parse', 'HEAD');
  if (!commit) return;
  let expiry = '';
  if (install.platform === 'ios') {
    try {
      expiry = readFileSync(resultFile, 'utf8').trim();
    } catch {
      return;
    }
    if (!/^\d+$/.test(expiry)) return;
  }
  mkdirSync(options.stateDir, { recursive: true });
  writeFileSync(
    statePath(options.stateDir, install),
    `${[commit, options.libTree, expiry].join(' ').trim()}\n`,
  );
}

// Removes the app this one replaces from the iPhone, if it's there, and forgets
// its install, so the next run without this one puts it back.
export function removeReplaced(
  install: Install,
  stateDir: string,
  uninstall: (bundleId: string) => Promise<number>,
): Promise<number> {
  if (!install.swap) return Promise.resolve(0);
  const { app, bundleId } = install.swap.replaces;
  rmSync(statePath(stateDir, { app, platform: 'ios' }), { force: true });
  return uninstall(bundleId);
}

// The iPhone UDID for the iOS installs: from the environment or this repo's
// gitignored .env, which is a zsh file.
function iosDeviceUdid(dotfiles: string): string {
  if (process.env.IOS_DEVICE_UDID) return process.env.IOS_DEVICE_UDID;
  const envFile = join(dotfiles, '.env');
  if (!existsSync(envFile)) return '';
  // biome-ignore lint/suspicious/noTemplateCurlyInString: zsh code.
  const script = 'source "$1" && print -r -- "${IOS_DEVICE_UDID:-}"';
  return spawnSync('zsh', ['-c', script, 'zsh', envFile], {
    encoding: 'utf8',
  }).stdout.trim();
}

// A new folder for this run's logs in base, named by its start time, keeping
// only the latest `keep` runs' folders.
export function createLogDir(base: string, date = new Date(), keep = 10) {
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  mkdirSync(base, { recursive: true });
  let dir = join(base, `${day}_${time}`);
  try {
    mkdirSync(dir);
  } catch {
    dir = mkdtempSync(`${dir}-`);
  }
  const runs = readdirSync(base)
    .filter((name) => /^\d{4}-\d{2}-\d{2}_/.test(name))
    .sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - keep))) {
    rmSync(join(base, name), { recursive: true, force: true });
  }
  return dir;
}

function canWrite(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function lastLines(file: string, count: number): string {
  try {
    return readFileSync(file, 'utf8')
      .trimEnd()
      .split('\n')
      .slice(-count)
      .join('\n');
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  const startedAt = Date.now() / 1000;
  const took = () => duration(Date.now() / 1000 - startedAt);
  const dotfiles = join(import.meta.dirname, '..');
  const projects = join(homedir(), 'Projects');
  const stateDir = join(
    process.env.XDG_STATE_HOME || join(homedir(), '.local/state'),
    'install-apps',
  );

  let all = appInstalls(projects);
  let options: Options;
  let installs: Install[];
  try {
    options = parseArguments(process.argv.slice(2));
    all = appInstalls(projects, options.photos);
    if (options.help) {
      console.log(usage(all));
      return;
    }
    installs = selectInstalls(all, options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    if (error instanceof UsageError) console.error(usage(all));
    process.exitCode = 1;
    return;
  }

  const apps = appNames(installs);
  const logDir = createLogDir(join(homedir(), 'Library/Logs/install-apps'));
  const dim = (text: string) => styleText('dim', text);
  const runner = new Runner({ logDir, tty: process.stdout.isTTY });
  const onSignal = () => {
    runner.stop();
    runner.restoreTerminal();
    const at = runner.running.join(', ') || 'startup';
    process.stderr.write(`\n❌ Interrupted at ${at} (${took()}).\n`);
    process.exit(130);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  // Runs a section; on a failure, prints the end of each failed log and
  // returns false.
  const section = async (
    title: string,
    steps: Step[],
    { maxJobs, compact = false }: { maxJobs: number; compact?: boolean },
  ) => {
    const failures = await runner.section(title, steps, maxJobs, { compact });
    for (const failure of failures) {
      console.error(`\n❌ ${failure.name}: last 40 log lines`);
      console.error(lastLines(failure.log, 40));
      console.error(`Full log: ${failure.log.replace(homedir(), '~')}`);
    }
    if (!failures.length) return true;
    const names = failures.map((failure) => failure.name).join(', ');
    console.error(`\n❌ Failed at ${names} (${took()}).`);
    process.exitCode = 1;
    return false;
  };

  console.log('◆ Apps Installer');
  const listed = appNames(shownInstalls(installs, options, () => false));
  console.log(dim(`  ${listed.join(', ')}`));
  if (options.force) console.log(dim('  Reinstalling up-to-date apps'));

  // Pull first: whether an app is up to date depends on the pulled commit, and
  // the preflights only check what the apps left to install need.
  const pulls: Step[] = apps.map((app) => ({
    group: app,
    name: app,
    label: 'Updated',
    run: ({ spawn }) =>
      spawn(['git', '-C', join(projects, app), 'pull', '--ff-only']),
  }));
  const pulled = await section('⬇️  Updating repositories', pulls, {
    maxJobs: pulls.length,
    compact: true,
  });
  if (!pulled) return;

  const stateOptions: StateOptions = {
    stateDir,
    libTree: libVersion(dotfiles),
    now: Date.now() / 1000,
    // Installing every Tuesday and Friday renews each time, so skipping one
    // still leaves the apps working until about the next.
    renewDays: Number(process.env.IOS_PROFILE_RENEW_DAYS) || 5,
  };
  // Not when installing one app: the others aren't part of the run.
  const renewIos = !options.app && iosRenewalDue(installs, stateOptions);
  const pending = installs.filter(
    (install) =>
      options.force ||
      (renewIos && install.platform === 'ios') ||
      !isCurrent(install, join(projects, install.app), stateOptions),
  );

  const env: NodeJS.ProcessEnv = { ...process.env };
  // More than the 7 days a new profile lasts, so every one is renewed.
  if (renewIos) env.IOS_PROFILE_RENEW_DAYS = '8';
  const zshStep = (file: string, fn: string) => ({
    // Like the old zsh installer, which ran them with these options.
    run: ({ spawn }: Parameters<NonNullable<Step['run']>>[0]) =>
      spawn(
        [
          'zsh',
          '-euo',
          'pipefail',
          '-c',
          'source "$1" && "$2"',
          'zsh',
          file,
          fn,
        ],
        { cwd: dotfiles, env },
      ),
  });
  const preflights: Step[] = [];
  if (pending.some((install) => install.platform === 'ios')) {
    env.IOS_DEVICE_UDID = iosDeviceUdid(dotfiles);
    if (!env.IOS_DEVICE_UDID) {
      console.error('IOS_DEVICE_UDID is not set.');
      console.error(
        `Add it to ${join(dotfiles, '.env')} as IOS_DEVICE_UDID="<device-udid>" (or export it).`,
      );
      process.exitCode = 1;
      return;
    }
    preflights.push({
      group: 'device',
      name: 'iPhone reachable',
      label: 'Checked',
      ...zshStep('lib/install-ios.zsh', 'ios_check_device'),
    });
  }
  if (pending.some((install) => install.signing === 'apple')) {
    preflights.push({
      group: 'signing',
      name: 'Signing credentials',
      label: 'Checked',
      ...zshStep('lib/signing.zsh', 'check_signing'),
    });
  }
  if (pending.some((install) => install.signing === 'local')) {
    preflights.push({
      group: 'local',
      name: 'Local signing certificate',
      label: 'Ready',
      ...zshStep('lib/signing.zsh', 'local_signing_prepare'),
    });
  }
  if (preflights.length) {
    if (!(await section('🔍 Preflight checks', preflights, { maxJobs: 1 }))) {
      return;
    }
  }

  // Installs run in the background, where a sudo prompt would break the
  // display, so ask for the password now if the Mac installs will need it.
  if (
    pending.some((install) => install.platform === 'mac') &&
    !canWrite('/Applications')
  ) {
    console.log();
    if (spawnSync('sudo', ['-v'], { stdio: 'inherit' }).status !== 0) {
      process.exitCode = 1;
      return;
    }
  }

  // Runs with the lock of the installs in lib/install-ios.zsh: reading the
  // layout takes over the Mac's connection with the iPhone for a moment.
  const iconPosition = (action: 'save' | 'restore', bundleId: string) => [
    'lockf',
    '-k',
    join(process.env.TMPDIR || '/tmp', 'install-ios-device.lock'),
    join(dotfiles, 'bin/lib/ios-icon-position.py'),
    action,
    env.IOS_DEVICE_UDID ?? '',
    bundleId,
    join(stateDir, 'ios-swap-position.plist'),
  ];
  const misplaced: string[] = [];
  const shown = shownInstalls(installs, options, (install) =>
    pending.includes(install),
  );
  const steps: Step[] = shown.map((install) => {
    if (!pending.includes(install)) {
      return { group: install.app, name: install.name, label: 'Up to date' };
    }
    const repo = join(projects, install.app);
    const resultFile = join(
      logDir,
      `${install.app}-${install.platform}.result`,
    );
    return {
      group: install.app,
      name: install.name,
      label: 'Installed',
      run: async ({ spawn }) => {
        rmSync(statePath(stateDir, install), { force: true });
        // The position is a nicety: the install goes on without it.
        if (install.swap) {
          mkdirSync(stateDir, { recursive: true });
          await spawn(iconPosition('save', install.swap.replaces.bundleId));
        }
        const removed = await removeReplaced(install, stateDir, (bundleId) =>
          spawn([
            'zsh',
            join(dotfiles, 'bin/lib/uninstall-ios.zsh'),
            env.IOS_DEVICE_UDID ?? '',
            bundleId,
          ]),
        );
        if (removed !== 0) return removed;
        const code = await spawn(install.command, {
          env: { ...env, IOS_INSTALL_RESULT_FILE: resultFile },
        });
        if (code !== 0) return code;
        recordInstall(install, repo, stateOptions, resultFile);
        if (
          install.swap &&
          (await spawn(iconPosition('restore', install.swap.bundleId))) !== 0
        ) {
          misplaced.push(install.name);
        }
        return 0;
      },
    };
  });
  const jobs = Number(process.env.INSTALL_APPS_JOBS) || 3;
  const installed = await section('📦 Installing apps', steps, {
    maxJobs: jobs,
  });
  for (const name of misplaced) {
    console.log(
      `\n⚠️  ${name} is installed, but couldn't go back to its place on the Home Screen. See its log.`,
    );
  }
  if (!installed) return;

  console.log(`\n🎉 Done in ${took()}`);
  console.log(dim(`   Logs: ${logDir.replace(homedir(), '~')}`));
}

if (import.meta.main) await main();
