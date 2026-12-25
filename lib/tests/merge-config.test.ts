import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MISSING, merge, mergeFiles, stripJsonc } from '../merge-config.ts';

test('untouched values follow the repo', () => {
  assert.deepEqual(merge({ a: 1 }, { a: 1 }, { a: 2 }), { a: 2 });
});

test('local changes win', () => {
  assert.deepEqual(merge({ a: 1, b: 1 }, { a: 5, b: 1 }, { a: 2, b: 2 }), {
    a: 5,
    b: 2,
  });
});

test('keys only on the machine are kept', () => {
  assert.deepEqual(merge({ a: 1 }, { a: 1, local: true }, { a: 1 }), {
    a: 1,
    local: true,
  });
});

test('keys removed from the repo are removed', () => {
  assert.deepEqual(merge({ a: 1, old: 1 }, { a: 1, old: 1 }, { a: 1 }), {
    a: 1,
  });
});

test('keys deleted on the machine stay deleted', () => {
  assert.deepEqual(merge({ a: 1, b: 1 }, { a: 1 }, { a: 1, b: 1 }), { a: 1 });
});

test('nested tables merge key by key', () => {
  const base = { ui: { font: 14, zoom: 1 } };
  const local = { ui: { font: 16, zoom: 1 } };
  const repo = { ui: { font: 14, zoom: 2 } };
  assert.deepEqual(merge(base, local, repo), { ui: { font: 16, zoom: 2 } });
});

test('list items added or removed on both sides', () => {
  const base = ['ls', 'cat', 'rm'];
  const local = ['ls', 'cat', 'git'];
  const repo = ['ls', 'rm', 'jq'];
  assert.deepEqual(merge(base, local, repo), ['ls', 'jq', 'git']);
});

test("lists keep the machine's order, with new repo items in place", () => {
  assert.deepEqual(merge(MISSING, ['x', 'a', 'y', 'b'], ['b', 'a']), [
    'x',
    'a',
    'y',
    'b',
  ]);
  assert.deepEqual(merge(['a', 'b'], ['x', 'a', 'y', 'b'], ['a', 'new', 'b']), [
    'x',
    'a',
    'new',
    'y',
    'b',
  ]);
});

test('a missing key merges like any other value', () => {
  assert.deepEqual(merge({ a: 1 }, { a: 1 }, MISSING), MISSING);
});

test('jsonc comments and trailing commas', () => {
  const text =
    '{\n  // note\n  "url": "http://x", /* block */\n  "list": [1, 2,],\n}';
  assert.deepEqual(JSON.parse(stripJsonc(text)), {
    url: 'http://x',
    list: [1, 2],
  });
});

function runMerge(
  name: string,
  repo: string,
  installed: string,
  baseline?: string,
) {
  const folder = mkdtempSync(join(tmpdir(), 'merge-config-'));
  const path = (kind: string) => {
    mkdirSync(join(folder, kind));
    return join(folder, kind, name);
  };
  const paths = {
    repo: path('repo'),
    installed: path('installed'),
    baseline: path('baseline'),
    out: path('out'),
  };
  writeFileSync(paths.repo, repo);
  writeFileSync(paths.installed, installed);
  if (baseline !== undefined) writeFileSync(paths.baseline, baseline);
  mergeFiles(paths.repo, paths.installed, paths.baseline, paths.out);
  return readFileSync(paths.out, 'utf8');
}

test('repo text is kept when nothing changed locally', () => {
  const repo = '{\n  // comment\n  "a": 2\n}\n';
  assert.equal(runMerge('s.json', repo, '{"a": 1}', '{"a": 1}'), repo);
});

test('installed text is kept when the merge changes nothing', () => {
  const installed = '{"a":5}';
  assert.equal(
    runMerge('s.json', '{"a": 2}', installed, '{"a": 2}'),
    installed,
  );
});

test('toml edits keep the installed layout', () => {
  const installed =
    '# mine\n[app]\ntoken = "x"\n\n[ui]\nfont = 16 # size\nzoom = 1\ndark = true\n';
  const repo = '[ui]\nzoom = 2\ndark = false\n';
  const base = '[ui]\nzoom = 1\ndark = true\n';
  assert.equal(
    runMerge('c.toml', repo, installed, base),
    installed.replace('zoom = 1', 'zoom = 2').replace('true', 'false'),
  );
});

test('without a baseline, local differences win', () => {
  const merged = runMerge(
    's.json',
    '{"a": 2, "ui": {"font": 14}, "new": 1}',
    '{"a": 5, "ui": {"font": 16, "zoom": 2}}',
  );
  assert.deepEqual(JSON.parse(merged), {
    a: 5,
    ui: { font: 16, zoom: 2 },
    new: 1,
  });
});

test('json keeps the installed key order', () => {
  const merged = runMerge(
    's.json',
    '{"a": 2, "b": 1}',
    '{"z": 0, "b": 1, "a": 1}',
    '{"a": 1, "b": 1}',
  );
  assert.deepEqual(Object.keys(JSON.parse(merged)), ['z', 'b', 'a']);
});
