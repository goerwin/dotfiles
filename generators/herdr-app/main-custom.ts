/**
 *  Generates Herdr App's main-custom layout from the installed Herdr's `main`
 *  layout: its tab and pane close buttons ask before closing running work, it
 *  shows AI budget use in the sidebar, and it counts waiting agents on the Dock
 *  icon. `make install` writes it to build/home.
 *
 *  Usage: node generators/herdr-app/main-custom.ts <herdr home> <output dir>
 */

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// A node of a Herdr layout, as far as this reads it.
type LayoutNode = {
  id?: string;
  mod?: string;
  children?: LayoutNode[];
  [key: string]: unknown;
};

const guardSource = join(dirname(fileURLToPath(import.meta.url)), 'guard.js');
// Herdr's mods that get guarded, and the close command each one runs.
const guardedMods = [
  { name: 'sheet-tabs', closes: 'tab.close' },
  { name: 'sheet-pane', closes: 'pane.close' },
];
const herdrImport = /(from\s*)(["'])herdr\2/g;
const otherHerdrImport = /(from|import)\s*\(?\s*(["'])herdr\2/;
// Sits in the sidebar, above its footer. The mod sizes it to its rows.
const budgetBlock = {
  id: 'ai-budget',
  type: 'block',
  size: { px: 52 },
  content: { mod: 'ai-budget' },
};
// Draws nothing: a mod only runs while the layout has it. It's outside the
// sidebar because a block that's hidden on launch doesn't start its mod.
const badgeBlock = {
  id: 'dock-badge',
  type: 'block',
  size: { px: 0 },
  content: { mod: 'dock-badge' },
};

function changed(what: string) {
  return new Error(
    `Herdr App's ${what} changed, so main-custom can't be built. Update generators/herdr-app.`,
  );
}

function guardMod(
  herdrHome: string,
  outputDir: string,
  { name, closes }: (typeof guardedMods)[number],
) {
  const target = join(outputDir, 'mods', `${name}-guarded`);
  rmSync(target, { recursive: true, force: true });
  cpSync(join(herdrHome, 'mods', name), target, { recursive: true });
  cpSync(guardSource, join(target, 'guard.js'));

  let code = '';
  for (const file of readdirSync(target, {
    recursive: true,
    encoding: 'utf8',
  })) {
    if (!file.endsWith('.js') || file === 'guard.js') continue;
    const path = join(target, file);
    const guard = relative(dirname(path), join(target, 'guard.js'));
    const original = readFileSync(path, 'utf8');
    const text = original.replace(
      herdrImport,
      `$1$2${guard.startsWith('.') ? guard : `./${guard}`}$2`,
    );
    if (otherHerdrImport.test(text)) throw changed(`${name} mod (${file})`);
    if (text !== original) writeFileSync(path, text);
    code += text;
  }
  if (!code.includes('guard.js') || !new RegExp(`["']${closes}["']`).test(code))
    throw changed(`${name} mod`);
}

function herdrVersion() {
  try {
    return execFileSync('herdr-app', ['--version'], { encoding: 'utf8' })
      .trim()
      .split(' ')
      .at(-1);
  } catch {
    return null;
  }
}

// Herdr writes its layouts and mods when it first opens. Until then, this gets
// the same files from its source code.
function downloadDefaults(version: string) {
  const folder = mkdtempSync(join(tmpdir(), 'herdr-app-'));
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  const archive = join(folder, 'source.tar.gz');
  const url = `https://github.com/herdrdev/herdr-app/archive/refs/tags/v${version}.tar.gz`;
  const defaults = `herdr-app-${version}/defaults`;
  execFileSync('curl', ['-fsSL', '-o', archive, url]);
  execFileSync('tar', ['-xzf', archive, '-C', folder, defaults]);
  return join(folder, defaults);
}

function findNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function guardLayout(herdrHome: string, outputDir: string) {
  const layout: LayoutNode = JSON.parse(
    readFileSync(join(herdrHome, 'layouts/main.json'), 'utf8'),
  );
  const replaced = new Set<string | undefined>();
  (function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const node = value as LayoutNode;
    if (guardedMods.some(({ name }) => name === node.mod)) {
      replaced.add(node.mod);
      node.mod = `${node.mod}-guarded`;
    }
    Object.values(node).forEach(visit);
  })(layout);
  for (const { name } of guardedMods)
    if (!replaced.has(name)) throw changed(`main layout (no ${name})`);

  const sidebar = findNode(layout, 'sidebar')?.children;
  const footer =
    sidebar?.findIndex((node) => node.id === 'sidebar-footer') ?? -1;
  if (!sidebar || footer === -1)
    throw changed('main layout (no sidebar-footer)');
  sidebar.splice(footer, 0, budgetBlock);

  const work = findNode(layout, 'work')?.children;
  if (!work) throw changed('main layout (no work)');
  work.push(badgeBlock);

  layout.title = 'Herdr custom';
  layout.cloned_from = { name: 'main', version: herdrVersion() };
  mkdirSync(join(outputDir, 'layouts'), { recursive: true });
  writeFileSync(
    join(outputDir, 'layouts/main-custom.json'),
    `${JSON.stringify(layout, null, 2)}\n`,
  );
}

const [herdrHome, outputDir] = process.argv.slice(2);
if (!herdrHome || !outputDir) {
  console.error('Usage: main-custom.ts <herdr home> <output dir>');
  process.exit(1);
}
let source = herdrHome;
if (!existsSync(join(herdrHome, 'layouts/main.json'))) {
  const version = herdrVersion();
  if (!version) {
    console.warn("⚠️  Herdr App isn't installed, so main-custom was skipped.");
    process.exit(0);
  }
  try {
    source = downloadDefaults(version);
  } catch {
    console.warn(
      "⚠️  Couldn't download Herdr App's layout, so main-custom was skipped. Run make install again.",
    );
    process.exit(0);
  }
}
for (const mod of guardedMods) guardMod(source, outputDir, mod);
guardLayout(source, outputDir);
