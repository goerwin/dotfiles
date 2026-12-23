import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { uncommittedLine } from '../uncommitted.ts';

function temporaryFolder(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'uncommitted-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('uncommittedLine counts a repo, and is empty without changes', async (t) => {
  const repo = temporaryFolder(t);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  assert.deepEqual(await uncommittedLine(repo, { timeout: 10_000 }), []);

  writeFileSync(join(repo, 'a.ts'), 'one\ntwo\n');
  writeFileSync(join(repo, 'a.test.ts'), 'left out\n');
  assert.deepEqual(await uncommittedLine(repo, { timeout: 10_000 }), [
    { text: '+2', color: 'green' },
    { text: ' ' },
    { text: '-0', color: 'red' },
  ]);
  // Out of time.
  assert.deepEqual(await uncommittedLine(repo, { timeout: 0 }), []);
});

test('uncommittedLine is empty outside a repo', async (t) => {
  assert.deepEqual(await uncommittedLine(temporaryFolder(t)), []);
});
