import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countFiles } from '../../../home/.local/lib/diff-count/count.ts';
import { groupFiles, hoverMarkdown, splitPath } from '../src/view.ts';

const change = (path: string, added: number, deleted = 0) => ({
  path,
  added,
  deleted,
});
const count = countFiles([
  change('src/small.ts', 1),
  change('src/cart.test.ts', 90),
  change('src/big.ts', 5, 20),
  change('a|<b>.ts', 9),
  change('src/mid.ts', 8),
]);

test('splitPath separates the name from the folder', () => {
  assert.deepEqual(splitPath('src/a/b.ts'), { name: 'b.ts', folder: 'src/a' });
  assert.deepEqual(splitPath('b.ts'), { name: 'b.ts', folder: '' });
});

test('groupFiles puts the biggest changes first in each group', () => {
  const { counted, excluded } = groupFiles(count);
  assert.deepEqual(
    counted.map((file) => file.path),
    ['src/big.ts', 'a|<b>.ts', 'src/mid.ts', 'src/small.ts'],
  );
  assert.deepEqual(
    excluded.map((file) => file.path),
    ['src/cart.test.ts'],
  );
});

test('hoverMarkdown shows the totals and the three biggest counted files', () => {
  const hover = hoverMarkdown(count);
  assert.match(hover, /Counted.*\+23.*−20.*4 files/);
  assert.match(hover, /Left out.*\+90.*−0.*1 file /);
  assert.match(hover, /All.*\+113.*−20.*5 files/);
  assert.match(hover, /big&#46;ts/);
  assert.doesNotMatch(hover, /small|cart/);
  assert.doesNotMatch(hover, /<b>/, 'file names are escaped');
});
