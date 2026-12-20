// Files shared by the CLI (ui.ts) and the server (server.ts). A session is a
// folder; the files in it are the only state, so either side can restart.
//
// ~/.goerwin/ui/sessions/<id>/
//   session.json   id, title, token, host, cwd, createdAt
//   server.json    pid, port, url (written once the server listens)
//   stopped.json   when and why the server stopped
//   server.log     what happened, one line each
//   rounds/001/    page.html, meta.json (written last), answers.json

import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Session = {
  id: string;
  title: string;
  token: string;
  host: string;
  urlHost: string;
  cwd: string;
  createdAt: string;
  idleHours: number;
};
export type Server = { pid: number; port: number; url: string };
export type Mode = 'ask' | 'show';
export type Meta = { round: number; mode: Mode; createdAt: string };
export type Answers = {
  session: string;
  round: number;
  submittedAt: string;
  fields: Record<string, unknown>;
  comment: string;
};

export function uiHome() {
  return process.env.GOERWIN_UI_HOME ?? join(homedir(), '.goerwin/ui');
}

export function sessionDir(id: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error(`bad session id: ${id}`);
  return join(uiHome(), 'sessions', id);
}

// Sorts by time, and stays readable: 20261219-143005-a1b2.
export function newId(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${date}-${time}-${randomBytes(2).toString('hex')}`;
}

export function newToken() {
  return randomBytes(12).toString('hex');
}

export function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

// Writes a temp file, then renames it, so readers never see half a file.
export function writeJson(path: string, data: unknown) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

export function roundDir(dir: string, round: number) {
  return join(dir, 'rounds', String(round).padStart(3, '0'));
}

function roundNumbers(dir: string) {
  const rounds = join(dir, 'rounds');
  if (!existsSync(rounds)) return [];
  return readdirSync(rounds)
    .filter((name) => /^\d+$/.test(name))
    .map(Number);
}

// The newest round whose meta.json exists, or 0 before the first one.
export function currentRound(dir: string) {
  const ready = roundNumbers(dir).filter((n) =>
    existsSync(join(roundDir(dir, n), 'meta.json')),
  );
  return Math.max(0, ...ready);
}

export function nextRound(dir: string) {
  return Math.max(0, ...roundNumbers(dir)) + 1;
}

export function log(dir: string, message: string) {
  appendFileSync(
    join(dir, 'server.log'),
    `${new Date().toISOString()} ${message}\n`,
  );
}

export function ensureDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}
