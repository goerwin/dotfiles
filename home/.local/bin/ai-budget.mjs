// AI spend and budgets as JSON (README.md). Run through the ai-budget launcher:
//   ai-budget                every provider, cached, refreshing stale ones
//   ai-budget gocode|cursor  query one provider now
// The Codex status line imports cachedBudgets instead.

import { spawn } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REFRESH_MS = 60_000;
// A provider without credentials is checked again less often.
const OFF_REFRESH_MS = 30 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
// A background refresh still running after this leaves its provider unavailable.
const REFRESH_TIMEOUT_MS = 20_000;
const SHELL_TIMEOUT_MS = 10_000;
// The exit code of `ai-budget <provider>` for a provider without credentials.
const NOT_SET_UP_EXIT = 78;

// Thrown by a query when its provider has no credentials.
export class NotSetUp extends Error {}

// Thrown by a query that failed, with a short code for the status lines, such
// as E401, and what happened for the details.
export class QueryError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// A failure's code and details: QueryError's own, a timeout, or a network
// error's code, such as ENOTFOUND.
export function describeError(error) {
  if (error instanceof QueryError) {
    return { code: error.code, detail: error.message };
  }
  if (error?.name === 'TimeoutError') {
    return { code: 'ETIMEOUT', detail: 'The request timed out' };
  }
  const cause = error?.cause;
  if (typeof cause?.code === 'string') {
    return { code: cause.code, detail: `${error.message}: ${cause.message}` };
  }
  return { code: 'EUNKNOWN', detail: String(error?.message ?? error) };
}

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function cacheDir(env = process.env) {
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'ai-budget');
}

// Prints the variables to fd 3 from an interactive zsh, which reads ~/.zshenv
// and ~/.zshrc. Whatever those print goes to the other fds and is dropped.
function readShellEnv(names) {
  const values = names.map((name) => `"\${${name}-}"`).join(' ');
  return new Promise((resolve) => {
    const child = spawn('/bin/zsh', ['-ic', `printf '%s\\0' ${values} >&3`], {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      timeout: SHELL_TIMEOUT_MS,
    });
    let output = '';
    child.stdio[3].setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', () => resolve({}));
    child.on('close', () => {
      const read = output.split('\0');
      resolve(Object.fromEntries(names.map((name, i) => [name, read[i]])));
    });
  });
}

// The variables from the environment, or else from the shell profile, since
// apps opened from the Dock don't get what it exports. Null when any is unset.
export async function credentials(
  names,
  { env = process.env, readShell = readShellEnv } = {},
) {
  const values = names.every((name) => env[name])
    ? Object.fromEntries(names.map((name) => [name, env[name]]))
    : await readShell(names);
  return names.every((name) => values[name]) ? values : null;
}

async function getJson(url, headers, fetch) {
  // Without the query, which can hold IDs.
  const where = `${url.host}${url.pathname}`;
  if (url.protocol !== 'https:') {
    throw new QueryError('ECONFIG', `${url.origin} isn't HTTPS`);
  }
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const reason = [response.status, response.statusText].filter(Boolean);
    throw new QueryError(
      `E${response.status}`,
      `HTTP ${reason.join(' ')} from ${where}`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new QueryError('EDATA', `${where} didn't answer with JSON`);
  }
}

// The key's spend and max_budget when the key has a budget. Otherwise the key
// owner's, since GoCode can assign the monthly budget to the owner instead.
export async function queryGocode({
  fetch = globalThis.fetch,
  ...options
} = {}) {
  const found = await credentials(
    ['GOCODE_API_KEY', 'GOCODE_BASE_URL'],
    options,
  );
  if (!found) throw new NotSetUp();
  const base = found.GOCODE_BASE_URL.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${found.GOCODE_API_KEY}` };
  const { info } = await getJson(new URL(`${base}/key/info`), headers, fetch);
  if (!isObject(info) || !isNumber(info.spend)) {
    throw new QueryError('EDATA', 'GoCode sent key info without a spend');
  }
  if (
    !isNumber(info.max_budget) &&
    typeof info.user_id === 'string' &&
    info.user_id
  ) {
    try {
      const url = new URL(`${base}/user/info`);
      url.searchParams.set('user_id', info.user_id);
      const { user_info: user } = await getJson(url, headers, fetch);
      if (isObject(user) && isNumber(user.spend) && isNumber(user.max_budget)) {
        return { spend: user.spend, max_budget: user.max_budget };
      }
    } catch {
      // Falls back to the key's own spend.
    }
  }
  return {
    spend: info.spend,
    max_budget: isNumber(info.max_budget) ? info.max_budget : null,
  };
}

// The individual usage and limit of the Grok Build team, in dollars.
export async function queryCursor({
  fetch = globalThis.fetch,
  ...options
} = {}) {
  const found = await credentials(
    ['CURSOR_TEAM_ID', 'CURSOR_SESSION'],
    options,
  );
  if (!found) throw new NotSetUp();
  const url = new URL('https://cursor.com/api/usage-summary');
  url.searchParams.set('teamId', found.CURSOR_TEAM_ID);
  const headers = {
    Cookie: `WorkosCursorSessionToken=${found.CURSOR_SESSION}`,
  };
  const overall = (await getJson(url, headers, fetch))?.individualUsage
    ?.overall;
  if (
    !isObject(overall) ||
    !isNumber(overall.used) ||
    !isNumber(overall.limit)
  ) {
    throw new QueryError(
      'EDATA',
      'Grok Build sent a usage summary without used and limit',
    );
  }
  // The API counts cents.
  return { spend: overall.used / 100, max_budget: overall.limit / 100 };
}

export const providers = [
  { id: 'gocode', name: 'GoCode', query: queryGocode },
  { id: 'cursor', name: 'Grok Build', query: queryCursor },
];

// A provider's entry as the status lines read it. status is ok (with spend,
// max_budget, amount and percent), checking (no result yet), unavailable (the
// last query failed, with an error code and its detail) or off (no
// credentials). text is what to show after the name, like "$366.49:46%" or
// "E401". data is the budget for ok, or describeError's result.
export function entry({ id, name }, status, data) {
  if (status === 'unavailable') {
    const { code, detail } = data ?? {};
    const text = code ?? 'unavailable';
    return { id, name, status, text, error: code, detail };
  }
  if (status !== 'ok') {
    return {
      id,
      name,
      status,
      text: status === 'checking' ? 'checking…' : status,
    };
  }
  const { spend, max_budget } = data;
  const amount = `$${Number(spend.toFixed(2))}`;
  const percent =
    max_budget > 0 ? Math.round((spend / max_budget) * 100) : null;
  const text = `${amount}:${percent === null ? '—' : `${percent}%`}`;
  return { id, name, status, text, spend, max_budget, amount, percent };
}

function readEntry(dir, { id }) {
  try {
    const cached = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'));
    return typeof cached?.text === 'string' ? cached : null;
  } catch {
    return null;
  }
}

function writeEntry(dir, value) {
  const file = join(dir, `${value.id}.json`);
  const temporary = `${file}.${process.pid}.tmp`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(temporary, JSON.stringify(value));
  renameSync(temporary, file);
}

function lastCheck(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// Queries a provider and caches its entry.
export async function refresh(provider, { dir = cacheDir(), ...options } = {}) {
  let value;
  try {
    value = entry(provider, 'ok', await provider.query(options));
  } catch (error) {
    value =
      error instanceof NotSetUp
        ? entry(provider, 'off')
        : entry(provider, 'unavailable', describeError(error));
  }
  writeEntry(dir, value);
  return value;
}

function startRefresh(id) {
  const script = fileURLToPath(import.meta.url);
  spawn(process.execPath, [script, '--refresh', id], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}

// Every provider's cached entry. Stale ones are refreshed in the background,
// so this returns at once.
export function cachedBudgets({
  dir = cacheDir(),
  now = Date.now(),
  start = startRefresh,
} = {}) {
  mkdirSync(dir, { recursive: true });
  return providers.map((provider) => {
    const cached = readEntry(dir, provider) ?? entry(provider, 'checking');
    const checked = join(dir, `${provider.id}.checked`);
    const interval = cached.status === 'off' ? OFF_REFRESH_MS : REFRESH_MS;
    if (now - lastCheck(checked) >= interval) {
      writeFileSync(checked, '');
      utimesSync(checked, new Date(now), new Date(now));
      start(provider.id);
    }
    return cached;
  });
}

async function main([command, id]) {
  if (!command) {
    console.log(JSON.stringify(cachedBudgets()));
    return;
  }
  const provider = providers.find(
    (each) => each.id === (command === '--refresh' ? id : command),
  );
  if (!provider) {
    console.error('Usage: ai-budget [gocode|cursor]');
    process.exit(64);
  }
  if (command === '--refresh') {
    setTimeout(() => {
      const detail = `No answer in ${REFRESH_TIMEOUT_MS / 1000} seconds`;
      writeEntry(
        cacheDir(),
        entry(provider, 'unavailable', { code: 'ETIMEOUT', detail }),
      );
      process.exit(1);
    }, REFRESH_TIMEOUT_MS).unref();
    await refresh(provider);
    return;
  }
  try {
    console.log(JSON.stringify(await provider.query()));
  } catch (error) {
    if (error instanceof NotSetUp) process.exit(NOT_SET_UP_EXIT);
    const { code, detail } = describeError(error);
    console.error(`${code}: ${detail}`);
    process.exit(1);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
