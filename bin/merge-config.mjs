// Merge a repo config into the installed copy, keeping this machine's changes.
//
// Usage: node merge-config.mjs <repo> <installed> <baseline> <output>
//
// <baseline> is the repo version from the last install. A value the installed
// copy still has as it was then follows the repo; a value changed on the
// machine is kept, even if the repo changed it too. In lists, items added or
// removed on the machine stay added or removed. Without a baseline, every
// value that differs from the repo counts as a local change. JSON (comments
// allowed) and TOML.
//
// The repo file may hold only some keys, so apps can keep their own in the
// same file. Changes go into the installed file, keeping its key order (and
// its comments in TOML). A result equal to the repo or installed file is that
// file as is.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import {
  parse as parseToml,
  patch as patchToml,
} from '@decimalturn/toml-patch';

export const MISSING = Symbol('missing');

const isTable = (value) =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);
const get = (table, key) => (Object.hasOwn(table, key) ? table[key] : MISSING);
const includes = (list, item) => list.some((other) => equal(other, item));

export function merge(base, local, repo) {
  if (equal(local, base)) return repo;
  if (equal(repo, base)) return local;
  if (isTable(local) && isTable(repo)) {
    const baseTable = isTable(base) ? base : {};
    const merged = {};
    const keys = [
      ...Object.keys(local),
      ...Object.keys(repo).filter((key) => !Object.hasOwn(local, key)),
    ];
    for (const key of keys) {
      const value = merge(get(baseTable, key), get(local, key), get(repo, key));
      if (value !== MISSING) merged[key] = value;
    }
    return merged;
  }
  if (Array.isArray(local) && Array.isArray(repo)) {
    const baseList = Array.isArray(base) ? base : [];
    const removed = baseList.filter((item) => !includes(local, item));
    const added = local.filter(
      (item) => !includes(baseList, item) && !includes(repo, item),
    );
    return [...repo.filter((item) => !includes(removed, item)), ...added];
  }
  return local;
}

// Drops comments and trailing commas, so JSON.parse can read VS Code style files.
export function stripJsonc(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      let end = i + 1;
      while (text[end] !== '"') {
        if (end >= text.length) throw new Error('Unterminated string');
        end += text[end] === '\\' ? 2 : 1;
      }
      out += text.slice(i, end + 1);
      i = end + 1;
    } else if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i);
      if (end < 0) throw new Error('Unterminated comment');
      i = end + 2;
    } else if (char === ',' && /^\s*[}\]]/.test(text.slice(i + 1))) {
      i += 1;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

const isToml = (path) => extname(path) === '.toml';

function parse(path, text) {
  if (isToml(path)) return parseToml(text);
  return text.trim() ? JSON.parse(stripJsonc(text)) : {};
}

function render(path, installedText, merged) {
  if (isToml(path)) return patchToml(installedText, merged);
  return `${JSON.stringify(merged, null, 2)}\n`;
}

export function mergeFiles(repoPath, installedPath, baselinePath, outputPath) {
  const repoText = readFileSync(repoPath, 'utf8');
  let output = repoText;
  if (existsSync(installedPath)) {
    const installedText = readFileSync(installedPath, 'utf8');
    const repo = parse(repoPath, repoText);
    const installed = parse(installedPath, installedText);
    const base = existsSync(baselinePath)
      ? parse(baselinePath, readFileSync(baselinePath, 'utf8'))
      : MISSING;
    const merged = merge(base, installed, repo);
    if (equal(merged, installed)) output = installedText;
    else if (!equal(merged, repo))
      output = render(repoPath, installedText, merged);
  }
  writeFileSync(outputPath, output);
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  if (paths.length !== 4) {
    console.error(
      'Usage: node merge-config.mjs <repo> <installed> <baseline> <output>',
    );
    process.exit(1);
  }
  try {
    mergeFiles(...paths);
  } catch (error) {
    console.error(`Could not merge ${paths[1]}: ${error.message}`);
    process.exit(1);
  }
}
