import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../mac-release/sparkle.zsh');
// It releases Mac apps from a Mac, and CI runs on Linux, without zsh.
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

test(
  'a Sparkle download that was tampered with is not extracted',
  options,
  (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'sparkle-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const bin = join(folder, 'fake/bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'generate_keys'), 'tampered');
    // curl "downloads" a valid archive that isn't Sparkle's.
    writeFileSync(
      join(bin, 'curl'),
      `#!/bin/zsh\ntar -cJf "$3" -C "${folder}/fake" ./bin/generate_keys\n`,
      { mode: 0o755 },
    );
    const result = spawnSync(
      '/bin/zsh',
      [
        '-fc',
        'source "$1"; sparkle_tool generate_keys "$2"',
        'zsh',
        script,
        folder,
      ],
      { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } },
    );
    assert.equal(existsSync(join(folder, 'sparkle.tar.xz')), true);
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(join(folder, 'bin/generate_keys')), false);
  },
);
