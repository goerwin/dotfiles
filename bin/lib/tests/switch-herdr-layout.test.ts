import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../switch-herdr-layout.zsh');
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

// Runs the script with a stand-in for herdr-app, which fails when it's closed.
function switchLayout(
  t: { after: (fn: () => void) => void },
  { open = false, built = true, saved = '' } = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'herdr-layout-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const shared = join(home, 'shared.json');
  mkdirSync(join(home, 'layouts'));
  if (built) writeFileSync(join(home, 'layouts/main-custom.json'), '{}');
  if (saved) writeFileSync(shared, saved);
  writeFileSync(
    join(home, 'herdr-app'),
    `#!/bin/sh\necho "$*" >"${home}/calls"\nexit ${open ? 0 : 1}\n`,
    { mode: 0o755 },
  );
  const { status, stdout } = spawnSync('/bin/zsh', ['-f', script, home], {
    encoding: 'utf8',
    env: { PATH: `${home}:/usr/bin:/bin` },
  });
  assert.equal(status, 0);
  const read = (file: string) =>
    existsSync(file) ? readFileSync(file, 'utf8') : '';
  return { calls: read(join(home, 'calls')), shared: read(shared), stdout };
}

test(
  'a closed Herdr starts on main-custom and keeps its other state',
  options,
  (t) => {
    const state = { 'frame.welcomed': 'finished', 'sidebar.width': 268 };
    const { shared, stdout } = switchLayout(t, {
      saved: JSON.stringify({ layout: 'main', ...state }),
    });
    assert.deepEqual(JSON.parse(shared), { layout: 'main-custom', ...state });
    assert.match(stdout, /✅/);
  },
);

test("a Herdr that hasn't opened yet starts on main-custom", options, (t) => {
  const { shared } = switchLayout(t);
  assert.deepEqual(JSON.parse(shared), { layout: 'main-custom' });
});

test(
  'an open Herdr switches by itself, and its state is left alone',
  options,
  (t) => {
    const { calls, shared } = switchLayout(t, { open: true, saved: 'state' });
    assert.equal(calls, 'do layout.switch --name main-custom\n');
    assert.equal(shared, 'state');
  },
);

test("a layout that wasn't built isn't chosen", options, (t) => {
  const { calls, shared, stdout } = switchLayout(t, { built: false });
  assert.deepEqual([calls, shared, stdout], ['', '', '']);
});
