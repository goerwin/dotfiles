// Merge a repo config into the installed copy, keeping this machine's changes.
//
// Usage: node merge-config.ts <repo> <installed> <baseline> <output>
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

type Table = Record<string, unknown>;

function isTable(value: unknown): value is Table {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}
const get = (table: Table, key: string) =>
  Object.hasOwn(table, key) ? table[key] : MISSING;
const includes = (list: unknown[], item: unknown) =>
  list.some((other) => equal(other, item));

// A value is MISSING where its file doesn't have it.
export function merge(base: unknown, local: unknown, repo: unknown): unknown {
  if (equal(local, base)) return repo;
  if (equal(repo, base)) return local;
  if (isTable(local) && isTable(repo)) {
    const baseTable = isTable(base) ? base : {};
    const merged: Table = {};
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
    // Order matters in lists of shortcuts, where the last match wins, so the
    // machine's order stays and each new repo item goes after the one it
    // follows in the repo.
    const merged = local.filter(
      (item) => includes(repo, item) || !includes(baseList, item),
    );
    let position = 0;
    for (const item of repo) {
      const index = merged.findIndex((other) => equal(other, item));
      if (index >= 0) {
        position = index + 1;
      } else if (!includes(baseList, item)) {
        merged.splice(position, 0, item);
        position += 1;
      }
    }
    return merged;
  }
  return local;
}

// Drops comments and trailing commas, so JSON.parse can read VS Code style files.
export function stripJsonc(text: string) {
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

const isToml = (path: string) => extname(path) === '.toml';

function parse(path: string, text: string): unknown {
  if (isToml(path)) return parseToml(text);
  return text.trim() ? JSON.parse(stripJsonc(text)) : {};
}

function render(path: string, installedText: string, merged: unknown) {
  if (isToml(path)) return patchToml(installedText, merged);
  return `${JSON.stringify(merged, null, 2)}\n`;
}

export function mergeFiles(
  repoPath: string,
  installedPath: string,
  baselinePath: string,
  outputPath: string,
) {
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
  const [repo, installed, baseline, output] = paths;
  if (!repo || !installed || !baseline || !output || paths.length !== 4) {
    console.error(
      'Usage: node merge-config.ts <repo> <installed> <baseline> <output>',
    );
    process.exit(1);
  }
  try {
    mergeFiles(repo, installed, baseline, output);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Could not merge ${installed}: ${reason}`);
    process.exit(1);
  }
}
