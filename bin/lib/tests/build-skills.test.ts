import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../../..');

test('images in a skill are built byte for byte', () => {
  execFileSync(process.execPath, [join(root, 'bin/lib/build-skills.ts')]);
  const image = 'goerwin-ui/references/mockups/mockup-a.png';
  assert.deepEqual(
    readFileSync(join(root, 'build/skills', image)),
    readFileSync(join(root, 'agents/skills', image)),
  );
});
