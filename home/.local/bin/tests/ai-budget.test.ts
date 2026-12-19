import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  cachedBudgets,
  credentials,
  entry,
  NotSetUp,
  providers,
  queryCursor,
  queryGocode,
  refresh,
} from '../ai-budget.ts';

const [gocode, cursor] = providers;
const minute = 60_000;
const gocodeEnv = {
  GOCODE_API_KEY: 'key',
  GOCODE_BASE_URL: 'https://gocode.test/v1/',
};
const cursorEnv = { CURSOR_TEAM_ID: '42', CURSOR_SESSION: 'session' };
const noShell = async () => ({});

const statusTexts: Record<number, string> = {
  401: 'Unauthorized',
  404: 'Not Found',
  500: '',
};
const notJson = Symbol('not JSON');
type Route = object | number | typeof notJson | (() => never);

// A fetch that answers each path with its body, a status code, a body that
// isn't JSON, or by calling a function, which can throw.
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = async (
    url: URL,
    { headers }: { headers: Record<string, string> },
  ) => {
    calls.push({ url: url.href, headers });
    const body = routes[url.pathname];
    if (typeof body === 'function') return body();
    const json = async () => {
      if (body === notJson) throw new SyntaxError('Unexpected token <');
      return body;
    };
    if (body === undefined || typeof body === 'number') {
      const status = body ?? 404;
      return { ok: false, status, statusText: statusTexts[status] ?? '', json };
    }
    return { ok: true, status: 200, statusText: 'OK', json };
  };
  return { fetch, calls };
}

const tempDir = () => mkdtempSync(join(tmpdir(), 'ai-budget-test-'));

test('entry rounds the amount to cents and the percent to a whole number', () => {
  assert.deepEqual(entry(gocode, 'ok', { spend: 366.49, max_budget: 800 }), {
    id: 'gocode',
    name: 'GoCode',
    status: 'ok',
    text: '$366.49:46%',
    spend: 366.49,
    max_budget: 800,
    amount: '$366.49',
    percent: 46,
  });
  const whole = entry(cursor, 'ok', { spend: 201, max_budget: 500 });
  assert.ok(whole.status === 'ok');
  assert.equal(whole.amount, '$201');
  assert.equal(whole.percent, 40);
  const noBudget = entry(gocode, 'ok', { spend: 12.345, max_budget: 0 });
  assert.ok(noBudget.status === 'ok');
  assert.equal(noBudget.percent, null);
  assert.equal(noBudget.text, '$12.35:—');
});

test('entry text says what to show for each status', () => {
  assert.equal(entry(cursor, 'checking').text, 'checking…');
  assert.deepEqual(entry(cursor, 'off'), {
    id: 'cursor',
    name: 'Grok Build',
    status: 'off',
    text: 'off',
  });
  const detail = 'HTTP 401 Unauthorized from cursor.com/api/usage-summary';
  assert.deepEqual(entry(cursor, 'unavailable', { code: 'E401', detail }), {
    id: 'cursor',
    name: 'Grok Build',
    status: 'unavailable',
    text: 'E401',
    error: 'E401',
    detail,
  });
});

test('credentials come from the environment, else from the shell profile', async () => {
  let asked = 0;
  const readShell = async (names: string[]) => {
    asked += 1;
    return Object.fromEntries(
      names.map((name) => [name, `${name}-from-shell`]),
    );
  };
  const names = ['CURSOR_TEAM_ID', 'CURSOR_SESSION'];
  assert.deepEqual(
    await credentials(names, { env: cursorEnv, readShell }),
    cursorEnv,
  );
  assert.equal(asked, 0);
  assert.equal(
    (await credentials(names, { env: { CURSOR_TEAM_ID: '42' }, readShell }))
      ?.CURSOR_SESSION,
    'CURSOR_SESSION-from-shell',
  );
  assert.equal(await credentials(names, { env: {}, readShell: noShell }), null);
});

test('GoCode uses the key budget when the key has one', async () => {
  const { fetch, calls } = fakeFetch({
    '/v1/key/info': { info: { spend: 10.5, max_budget: 100, user_id: 'u1' } },
  });
  assert.deepEqual(await queryGocode({ env: gocodeEnv, fetch }), {
    spend: 10.5,
    max_budget: 100,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.Authorization, 'Bearer key');
});

test("GoCode falls back to the owner's budget, then to the key's spend", async () => {
  const owner = fakeFetch({
    '/v1/key/info': { info: { spend: 10, max_budget: null, user_id: 'u 1' } },
    '/v1/user/info': { user_info: { spend: 300, max_budget: 800 } },
  });
  assert.deepEqual(await queryGocode({ env: gocodeEnv, fetch: owner.fetch }), {
    spend: 300,
    max_budget: 800,
  });
  assert.equal(
    owner.calls[1].url,
    'https://gocode.test/v1/user/info?user_id=u+1',
  );

  const ownerDown = fakeFetch({
    '/v1/key/info': { info: { spend: 10, user_id: 'u1' } },
    '/v1/user/info': 500,
  });
  assert.deepEqual(
    await queryGocode({ env: gocodeEnv, fetch: ownerDown.fetch }),
    {
      spend: 10,
      max_budget: null,
    },
  );
});

test('GoCode fails without credentials, on HTTP errors and on bad data', async () => {
  await assert.rejects(queryGocode({ env: {}, readShell: noShell }), NotSetUp);
  const down = fakeFetch({ '/v1/key/info': 401 });
  await assert.rejects(queryGocode({ env: gocodeEnv, fetch: down.fetch }), {
    code: 'E401',
    message: 'HTTP 401 Unauthorized from gocode.test/v1/key/info',
  });
  const odd = fakeFetch({ '/v1/key/info': { info: { spend: '3' } } });
  await assert.rejects(queryGocode({ env: gocodeEnv, fetch: odd.fetch }), {
    code: 'EDATA',
  });
  const plain = { ...gocodeEnv, GOCODE_BASE_URL: 'http://gocode.test' };
  await assert.rejects(queryGocode({ env: plain, fetch: odd.fetch }), {
    code: 'ECONFIG',
  });
});

test('Grok Build turns cents into dollars', async () => {
  const { fetch, calls } = fakeFetch({
    '/api/usage-summary': {
      individualUsage: { overall: { used: 20100, limit: 50000 } },
    },
  });
  assert.deepEqual(await queryCursor({ env: cursorEnv, fetch }), {
    spend: 201,
    max_budget: 500,
  });
  assert.equal(calls[0].url, 'https://cursor.com/api/usage-summary?teamId=42');
  assert.equal(calls[0].headers.Cookie, 'WorkosCursorSessionToken=session');
  await assert.rejects(queryCursor({ env: {}, readShell: noShell }), NotSetUp);
});

test('refresh caches ok, off and unavailable entries', async () => {
  const dir = tempDir();
  const read = (id: string) =>
    JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'));
  const ok = { ...gocode, query: async () => ({ spend: 1, max_budget: 4 }) };
  await refresh(ok, { dir });
  assert.equal(read('gocode').percent, 25);
  await refresh(
    { ...gocode, query: async () => Promise.reject(new NotSetUp()) },
    { dir },
  );
  assert.equal(read('gocode').status, 'off');
  await refresh(
    { ...cursor, query: async () => Promise.reject(new Error('down')) },
    { dir },
  );
  assert.equal(read('cursor').text, 'EUNKNOWN');
  assert.equal(read('cursor').detail, 'down');
});

test('refresh records why a provider is unavailable', async () => {
  const dir = tempDir();
  const failure = async (answer: Route) => {
    const { fetch } = fakeFetch({ '/api/usage-summary': answer });
    const value = await refresh(cursor, { dir, env: cursorEnv, fetch });
    assert.ok(value.status === 'unavailable');
    return [value.error, value.detail];
  };
  // The details leave out the query, which holds the team ID.
  assert.deepEqual(await failure(500), [
    'E500',
    'HTTP 500 from cursor.com/api/usage-summary',
  ]);
  assert.deepEqual(await failure(notJson), [
    'EDATA',
    "cursor.com/api/usage-summary didn't answer with JSON",
  ]);
  assert.deepEqual(
    await failure(() => {
      throw new DOMException('aborted', 'TimeoutError');
    }),
    ['ETIMEOUT', 'The request timed out'],
  );
  const offline = new TypeError('fetch failed', {
    cause: Object.assign(new Error('getaddrinfo ENOTFOUND cursor.com'), {
      code: 'ENOTFOUND',
    }),
  });
  assert.deepEqual(
    await failure(() => {
      throw offline;
    }),
    ['ENOTFOUND', 'fetch failed: getaddrinfo ENOTFOUND cursor.com'],
  );
});

test('cachedBudgets shows the cache and refreshes only stale entries', () => {
  const dir = tempDir();
  const now = Date.now();
  let started: string[] = [];
  const start = (id: string) => {
    started.push(id);
  };

  assert.deepEqual(
    cachedBudgets({ dir, now, start }).map(({ status }) => status),
    ['checking', 'checking'],
  );
  assert.deepEqual(started, ['gocode', 'cursor']);

  started = [];
  cachedBudgets({ dir, now: now + minute - 1, start });
  assert.deepEqual(started, [], 'checked less than a minute ago');

  writeFileSync(join(dir, 'gocode.json'), JSON.stringify(entry(gocode, 'off')));
  writeFileSync(join(dir, 'cursor.json'), 'not json');
  const budgets = cachedBudgets({ dir, now: now + minute, start });
  assert.deepEqual(
    budgets.map(({ status }) => status),
    ['off', 'checking'],
  );
  assert.deepEqual(started, ['cursor'], 'off waits 30 minutes');

  const old = new Date(now - 30 * minute);
  utimesSync(join(dir, 'gocode.checked'), old, old);
  started = [];
  cachedBudgets({ dir, now, start });
  assert.deepEqual(started, ['gocode']);
});
