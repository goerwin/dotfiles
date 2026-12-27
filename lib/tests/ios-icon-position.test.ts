import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

type Icon = string | { folder: string; apps: Icon[] };

// A stand-in for pymobiledevice3, with the Home Screen in a JSON file.
const TUNNEL = `
import json, os
class NativeRemotedTunnel:
    def __init__(self, serial): self.serial = serial
    async def __aenter__(self):
        state = json.load(open(os.environ["PHONE"]))
        if state["failures"] > 0:
            state["failures"] -= 1
            json.dump(state, open(os.environ["PHONE"], "w"))
            raise ConnectionError("lost")
    async def __aexit__(self, *error): pass
`;
const SPRINGBOARD = `
import json, os
def read(): return json.load(open(os.environ["PHONE"]))
class SpringBoardServicesService:
    def __init__(self, lockdown): pass
    async def __aenter__(self): return self
    async def __aexit__(self, *error): pass
    async def get_icon_state(self): return read()["layout"]
    async def set_icon_state(self, layout):
        state = read()
        state["writes"] += 1
        if not state["ignoresWrites"]:
            # Like iOS, which drops the pages left empty, but not the Dock.
            state["layout"] = layout[:1] + [page for page in layout[1:] if page]
        json.dump(state, open(os.environ["PHONE"], "w"))
`;

const app = (id: string) => ({ bundleIdentifier: id, displayIdentifier: id });
const toPhone = (icon: Icon): object =>
  typeof icon === 'string'
    ? app(icon)
    : {
        displayName: icon.folder,
        listType: 'folder',
        iconLists: [icon.apps.map(toPhone)],
      };
// biome-ignore lint/suspicious/noExplicitAny: the phone's untyped layout.
const fromPhone = (icon: any): Icon =>
  icon.listType === 'folder'
    ? { folder: icon.displayName, apps: icon.iconLists[0].map(fromPhone) }
    : icon.displayIdentifier;

function phone(layout: Icon[][]) {
  const dir = mkdtempSync(join(tmpdir(), 'icon-position-'));
  const file = join(dir, 'phone.json');
  const saved = join(dir, 'saved.plist');
  for (const [path, code] of [
    ['remote/native_tunnel.py', TUNNEL],
    ['services/springboard.py', SPRINGBOARD],
  ]) {
    const full = join(dir, 'pymobiledevice3', path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, code);
  }
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const update = (changes: object) =>
    writeFileSync(file, JSON.stringify({ ...read(), ...changes }));
  writeFileSync(
    file,
    JSON.stringify({ writes: 0, failures: 0, ignoresWrites: false }),
  );
  const setLayout = (next: Icon[][]) =>
    update({ layout: next.map((page) => page.map(toPhone)) });
  setLayout(layout);
  const run = (command: 'save' | 'restore', bundleId: string) =>
    spawnSync(
      'python3',
      [
        join(import.meta.dirname, '../ios-icon-position.py'),
        command,
        'udid',
        bundleId,
        saved,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PHONE: file,
          PYTHONPATH: dir,
          PYTHONDONTWRITEBYTECODE: '1',
          ICON_POSITION_RETRY_DELAY: '0',
        },
      },
    );
  return {
    run,
    saved,
    setLayout,
    update,
    layout: () => read().layout.map((page: object[]) => page.map(fromPhone)),
    writes: () => read().writes,
  };
}

const swap = (before: Icon[][], installed: Icon[][]) => {
  const device = phone(before);
  assert.equal(device.run('save', 'old').status, 0);
  device.setLayout(installed);
  return { device, result: device.run('restore', 'new') };
};

test('puts the new app in the place of the old one', () => {
  const { device, result } = swap(
    [['dock'], ['widget', 'financer', 'old', 'camera'], ['last']],
    [['dock'], ['widget', 'financer', 'camera'], ['last', 'new']],
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(device.layout(), [
    ['dock'],
    ['widget', 'financer', 'new', 'camera'],
    ['last'],
  ]);
  assert.equal(existsSync(device.saved), false, 'a saved place is used once');
});

test('works for the first icon of a page, the Dock and folders', () => {
  const folder = (...apps: Icon[]) => ({ folder: 'Utilities', apps });
  for (const [before, installed] of [
    [
      [[], ['old', 'a']],
      [[], ['a', 'new']],
    ],
    [
      [['a', 'old'], ['b']],
      [['a'], ['b', 'new']],
    ],
    [
      [[], [folder('a', 'old', 'b')]],
      [[], [folder('a', 'b'), 'new']],
    ],
    // Two folders with the same name are told apart by what's in them.
    [
      [[], [folder('a'), 'x', folder('b'), 'old']],
      [[], [folder('a'), 'x', folder('b'), 'y', 'new']],
    ],
  ] as Icon[][][][]) {
    const { device, result } = swap(before, installed);
    assert.equal(result.status, 0, result.stderr);
    const expected = JSON.stringify(before).replace('"old"', '"new"');
    const got = JSON.stringify(device.layout()).replace(',"y"', '');
    assert.equal(got, expected);
  }
});

test('keeps icons moved between the two steps where they are now', () => {
  const { device } = swap(
    [[], ['a', 'old', 'b', 'c']],
    [['c'], ['b', 'a'], ['new']],
  );
  assert.deepEqual(device.layout(), [['c'], ['b', 'a', 'new']]);
});

test('keeps the saved place when the install failed the first time', () => {
  const device = phone([[], ['a', 'old', 'b']]);
  device.run('save', 'old');
  device.setLayout([[], ['a', 'b']]);
  assert.equal(device.run('save', 'old').status, 0, 'already removed');
  device.setLayout([[], ['a', 'b', 'new']]);
  device.run('restore', 'new');
  assert.deepEqual(device.layout(), [[], ['a', 'new', 'b']]);
});

test('writes nothing without a saved place, or when already in it', () => {
  const device = phone([[], ['a', 'new']]);
  assert.equal(device.run('restore', 'new').status, 0);
  const { device: same } = swap([[], ['a', 'old']], [[], ['a', 'new']]);
  assert.equal(device.writes() + same.writes(), 0);
});

test('fails, without a write, when the place is gone or the app is missing', () => {
  for (const installed of [[['x'], ['new']], [['a']]]) {
    const { device, result } = swap([[], ['a', 'old']], installed);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Couldn't restore the place of new/);
    assert.equal(device.writes(), 0);
  }
});

test('tries again after a lost connection, and reports an ignored write', () => {
  const device = phone([[], ['a', 'old', 'b']]);
  device.update({ failures: 2 });
  assert.equal(device.run('save', 'old').status, 0);
  device.setLayout([[], ['a', 'b', 'new']]);
  device.update({ ignoresWrites: true });
  const result = device.run('restore', 'new');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /didn't apply/);
});
