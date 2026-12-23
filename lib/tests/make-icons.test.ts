import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = join(import.meta.dirname, '../make-icons.swift');
const folder = mkdtempSync(join(tmpdir(), 'make-icons-'));
// It draws with AppKit, and CI runs on Linux.
const options = { skip: process.platform !== 'darwin' && 'needs macOS' };

function svg(name: string, rect: string, height = 1024) {
  const file = join(folder, `${name}.svg`);
  writeFileSync(
    file,
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="${height}" viewBox="0 0 1024 ${height}"><rect ${rect} fill="#26272d"/></svg>`,
  );
  return file;
}
const full = svg('full', 'width="1024" height="1024"');
const rounded = svg('rounded', 'width="1024" height="1024" rx="185"');
const wide = svg('wide', 'width="1024" height="512"', 512);

const run = (...args: string[]) =>
  spawnSync('swift', [script, ...args], { encoding: 'utf8' });

// Width and color type (6 has transparency, 2 doesn't) from the PNG header.
function png(file: string) {
  const data = readFileSync(file);
  return { width: data.readUInt32BE(16), colorType: data[25] };
}

test('writes every kind of output', options, () => {
  const out = join(folder, 'out');
  const result = run(
    full,
    ...['--ios', join(out, 'ios'), '--mac', join(out, 'mac')],
    ...['--icns', join(out, 'App.icns'), '--png', `300:${out}/a:b.png`],
  );
  assert.equal(result.status, 0, result.stderr);

  assert.deepEqual(png(join(out, 'ios/AppIcon.png')), {
    width: 1024,
    colorType: 2,
  });
  const contents = JSON.parse(
    readFileSync(join(out, 'mac/Contents.json'), 'utf8'),
  );
  assert.equal(contents.images.length, 10);
  for (const { filename, size, scale } of contents.images)
    assert.deepEqual(png(join(out, 'mac', filename)), {
      width: Number.parseInt(size, 10) * Number.parseInt(scale, 10),
      colorType: 6,
    });
  assert.equal(readdirSync(join(out, 'mac')).length, 11);
  assert.equal(
    readFileSync(join(out, 'App.icns')).toString('latin1', 0, 4),
    'icns',
  );
  assert.equal(png(join(out, 'a:b.png')).width, 300);
});

test('writes nothing when the SVG or an option is wrong', options, () => {
  const out = join(folder, 'wrong');
  for (const [args, error] of [
    [[rounded, '--ios', out], /fills the whole square/],
    [[wide, '--mac', out], /isn't square/],
    [[full, '--mac', out, '--png', 'big:a.png'], /--png needs/],
    [[full, '--mac', out, '--windows', out], /Unknown option --windows/],
    [[full], /usage/],
  ] as const) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.ok(!existsSync(out));
  }
});
