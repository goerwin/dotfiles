import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const generator = new URL('../main-custom.ts', import.meta.url).pathname;

function herdrHome({
  tabs = `import { run } from "herdr";\nexport const close = (id) => run("tab.close", { id });\n`,
} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'herdr-home-'));
  const files = {
    'mods/sheet-tabs/main.js': tabs,
    'mods/sheet-pane/main.js': `import { run } from "herdr";\nexport const close = (pane) => run("pane.close", { pane });\nexport const split = (pane) => run("pane.split", { pane });\n`,
    'layouts/main.json': JSON.stringify({
      id: 'root',
      type: 'row',
      children: [
        {
          id: 'sidebar',
          type: 'column',
          children: [
            { id: 'sidebar-lists', type: 'column', children: [] },
            { id: 'sidebar-footer', type: 'block', content: {} },
          ],
        },
        {
          id: 'work',
          type: 'column',
          children: [
            { id: 'tabs', type: 'block', content: { mod: 'sheet-tabs' } },
            {
              id: 'main',
              type: 'block',
              content: { pane: { header: { content: { mod: 'sheet-pane' } } } },
            },
            { id: 'work-bottom', type: 'row', children: [] },
          ],
        },
      ],
    }),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, file)), { recursive: true });
    writeFileSync(join(home, file), text);
  }
  return home;
}

function generate(home: string, bin = '') {
  const output = mkdtempSync(join(tmpdir(), 'herdr-output-'));
  const result = spawnSync(process.execPath, [generator, home, output], {
    encoding: 'utf8',
    env: { ...process.env, PATH: [bin, process.env.PATH].join(delimiter) },
  });
  return { ...result, output };
}

type Opened = { mod: string; props: object };
// What the guarded mods export, as the tests call it.
type GuardedMod = {
  close(id: string): void;
  split(id: string): void;
};

async function loadMod(output: string, mod: string) {
  const calls = { run: [] as unknown[], open: [] as Opened[] };
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  const herdr = {
    run: (name: string, args: unknown) => calls.run.push(plain([name, args])),
    openOverlay: (spec: Opened) => calls.open.push(plain(spec)),
  };
  const context = vm.createContext({});
  const fake = new vm.SyntheticModule(
    Object.keys(herdr),
    function () {
      for (const [key, value] of Object.entries(herdr))
        this.setExport(key, value);
    },
    { context },
  );
  const folder = join(output, 'mods', mod);
  const source = (file: string) =>
    new vm.SourceTextModule(readFileSync(join(folder, file), 'utf8'), {
      context,
    });
  const guard = source('guard.js');
  const main = source('main.js');
  await main.link((name) => {
    if (name === 'herdr') return fake;
    if (name === './guard.js') return guard;
    throw new Error(`unexpected import ${name}`);
  });
  await main.evaluate();
  return { mod: main.namespace as GuardedMod, calls };
}

test('tab and pane close buttons open confirm-close; other commands still run', async () => {
  const { output, status, stderr } = generate(herdrHome());
  assert.equal(status, 0, stderr);

  const tabs = await loadMod(output, 'sheet-tabs-guarded');
  tabs.mod.close('t1');
  assert.deepEqual(tabs.calls.run, []);
  assert.equal(tabs.calls.open[0].mod, 'confirm-close');
  assert.deepEqual(tabs.calls.open[0].props, { tab: 't1' });

  const pane = await loadMod(output, 'sheet-pane-guarded');
  pane.mod.close('p1');
  pane.mod.split('p1');
  assert.deepEqual(pane.calls.open[0].props, { scope: 'pane', pane: 'p1' });
  assert.deepEqual(pane.calls.run, [['pane.split', { pane: 'p1' }]]);
});

test('the layout uses the guarded mods and adds the budget and Dock badge blocks', () => {
  const { output } = generate(herdrHome());
  const layout = readFileSync(join(output, 'layouts/main-custom.json'), 'utf8');
  assert.match(layout, /"mod": "sheet-tabs-guarded"/);
  assert.match(layout, /"mod": "sheet-pane-guarded"/);
  assert.doesNotMatch(layout, /"mod": "sheet-(tabs|pane)"/);
  type Node = { id: string; children: Node[] };
  const [sidebar, work] = (JSON.parse(layout) as Node).children.map((node) =>
    node.children.map((child) => child.id),
  );
  assert.deepEqual(sidebar, ['sidebar-lists', 'ai-budget', 'sidebar-footer']);
  assert.deepEqual(work, ['tabs', 'main', 'work-bottom', 'dock-badge']);
});

test('fails instead of building an unguarded copy when Herdr changes', () => {
  for (const tabs of [
    'export const close = () => globalThis.herdr.run("tab.close");\n',
    'import { theme } from "herdr";\nconst herdr = await import("herdr");\nexport const close = () => herdr.run("tab.close", theme());\n',
  ]) {
    const { status, stderr } = generate(herdrHome({ tabs }));
    assert.notEqual(status, 0);
    assert.match(stderr, /can't be built/);
  }
});

test("a Herdr that hasn't opened yet gets the layout from its source code", () => {
  const bin = mkdtempSync(join(tmpdir(), 'herdr-bin-'));
  const script = (name: string, text: string) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  mkdirSync(join(bin, 'herdr-app-1.2.3'));
  renameSync(herdrHome(), join(bin, 'herdr-app-1.2.3/defaults'));
  const archive = join(bin, 'source.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', bin, 'herdr-app-1.2.3']);
  script('herdr-app', 'echo "herdr-app 1.2.3"');
  // Called as: curl -fsSL -o <file> <url>
  script(
    'curl',
    `case "$4" in */herdr-app/archive/refs/tags/v1.2.3.tar.gz) cp "${archive}" "$3" ;; *) exit 22 ;; esac`,
  );
  const unopened = mkdtempSync(join(tmpdir(), 'herdr-unopened-'));

  const { output, status, stderr } = generate(unopened, bin);
  assert.equal(status, 0, stderr);
  const layout = readFileSync(join(output, 'layouts/main-custom.json'), 'utf8');
  assert.match(layout, /"mod": "sheet-tabs-guarded"/);
  assert.ok(existsSync(join(output, 'mods/sheet-tabs-guarded/guard.js')));

  script('curl', 'exit 6');
  const offline = generate(unopened, bin);
  assert.equal(offline.status, 0, 'the rest of the install goes on');
  assert.match(offline.stderr, /Couldn't download/);
});
