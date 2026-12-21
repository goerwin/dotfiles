// Files shared by the CLI (ui.ts) and the server (server.ts). Each opened
// page gets a folder; its files are the only state.
//
// ~/.goerwin/ui/<id>/
//   page.json      id, title, view, token, hosts, cwd, createdAt
//   page.html      the agent's page (files it links to stay in `files`)
//   server.json    pid, port, url (written once the server listens)
//   answers.json   the user's answers
//   stopped.json   when and why the server stopped
//   server.log     what happened, one line each

import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Page = {
  id: string;
  title: string;
  view: boolean;
  token: string;
  host: string;
  urlHost: string;
  cwd: string;
  // The folder the page came from. Its files are served next to the page,
  // so it can link mockups, images and other pages by relative path.
  files?: string;
  createdAt: string;
  idleHours: number;
};
export type Server = { pid: number; port: number; url: string };
export type Answers = {
  id: string;
  submittedAt: string;
  fields: Record<string, unknown>;
  comment: string;
};

export function uiHome() {
  return process.env.GOERWIN_UI_HOME ?? join(homedir(), '.goerwin/ui');
}

export function pageDir(id: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error(`bad page id: ${id}`);
  return join(uiHome(), id);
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

export function log(dir: string, message: string) {
  appendFileSync(
    join(dir, 'server.log'),
    `${new Date().toISOString()} ${message}\n`,
  );
}

export function ensureDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
}
