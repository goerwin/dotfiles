import assert from 'node:assert/strict';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const cli = join(import.meta.dirname, '../scripts/ui.ts');
const home = mkdtempSync(join(tmpdir(), 'goerwin-ui-test-'));
const env = { ...process.env, GOERWIN_UI_HOME: home };
const started: string[] = [];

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

function runInBackground(...args: string[]) {
  const child = spawn(process.execPath, [cli, ...args], { env });
  let stdout = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  const done = new Promise<Result>((resolve) => {
    child.on('close', (code) =>
      resolve({ code: code ?? 1, stdout, stderr: '' }),
    );
  });
  return { child, done };
}

async function start() {
  const result = await run('start', '--no-open', '--title', 'Test');
  assert.equal(result.code, 0, result.stderr);
  const session = JSON.parse(result.stdout) as { session: string; url: string };
  started.push(session.session);
  return session;
}

function page(name: string, html: string) {
  const file = join(home, name);
  writeFileSync(file, html);
  return file;
}

type State = { round: number; mode: string; answered: boolean };
const state = async (url: string) =>
  (await (await fetch(`${url}api/state`)).json()) as State;

async function waitForRound(url: string, round: number) {
  for (let i = 0; i < 100; i++) {
    if ((await state(url)).round === round) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`round ${round} never showed`);
}

const answer = (url: string, body: unknown) =>
  fetch(`${url}api/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

let session: { session: string; url: string };

before(async () => {
  session = await start();
});

after(async () => {
  for (const id of started) await run('stop', id);
  rmSync(home, { recursive: true, force: true });
});

test('start serves a waiting page with the kit, only under the token', async () => {
  const response = await fetch(session.url);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /_kit\.js/);
  assert.match(html, /Waiting for the agent/);
  assert.deepEqual(await state(session.url), {
    round: 0,
    mode: 'wait',
    answered: false,
  });
  const wrong = session.url.replace(/\/[0-9a-f]+\/$/, '/nope/');
  assert.equal((await fetch(wrong)).status, 404);
  assert.equal((await fetch(`${session.url}_kit.css`)).status, 200);
});

test('ask shows the page, then prints the answers once the user sends them', async () => {
  const file = page(
    'q1.html',
    '<fieldset class="ui-q"><input name="db" value="pg"></fieldset>',
  );
  let ask: { child: ChildProcess; done: Promise<Result> } | undefined;
  try {
    ask = runInBackground('ask', session.session, file);
    await waitForRound(session.url, 1);
    const html = await (await fetch(session.url)).text();
    assert.match(html, /<main class="ui-page">\s*<fieldset class="ui-q">/);
    assert.equal(
      (
        await answer(session.url, {
          round: 1,
          fields: { db: 'pg' },
          comment: 'hi',
        })
      ).status,
      200,
    );
    const result = await ask.done;
    assert.equal(result.code, 0);
    const answers = JSON.parse(result.stdout);
    assert.equal(answers.round, 1);
    assert.deepEqual(answers.fields, { db: 'pg' });
    assert.equal(answers.comment, 'hi');
  } finally {
    ask?.child.kill();
  }
  assert.equal(
    (await answer(session.url, { round: 1, fields: {} })).status,
    409,
  );
  const saved = readFileSync(
    join(home, 'sessions', session.session, 'rounds/001/answers.json'),
    'utf8',
  );
  assert.match(saved, /"db": "pg"/);
});

test('show adds a round with nothing to wait for', async () => {
  const file = page(
    'show.html',
    '<!doctype html><html><head><title>R</title></head><body>Report</body></html>',
  );
  const result = await run('show', session.session, file);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).round, 2);
  const html = await (await fetch(session.url)).text();
  assert.match(html, /<head>\n<meta charset/);
  assert.equal(
    (await answer(session.url, { round: 2, fields: {} })).status,
    409,
  );
  const wait = await run('wait', session.session);
  assert.equal(wait.code, 1);
  assert.match(wait.stderr, /asks nothing/);
});

test('ask exits 2 when the timeout passes, and wait picks it up later', async () => {
  const file = page('q3.html', '<input name="x">');
  const timedOut = await run('ask', session.session, file, '--timeout', '0.3');
  assert.equal(timedOut.code, 2);
  assert.match(timedOut.stderr, /run: .* wait /);
  assert.equal(
    (await answer(session.url, { round: 3, fields: { x: 'later' } })).status,
    200,
  );
  const wait = await run('wait', session.session, '--timeout', '5');
  assert.equal(wait.code, 0);
  assert.equal(JSON.parse(wait.stdout).fields.x, 'later');
});

test('sessions run side by side on their own ports', async () => {
  const other = await start();
  assert.notEqual(new URL(other.url).port, new URL(session.url).port);
  const list = JSON.parse((await run('list')).stdout) as {
    session: string;
    running: boolean;
  }[];
  assert.ok(
    list.some((item) => item.session === other.session && item.running),
  );
});

test('stop ends the server, and later commands say so', async () => {
  const other = await start();
  const stopped = await run('stop', other.session);
  assert.equal(JSON.parse(stopped.stdout).stopped, true);
  await assert.rejects(fetch(other.url));
  const ask = await run('ask', other.session, page('late.html', '<p>x</p>'));
  assert.equal(ask.code, 1);
  assert.match(ask.stderr, /isn't running/);
});
