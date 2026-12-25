import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../mac');
const battery = (state: string) =>
  `echo "Now drawing from '${state.includes('discharging') ? 'Battery' : 'AC'} Power'"; echo " -InternalBattery-0 (id=1) 61%; ${state} present: true"`;
const physical = (name: string, state: string) => ({
  properties: {
    state: { name },
    hardware: { marketingName: 'iPhone 18 Pro', reality: 'physical' },
    connection: { state },
  },
});
const simulated = {
  properties: {
    state: { name: 'Sim' },
    hardware: { marketingName: 'iPhone 18 Pro', reality: 'simulated' },
    connection: { state: 'connected' },
  },
};

// Runs mac with fake system commands, so it never touches the real machine.
function mac(command: string, fakes: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'mac-test-'));
  const bin = join(home, 'bin');
  const state = join(home, '.local/state/mac');
  mkdirSync(bin);
  mkdirSync(state, { recursive: true });
  const all: Record<string, string> = {
    pmset: battery('discharging; 1:34 remaining'),
    ps: 'echo 80',
    sysctl: 'if [ "$2" = hw.ncpu ]; then echo 8; else echo 1; fi',
    memory_pressure: 'echo "System-wide memory free percentage: 39%"',
    osascript: 'echo false',
    df: 'echo "/dev/disk3s5 482797652 292543376 157074660 66% 1 1 0% /System/Volumes/Data"',
    sysadminctl: 'echo "screenLock delay is immediate" >&2',
    xcrun: 'exit 1',
    ...fakes,
  };
  for (const [name, body] of Object.entries(all))
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  writeFileSync(join(state, 'brightness-helper'), '#!/bin/sh\necho 0.25\n', {
    mode: 0o755,
  });
  return spawnSync('bash', [script, command], {
    encoding: 'utf8',
    env: { HOME: home, PATH: `${bin}:${process.env.PATH}` },
  });
}

const xcrun = (devices: object[], simulators: object) => `
if [ "$1" = devicectl ]; then
  while [ "$1" != --json-output ]; do shift; done
  cat >"$2" <<'JSON'
${JSON.stringify({ result: { devices } })}
JSON
else
  cat <<'JSON'
${JSON.stringify({ devices: simulators })}
JSON
fi`;

test('status shows the battery time and free disk space', () => {
  assert.equal(
    mac('status').stdout,
    '🔋 61% (1:34 left) · ☕ OFF · 🔆 25% · CPU 10% · RAM 61% · 💾 160 GB free\n',
  );
});

test('status shows the time to full, and none without an estimate', () => {
  const start = (state: string) =>
    mac('status', { pmset: battery(state) }).stdout.split(' · ')[0];
  assert.equal(start('charging; 0:45 remaining'), '⚡ 61% (0:45 to full)');
  assert.equal(start('charged; 0:00 remaining'), '⚡ 61%');
  assert.equal(start('discharging; (no estimate)'), '🔋 61%');
});

test('devices lists real devices once, then simulators with the ones on first', () => {
  const { stdout } = mac('devices', {
    xcrun: xcrun([simulated, physical('My iPhone', 'connected')], {
      'com.apple.CoreSimulator.SimRuntime.iOS-27-3': [
        { name: 'iPhone 18', state: 'Shutdown' },
        { name: 'iPhone 18 Pro', state: 'Booted' },
      ],
    }),
  });
  assert.equal(
    stdout,
    [
      '📱 My iPhone · iPhone 18 Pro · connected',
      '🖥️ iPhone 18 Pro · iOS 27.3 simulator · on',
      '🖥️ iPhone 18 · iOS 27.3 simulator · off',
      '',
    ].join('\n'),
  );
});

test('devices says when there are none or a list fails', () => {
  assert.equal(
    mac('devices', { xcrun: xcrun([simulated], {}) }).stdout,
    '📱 No devices\n🖥️ No simulators\n',
  );
  assert.equal(
    mac('devices', { xcrun: 'echo "no Xcode" >&2; exit 1' }).stdout,
    "📱 Couldn't list devices: no Xcode\n🖥️ Couldn't list simulators: no Xcode\n",
  );
});

test('lock turns the display off only when that locks the Mac', () => {
  const pmset = `if [ "$1" = displaysleepnow ]; then touch "$HOME/off"; else ${battery('discharging; 1:34 remaining')}; fi`;
  const locked = mac('lock', { pmset });
  assert.equal(locked.status, 0);
  assert.match(locked.stdout, /^🔒 locked\n🔋 61%/);

  const open = mac('lock', {
    pmset: 'echo "display turned off"',
    sysadminctl: 'echo "screenLock is off" >&2',
  });
  assert.equal(open.status, 1);
  assert.equal(open.stdout, '');
  assert.match(open.stderr, /not locked/);
});
