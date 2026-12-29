// Builds an editor extension of this repo (extensions/<name>) into a .vsix,
// the file editors install, and prints its path.
//
// Usage: node bin/lib/build-extension.ts <name>

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '../..');

export async function buildExtension(name: string) {
  const source = join(root, 'extensions', name);
  // A .vsix is a zip with the extension in extension/.
  const folder = join(root, 'build/extensions', name);
  const stage = join(folder, 'extension');
  const vsix = join(folder, `${name}.vsix`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  const manifest = JSON.parse(
    readFileSync(join(source, 'package.json'), 'utf8'),
  );
  // Optional: defaults the extension keeps in its code.
  const defaultsFile = join(source, 'src/defaults.ts');
  const settingDefaults: Record<string, unknown> = existsSync(defaultsFile)
    ? (await import(defaultsFile)).settingDefaults
    : {};
  const settings = manifest.contributes?.configuration?.properties ?? {};
  for (const [key, setting] of Object.entries<{ default?: unknown }>(
    settings,
  )) {
    if (Object.hasOwn(settingDefaults, key)) {
      setting.default = settingDefaults[key];
    }
  }
  writeFileSync(
    join(stage, 'package.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const tsc = join(root, 'node_modules/.bin/tsc');
  execFileSync(tsc, ['-p', source, '--noEmit', 'false'], {
    stdio: ['ignore', 2, 2],
  });

  execFileSync('zip', ['-qrX', vsix, 'extension'], { cwd: folder });
  return vsix;
}

if (import.meta.main) {
  const name = process.argv[2];
  if (!name) throw new Error('Usage: build-extension.ts <name>');
  console.log(relative(process.cwd(), await buildExtension(name)));
}
