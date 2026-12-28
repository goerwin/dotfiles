import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../sync-files.zsh');
// The installer only runs on a Mac, and CI runs on Linux, without zsh.
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function setup(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home');
  const baselines = join(dir, 'baselines');
  mkdirSync(home);
  // rsync skips a file with the same size and time, so give new versions of a
  // file a different length.
  const install = (files: Record<string, string>) => {
    const stage = join(dir, 'stage');
    rmSync(stage, { recursive: true, force: true });
    for (const [file, text] of Object.entries(files)) {
      write(join(stage, file), text);
    }
    return execFileSync(
      'zsh',
      [
        '-c',
        'set -euo pipefail; source "$1"; shift; sync_files "$@"',
        'zsh',
        script,
        stage,
        home,
        join(dir, 'manifest.txt'),
        baselines,
      ],
      { encoding: 'utf8' },
    );
  };
  return { home, baselines, install };
}

test(
  'removes files the repo no longer has and leaves the rest',
  options,
  (t) => {
    const { home, install } = setup(t);
    write(join(home, 'mine/notes.txt'), 'mine');
    install({
      '.zshrc': 'first',
      'old/tool.conf': 'old',
      'mine/repo.txt': 'repo',
    });
    install({ '.zshrc': 'second' });
    assert.equal(readFileSync(join(home, '.zshrc'), 'utf8'), 'second');
    assert.equal(existsSync(join(home, 'old')), false);
    assert.deepEqual(readdirSync(join(home, 'mine')), ['notes.txt']);
  },
);

test('keeps a file whose name only changed case', options, (t) => {
  const { home, install } = setup(t);
  install({ '.zshrc': 'x', 'Tool/Main.conf': 'old' });
  install({ '.zshrc': 'x', 'tool/main.conf': 'newer' });
  assert.equal(readFileSync(join(home, 'tool/main.conf'), 'utf8'), 'newer');
  assert.deepEqual(readdirSync(home).sort(), ['.zshrc', 'tool']);
  assert.deepEqual(readdirSync(join(home, 'tool')), ['main.conf']);
});

test('keeps a merged config the repo no longer has', options, (t) => {
  const { home, baselines, install } = setup(t);
  const config = join(home, '.codex/config.toml');
  write(join(baselines, '.codex/config.toml'), 'theme = "dark"');
  install({ '.zshrc': 'x', '.codex/config.toml': 'theme = "dark"' });
  write(config, 'theme = "dark"\nlogin = "app"');
  const output = install({ '.zshrc': 'x' });
  assert.equal(readFileSync(config, 'utf8'), 'theme = "dark"\nlogin = "app"');
  assert.match(output, /Kept .*\.codex\/config\.toml/);
});

test('leaves the permissions of existing folders alone', options, (t) => {
  const { home, install } = setup(t);
  const mode = (path: string) => statSync(join(home, path)).mode & 0o777;
  mkdirSync(join(home, '.codex'));
  chmodSync(join(home, '.codex'), 0o700);
  chmodSync(home, 0o750);
  install({ '.zshrc': 'x', '.codex/config.toml': 'x', '.new/app/a.txt': 'a' });
  assert.equal(mode('.'), 0o750);
  assert.equal(mode('.codex'), 0o700);
  assert.equal(readFileSync(join(home, '.new/app/a.txt'), 'utf8'), 'a');
});
