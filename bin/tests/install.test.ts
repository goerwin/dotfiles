import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const repo = join(import.meta.dirname, '../..');
// The installer only runs on a Mac, and CI runs on Linux, without zsh.
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

function script(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
}

// Runs a copy of the installer in an empty home, with stand-ins that log their
// calls. The one for pnpm fails, which stops it before it changes the Mac.
function install(
  t: { after: (fn: () => void) => void },
  { hasNode = false, brewExit = 0 } = {},
) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'install-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  const log = join(dir, 'log');
  const node = join(home, '.local/share/fnm/aliases/default/bin/node');
  mkdirSync(home);
  for (const file of ['bin/install.zsh', 'bin/lib/sync-files.zsh', '.nvmrc']) {
    cpSync(join(repo, file), join(dir, 'repo', file));
  }
  if (hasNode) script(node, '');
  script(join(bin, 'git'), '');
  script(join(bin, 'brew'), `echo "brew $*" >>"${log}"; exit ${brewExit}`);
  script(
    join(bin, 'fnm'),
    `echo "fnm $*" >>"${log}"
mkdir -p "${dirname(node)}" && touch "${node}" && chmod +x "${node}"`,
  );
  script(join(bin, 'pnpm'), `command -v node >>"${log}"; exit 7`);

  const { status, stdout } = spawnSync(
    '/bin/zsh',
    ['-f', join(dir, 'repo/bin/install.zsh')],
    {
      encoding: 'utf8',
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, DOTFILES_PULLED: '1' },
    },
  );
  assert.equal(status, 7, 'it gets as far as pnpm, and no further');
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim() : '';
  return { calls: calls.split('\n'), node, stdout };
}

const nvmrc = readFileSync(join(repo, '.nvmrc'), 'utf8').trim();
const setupCalls = [
  'brew bundle install --file=home/.Brewfile --no-upgrade',
  'fnm install',
  `fnm default ${nvmrc}`,
];

test('a new Mac gets the Brewfile, and Node from fnm', options, (t) => {
  const { calls, node } = install(t);
  assert.deepEqual(calls, [...setupCalls, node]);
});

test('a package that fails does not stop the setup', options, (t) => {
  const { calls, node, stdout } = install(t, { brewExit: 1 });
  assert.deepEqual(calls, [...setupCalls, node]);
  assert.match(stdout, /Some packages failed/);
});

test('a Mac that has Node skips the setup', options, (t) => {
  const { calls, node } = install(t, { hasNode: true });
  assert.deepEqual(calls, [node]);
});

test(
  'Brewfile backups keep the selected App Store apps exactly once',
  options,
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'backup-brewfile-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const backup = join(dir, 'bin/backup-brewfile.zsh');
    cpSync(join(repo, 'bin/backup-brewfile.zsh'), backup);
    script(join(dir, 'bin/brew'), `echo 'brew "mas"' > home/.Brewfile`);
    mkdirSync(join(dir, 'home'));
    const file = join(dir, 'home/.Brewfile');
    const app = 'mas "Amphetamine", id: 937984704\n';
    writeFileSync(file, `brew "old"\n${app}`);
    for (let i = 0; i < 2; i++) {
      const result = spawnSync('/bin/zsh', ['-f', backup], {
        encoding: 'utf8',
        env: { HOME: dir, PATH: `${dir}/bin:/usr/bin:/bin` },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(file, 'utf8'), `brew "mas"\n${app}`);
    }
  },
);
