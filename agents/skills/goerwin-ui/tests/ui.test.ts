import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const cli = join(import.meta.dirname, '../scripts/ui.ts');
const home = mkdtempSync(join(tmpdir(), 'goerwin-ui-test-'));
const env = { ...process.env, GOERWIN_UI_HOME: home };
const pids: number[] = [];

type Result = { code: number; stdout: string; stderr: string };

function run(...args: string[]) {
  return new Promise<Result>((resolve) => {
    execFile(
      process.execPath,
      [cli, ...args],
      { env },
      (error, stdout, stderr) => {
        resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr });
      },
    );
  });
}

const serverPid = (id: string) =>
  JSON.parse(readFileSync(join(home, id, 'server.json'), 'utf8')).pid as number;

async function open(html: string, ...flags: string[]) {
  const file = join(home, `input-${Math.random()}.html`);
  writeFileSync(file, html);
  const result = await run('open', file, '--no-open', ...flags);
  assert.equal(result.code, 0, result.stderr);
  const page = JSON.parse(result.stdout) as { id: string; url: string };
  pids.push(serverPid(page.id));
  return page;
}

const answer = (url: string, body: unknown) =>
  fetch(`${url}api/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function stopped(url: string) {
  for (let i = 0; i < 40; i++) {
    try {
      await fetch(url);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Servers write stopped.json as they exit, so wait for them before removing
// their folders.
after(async () => {
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch {}
  }
  for (let i = 0; i < 100 && pids.some(alive); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
});

test('open serves the page with the kit, only under its token', async () => {
  const page = await open(
    '<fieldset class="ui-q"><input name="db"></fieldset>',
  );
  const html = await (await fetch(page.url)).text();
  assert.match(html, /<main class="ui-page">\s*<fieldset class="ui-q">/);
  assert.match(html, /"view":false/);
  assert.equal((await fetch(`${page.url}_kit.css`)).status, 200);
  assert.equal((await fetch(`${page.url}_kit.js`)).status, 200);
  const wrong = page.url.replace(/\/[0-9a-f]+\/$/, '/nope/');
  assert.equal((await fetch(wrong)).status, 404);
});

test("the page's folder is served next to it, and nothing else", async () => {
  writeFileSync(
    join(home, 'shot.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
  );
  writeFileSync(join(home, '.secret'), 'no');
  const page = await open('<img src="shot.svg">');
  const shot = await fetch(`${page.url}shot.svg`);
  assert.equal(shot.status, 200);
  assert.equal(shot.headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(`${page.url}.secret`)).status, 404);
  assert.equal((await fetch(`${page.url}..%2Fetc%2Fpasswd`)).status, 404);
  assert.equal((await fetch(`${page.url}missing.png`)).status, 404);
});

test('wait prints the answers once sent, and the server stops', async () => {
  const page = await open('<input name="db">', '--title', 'DB');
  const waiting = run('wait', page.id, '--timeout', '10');
  const response = await answer(page.url, {
    fields: { db: 'pg' },
    comment: 'hi',
  });
  assert.equal(response.status, 200);
  const result = await waiting;
  assert.equal(result.code, 0, result.stderr);
  const answers = JSON.parse(result.stdout);
  assert.equal(answers.id, page.id);
  assert.deepEqual(answers.fields, { db: 'pg' });
  assert.equal(answers.comment, 'hi');
  assert.ok(await stopped(page.url));
  assert.ok(existsSync(join(home, page.id, 'answers.json')));
  // Answers stay on disk, so wait still works after the server stopped.
  assert.equal((await run('wait', page.id)).code, 0);
});

test('wait exits 2 on timeout, and a later wait gets the answer', async () => {
  const page = await open('<input name="x">');
  const timedOut = await run('wait', page.id, '--timeout', '0.3');
  assert.equal(timedOut.code, 2);
  assert.match(timedOut.stderr, /run: .* wait /);
  const sent = await answer(page.url, { fields: { x: 'later' } });
  assert.equal(sent.status, 200);
  const later = await run('wait', page.id, '--timeout', '5');
  assert.equal(JSON.parse(later.stdout).fields.x, 'later');
});

test('a view page takes no answers and has nothing to wait for', async () => {
  const page = await open(
    '<!doctype html><html><head><title>R</title></head><body>Hi</body></html>',
    '--view',
  );
  const html = await (await fetch(page.url)).text();
  assert.match(html, /<head>\n<meta charset/);
  assert.match(html, /"view":true/);
  assert.equal((await answer(page.url, { fields: {} })).status, 409);
  const wait = await run('wait', page.id);
  assert.equal(wait.code, 1);
  assert.match(wait.stderr, /asks nothing/);
});

test('pages run side by side on their own ports', async () => {
  const [one, two] = await Promise.all([open('<p>1</p>'), open('<p>2</p>')]);
  assert.notEqual(new URL(one.url).port, new URL(two.url).port);
});

test('wait fails when the server stopped with no answer', async () => {
  const page = await open('<input name="x">');
  process.kill(serverPid(page.id), 'SIGTERM');
  assert.ok(await stopped(page.url));
  const wait = await run('wait', page.id, '--timeout', '5');
  assert.equal(wait.code, 1);
  assert.match(wait.stderr, /stopped before the user answered/);
});
