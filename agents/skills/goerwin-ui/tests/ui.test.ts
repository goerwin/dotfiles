import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { findChrome } from '../scripts/shot.ts';

const cli = join(import.meta.dirname, '../scripts/ui.ts');
const references = join(import.meta.dirname, '../references');
const home = mkdtempSync(join(tmpdir(), 'goerwin-ui-test-'));
// A tailscale that's always connected, on this computer's own address.
const bin = join(home, 'bin');
mkdirSync(bin);
writeFileSync(
  join(bin, 'tailscale'),
  '#!/bin/sh\n[ "$1" = ip ] && echo 127.0.0.1 || echo "{}"\n',
);
chmodSync(join(bin, 'tailscale'), 0o755);
const env = {
  ...process.env,
  GOERWIN_UI_HOME: home,
  PATH: `${bin}${delimiter}${process.env.PATH}`,
};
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

// Runs new and writes the files into the page's folder.
async function make(files: Record<string, string> = {}) {
  const made = await run('new');
  assert.equal(made.code, 0, made.stderr);
  const page = JSON.parse(made.stdout) as { id: string; dir: string };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(page.dir, name)), { recursive: true });
    writeFileSync(join(page.dir, name), text);
  }
  return page;
}

async function openId(id: string, flags: string[] = []) {
  const result = await run('open', id, '--no-open', ...flags);
  assert.equal(result.code, 0, result.stderr);
  const page = JSON.parse(result.stdout) as {
    id: string;
    url: string;
    next?: string;
  };
  pids.push(serverPid(page.id));
  return page;
}

async function open(
  html: string,
  flags: string[] = [],
  files: Record<string, string> = {},
) {
  const { id } = await make({ 'index.html': html, ...files });
  return openId(id, flags);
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

test('the page folder is served next to it, and nothing else', async () => {
  const page = await open('<img src="shot.svg">', [], {
    'shot.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'mocks/a.html': '<p>A</p>',
    '.secret': 'no',
  });
  const shot = await fetch(`${page.url}shot.svg`);
  assert.equal(shot.status, 200);
  assert.equal(shot.headers.get('content-type'), 'image/svg+xml');
  const mock = await fetch(`${page.url}mocks/a.html`);
  assert.equal(await mock.text(), '<p>A</p>', 'served as is, without the kit');
  assert.equal((await fetch(`${page.url}.secret`)).status, 404);
  // The page's own state sits one folder up and is never served.
  assert.equal((await fetch(`${page.url}..%2Fpage.json`)).status, 404);
  assert.equal((await fetch(`${page.url}missing.png`)).status, 404);
});

// Reads a page's reload events. next gives the version in the next one, or
// undefined if none comes in time.
async function listen(url: string) {
  const response = await fetch(`${url}_events`);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body?.getReader();
  assert.ok(reader);
  let pending: ReturnType<typeof reader.read> | undefined;
  const next = async (ms = 5000) => {
    pending ??= reader.read();
    const timeout = new Promise<undefined>((resolve) =>
      setTimeout(resolve, ms, undefined),
    );
    const chunk = await Promise.race([pending, timeout]);
    if (!chunk) return undefined;
    pending = undefined;
    return new TextDecoder().decode(chunk.value).match(/^data: (\w+)\n\n/)?.[1];
  };
  return { next, close: () => reader.cancel() };
}

const servedVersion = async (url: string) =>
  (await (await fetch(url)).text()).match(/"version":"(\w+)"/)?.[1];

test('editing a page file tells the open tab to reload', async () => {
  const page = await open('<a href="mocks/a.html">A</a>', ['--view'], {
    'mocks/a.html': '<p>A</p>',
  });
  const files = join(home, page.id, 'page');
  const events = await listen(page.url);
  const first = await events.next();
  assert.ok(first);
  assert.equal(first, await servedVersion(page.url), 'no reload on open');

  writeFileSync(join(files, 'mocks/a.html'), '<p>A, edited</p>');
  const second = await events.next();
  assert.ok(second);
  assert.notEqual(second, first);
  assert.equal(second, await servedVersion(page.url));

  // A page caught half written waits for the rest instead of breaking.
  writeFileSync(join(files, 'index.html'), '');
  assert.equal(await events.next(500), undefined);
  assert.equal((await fetch(page.url)).status, 503);
  writeFileSync(join(files, 'index.html'), '<p>New</p>');
  assert.equal(await events.next(), await servedVersion(page.url));
  await events.close();
});

test('open needs a page from new, with its index.html', async () => {
  assert.match((await run('open', '20200101-000000-ffff')).stderr, /run new/);
  const empty = await make();
  const missing = await run('open', empty.id, '--no-open');
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /write the page to .*index\.html/);
});

test('open on a page still open prints its URL', async () => {
  const page = await open('<input name="x">');
  const again = await run('open', page.id, '--no-open');
  assert.equal(again.code, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).url, page.url);
});

test('open says how the user gets the link', async () => {
  // A blocking wait here would leave the user without the link.
  const phone = await open('<input name="x">', ['--tailnet']);
  assert.match(phone.next ?? '', / wait .* in the background.*end your turn/i);
  assert.ok(phone.next?.includes(phone.url));
  // The same page, still open, gives the same reminder.
  assert.equal((await openId(phone.id, ['--tailnet'])).next, phone.next);

  const report = await open('<p>Hi</p>', ['--tailnet', '--view']);
  assert.match(report.next ?? '', /end your turn/i);
  assert.ok(report.next?.includes(report.url));
  assert.doesNotMatch(report.next ?? '', / wait /);

  const local = await open('<input name="x">');
  assert.match(local.next ?? '', /tell the user.* wait /i);
  assert.doesNotMatch(local.next ?? '', /background/);
  assert.equal((await open('<p>Hi</p>', ['--view'])).next, undefined);
});

test('a page open here can move to another device', async () => {
  const here = await open('<input name="x">', ['--title', 'Pick']);
  const waiting = run('wait', here.id, '--timeout', '10');
  const there = await openId(here.id, ['--tailnet']);
  assert.notEqual(there.url, here.url);
  assert.match(there.next ?? '', /in the background/);
  assert.ok(there.next?.includes(there.url));
  // Asking again gives the same link.
  assert.equal((await openId(here.id, ['--tailnet'])).url, there.url);

  // The tab at the computer keeps working, and so does the wait.
  assert.equal((await fetch(here.url)).status, 200);
  assert.equal((await fetch(there.url)).status, 200);
  await answer(there.url, { fields: { x: 'from the phone' } });
  const result = await waiting;
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).fields.x, 'from the phone');
  assert.ok(await stopped(here.url));
  assert.ok(await stopped(there.url));
});

test('a reopened page keeps its old answers and waits for new ones', async () => {
  const first = await open('<input name="x">', ['--title', 'Pick']);
  await answer(first.url, { fields: { x: 'one' } });
  assert.equal((await run('wait', first.id, '--timeout', '5')).code, 0);
  assert.ok(await stopped(first.url));

  const second = await openId(first.id);
  assert.notEqual(second.url, first.url);
  const dir = join(home, first.id);
  const old = JSON.parse(readFileSync(join(dir, 'answers-1.json'), 'utf8'));
  assert.equal(old.fields.x, 'one');
  const title = JSON.parse(readFileSync(join(dir, 'page.json'), 'utf8')).title;
  assert.equal(title, 'Pick');
  assert.equal((await run('wait', first.id, '--timeout', '0.3')).code, 2);

  await answer(second.url, { fields: { x: 'two' } });
  const later = await run('wait', first.id, '--timeout', '5');
  assert.equal(JSON.parse(later.stdout).fields.x, 'two');
});

test('new deletes pages older than 30 days, and nothing else', async () => {
  const old = join(home, '20200101-000000-abcd');
  const other = join(home, 'keep-me');
  mkdirSync(join(old, 'page'), { recursive: true });
  mkdirSync(other);
  await make();
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(other), true);
});

for (const name of ['questions.html', 'report.html', 'mockups']) {
  test(`reference ${name} opens, and its links load`, async () => {
    const { id, dir } = await make();
    if (name.endsWith('.html')) {
      cpSync(join(references, name), join(dir, 'index.html'));
    } else {
      cpSync(join(references, name), dir, { recursive: true });
    }
    const page = await openId(id);
    const html = await (await fetch(page.url)).text();
    assert.match(html, /_kit\.js/);
    const links = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)]
      .map((match) => match[1])
      .filter((link) => !link.startsWith('_kit'));
    if (name === 'mockups') {
      for (const [option] of html.matchAll(/<label[\s\S]*?<\/label>/g)) {
        if (!option.includes('.html')) continue;
        assert.match(
          option,
          /<a href="[^"]+\.html"><img src=/,
          'has a picture',
        );
      }
    }
    for (const link of links) {
      const response = await fetch(new URL(link, page.url));
      assert.equal(response.status, 200, link);
    }
  });
}

test('wait prints the answers once sent, and the server stops', async () => {
  const page = await open('<input name="db">', ['--title', 'DB']);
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
    ['--view'],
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

type Shots = { shots: string[]; problems: string[] };
const skip = findChrome() ? false : 'Chrome is not installed';

async function shoot(...args: string[]) {
  const result = await run('shot', ...args);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout) as Shots;
}

// Width and height from a PNG's header.
function pngSize(path: string) {
  const png = readFileSync(path);
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

// Each starts its own Chrome, so together they take as long as one.
describe('shot', { concurrency: true }, () => {
  test('shot takes a page on a computer and a phone', { skip }, async () => {
    const { id } = await make({
      'index.html': '<h1>Hi</h1><div style="height: 2000px">Tall</div>',
    });
    const { shots, problems } = await shoot(id);
    assert.deepEqual(problems, []);
    assert.equal(shots.length, 2);
    const [computer, phone] = shots.map(pngSize);
    assert.equal(computer?.[0], 1440);
    assert.ok((computer?.[1] ?? 0) > 2000, 'the whole page');
    assert.equal(phone?.[0], 390);
    // It isn't open for the user: that's up to open.
    assert.equal(existsSync(join(home, id, 'page.json')), false);
    assert.equal(existsSync(join(home, id, 'server.json')), false);
  });

  test('shot lists what is broken on a page', { skip }, async () => {
    const { id } = await make({
      'index.html': `<img src="missing.png">
      <div style="width: 700px; height: 13000px">Wide and tall</div>
      <script>throw new Error('oops')</script>`,
    });
    const text = (await shoot(id)).problems.join('\n');
    assert.match(text, /404.*missing\.png/);
    assert.match(text, /oops/);
    assert.match(text, /phone: scrolls sideways by \d+px/);
    assert.doesNotMatch(text, /computer: scrolls sideways/);
    assert.match(text, /computer: .*cut off at 12000px/);
  });

  test('shot turns mockups into pictures next to them', { skip }, async () => {
    const { id, dir } = await make({
      'a.html': '<h1>A</h1>',
      'mocks/b.html': '<h1>B</h1>',
    });
    const wide = await shoot(id, 'a.html', 'mocks/b.html');
    assert.deepEqual(wide.shots, [
      join(dir, 'a.png'),
      join(dir, 'mocks/b.png'),
    ]);
    assert.deepEqual(pngSize(join(dir, 'a.png')), [1280, 800]);
    const phone = await shoot(id, 'a.html', '--phone');
    assert.deepEqual(phone.shots, [join(dir, 'a-phone.png')]);
    assert.deepEqual(pngSize(join(dir, 'a-phone.png')), [780, 1688]);
  });

  test('shot leaves an open page alone', { skip }, async () => {
    const page = await open('<input name="x">');
    await shoot(page.id);
    assert.equal((await fetch(page.url)).status, 200);
    await answer(page.url, { fields: { x: 'still here' } });
    const wait = await run('wait', page.id, '--timeout', '5');
    assert.equal(JSON.parse(wait.stdout).fields.x, 'still here');
  });

  const noClones = skip || (process.platform !== 'darwin' && 'only on macOS');
  test("shot leaves no copy of Chrome's app", { skip: noClones }, async () => {
    const temp = execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], {
      encoding: 'utf8',
    }).trim();
    const clones = join(temp, '../X/com.google.Chrome.code_sign_clone');
    const list = () => (existsSync(clones) ? readdirSync(clones) : []);
    const { id } = await make({ 'index.html': '<p>Hi</p>' });
    // Another Chrome may start meanwhile and make its own, so one clean try
    // is enough.
    let left: string[] = [];
    for (let i = 0; i < 3; i++) {
      const before = new Set(list());
      await shoot(id);
      left = list().filter((name) => !before.has(name));
      if (!left.length) break;
    }
    assert.deepEqual(left, []);
  });

  test('shot closes Chrome when interrupted', { skip }, async (t) => {
    const { id } = await make({ 'index.html': '<p>Hi</p>' });
    // Notes Chrome's pid and arguments, then becomes Chrome.
    const chrome = join(home, 'chrome');
    const notes = join(home, 'chrome.txt');
    writeFileSync(
      chrome,
      `#!/bin/sh\necho "$$ $*" > '${notes}'\nexec '${findChrome()}' "$@"\n`,
    );
    chmodSync(chrome, 0o755);
    const child = spawn(process.execPath, [cli, 'shot', id], {
      env: { ...env, CHROME_PATH: chrome },
      stdio: 'ignore',
    });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    let pid = 0;
    let profile = '';
    // Chrome writes this file once it's ready.
    while (!profile || !existsSync(join(profile, 'DevToolsActivePort'))) {
      assert.equal(child.exitCode, null, 'interrupted too late');
      await new Promise((resolve) => setTimeout(resolve, 10));
      const text = existsSync(notes) ? readFileSync(notes, 'utf8') : '';
      pid = Number.parseInt(text, 10);
      profile = /--user-data-dir=(\S+)/.exec(text)?.[1] ?? '';
    }
    pids.push(pid);
    t.after(() => rmSync(profile, { recursive: true, force: true }));
    child.kill('SIGTERM');
    assert.equal(await exited, 1);
    assert.equal(alive(pid), false);
    assert.equal(existsSync(profile), false);
  });

  test('shot needs an HTML file that exists', async () => {
    const { id } = await make({ 'index.html': '<p>Hi</p>' });
    const missing = await run('shot', id, 'nope.html');
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /nope\.html/);
    assert.match((await run('shot', id, '../page.json')).stderr, /page\.json/);
  });
});
