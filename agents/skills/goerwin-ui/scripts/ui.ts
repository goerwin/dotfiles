// goerwin-ui: show the user a web page and wait for their answers.
// Run `node ui.ts --help` for usage.

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type Answers,
  contentDir,
  ensureDir,
  log,
  newId,
  newToken,
  type Page,
  pageDir,
  readJson,
  type Server,
  uiHome,
  writeJson,
} from './pages.ts';
import { type Shot, takeShots } from './shot.ts';

const keepDays = 30;
// Just under the longest a Claude Code background command can run, 2 hours.
const backgroundTimeout = 7000;

const usage = `goerwin-ui: show the user a web page and wait for their answers

Usage:
  ui.ts new
      Make a page. Prints {"id", "dir"}: write index.html in dir, with any
      files it links (mockups, images, other pages). Also deletes pages
      older than ${keepDays} days.
  ui.ts open <id> [--view] [--title T] [--tailnet] [--no-open]
      Serve the page and open it in the browser. Prints {"id", "url"}, and
      in "next" what to do now.
      Run it again to reopen a stopped page: its answers move to
      answers-1.json (-2, …) and wait waits for new ones. If the page is
      still open, prints its URL; with --tailnet, one for the user's other
      devices, and the tab already open keeps working.
      --view: nothing to answer (no Send button).
      --tailnet: serve on the Tailscale IP, for the user's other devices,
      and don't open a browser: end your turn with the URL, and wait in the
      background.
  ui.ts wait <id> [--timeout 540]
      Wait until the user sends the page, then print the answers as JSON.
      --timeout is in seconds; 0 waits forever.
  ui.ts shot <id> [--view]
      Take pictures of the page on a computer and a phone, open or not.
      Prints {"shots", "problems"}: the PNGs to look at, and any broken
      files, script errors or sideways scrolling.
  ui.ts shot <id> <file.html>... [--phone]
      Take a picture of each mockup's first screen, saved next to it to use
      in the page: mockup-a.html gives mockup-a.png, or mockup-a-phone.png
      at a phone's size with --phone.
      Both need Chrome; set CHROME_PATH if it isn't found.

Exit codes: 0 done, 1 error, 2 timed out with no answer yet (run wait again).
Pages, answers and logs are kept in ${uiHome()}/<id>/.`;

class Exit extends Error {
  code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function tailnetHosts() {
  const run = (...args: string[]) =>
    execFileSync('tailscale', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  let ip = '';
  try {
    ip = run('ip', '-4').split('\n')[0]?.trim() ?? '';
  } catch {}
  if (!ip)
    throw new Exit('Tailscale is not connected (tailscale ip -4 failed)');
  let name = '';
  try {
    const status = JSON.parse(run('status', '--json'));
    name = String(status?.Self?.DNSName ?? '').replace(/\.$/, '');
  } catch {}
  return { host: ip, urlHost: name || ip };
}

// Deletes pages older than keepDays, unless their server still runs.
function prune(now = Date.now()) {
  for (const name of readdirSync(uiHome())) {
    const match =
      /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[0-9a-f]+$/.exec(name);
    if (!match) continue;
    const [, y, mo, d, h, mi, se] = match.map(Number);
    const created = new Date(y, mo - 1, d, h, mi, se).getTime();
    if (now - created < keepDays * 86_400_000) continue;
    const dir = join(uiHome(), name);
    const server = readJson<Server>(join(dir, 'server.json'));
    const running =
      server && !existsSync(join(dir, 'stopped.json')) && isAlive(server.pid);
    if (!running) rmSync(dir, { recursive: true, force: true });
  }
}

function create() {
  ensureDir(uiHome());
  prune();
  const id = newId();
  ensureDir(contentDir(id));
  return { id, dir: contentDir(id) };
}

// Before a reopen: keeps the last answers as answers-<n>.json, and clears
// what the stopped server left, so open and wait see only the new one.
function reset(dir: string) {
  const answers = join(dir, 'answers.json');
  if (existsSync(answers)) {
    let n = 1;
    while (existsSync(join(dir, `answers-${n}.json`))) n++;
    renameSync(answers, join(dir, `answers-${n}.json`));
  }
  rmSync(join(dir, 'server.json'), { force: true });
  rmSync(join(dir, 'stopped.json'), { force: true });
  log(dir, 'reopened');
}

function checkIndex(id: string) {
  const index = join(contentDir(id), 'index.html');
  if (!existsSync(index)) throw new Exit(`write the page to ${index} first`);
  if (!readFileSync(index, 'utf8').trim()) throw new Exit(`${index} is empty`);
}

// Starts the page's server and waits until it listens.
async function startServer(dir: string) {
  const logFile = openSync(join(dir, 'server.log'), 'a');
  const script = join(import.meta.dirname, 'server.ts');
  const child = spawn(process.execPath, [script, dir], {
    detached: true,
    stdio: ['ignore', logFile, logFile],
  });
  child.unref();
  for (let waited = 0; waited < 10_000; waited += 50) {
    const running = readJson<Server>(join(dir, 'server.json'));
    if (running) return { url: running.url, child };
    if (child.exitCode !== null) break;
    await sleep(50);
  }
  throw new Exit(`the server didn't start; see ${join(dir, 'server.log')}`);
}

const waitCommand = (id: string) =>
  `node ${join(import.meta.dirname, 'ui.ts')} wait ${id}`;

// What open prints. On another device the user can't see the page until they
// get its link, and agents tend to go straight to a wait that blocks them. A
// turn always ends with a message, so the link goes there.
function opened(page: Page, url: string) {
  const link = `end your turn with this link and one line on what's on the page: ${url}`;
  const wait = waitCommand(page.id);
  let next: string | undefined;
  if (page.tailnet && page.view) {
    next = `Now ${link}`;
  } else if (page.tailnet) {
    next = `Run ${wait} --timeout ${backgroundTimeout} in the background, not blocking. Then ${link} (they can't open the page until your turn ends)`;
  } else if (!page.view) {
    next = `Tell the user in one line what's on the page, then run ${wait}`;
  }
  return { id: page.id, url, next };
}

// Gives an open page a link for the user's other devices.
async function share(page: Page, localUrl: string) {
  const hosts = tailnetHosts();
  const response = await fetch(`${localUrl}api/share`, {
    method: 'POST',
    body: JSON.stringify(hosts),
  });
  const { url, error } = (await response.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };
  if (!url) {
    throw new Exit(`couldn't share the open page: ${error ?? response.status}`);
  }
  return opened({ ...page, tailnet: true }, url);
}

async function open(
  id: string | undefined,
  options: { title?: string; view: boolean; tailnet: boolean; open: boolean },
) {
  if (!id) throw new Exit('missing page id (run new first)');
  const dir = pageDir(id);
  if (!existsSync(dir)) throw new Exit(`no page ${id} (run new first)`);
  const before = readJson<Page>(join(dir, 'page.json'));
  if (before) {
    const running = readJson<Server>(join(dir, 'server.json'));
    if (
      running &&
      !existsSync(join(dir, 'stopped.json')) &&
      isAlive(running.pid)
    ) {
      if (!options.tailnet || before.tailnet)
        return opened(before, running.url);
      return share(before, running.url);
    }
  }
  checkIndex(id);
  const hosts = options.tailnet
    ? tailnetHosts()
    : { host: '127.0.0.1', urlHost: '127.0.0.1' };
  if (before) reset(dir);
  const page: Page = {
    id,
    title: options.title ?? before?.title ?? 'goerwin-ui',
    view: options.view,
    token: newToken(),
    ...hosts,
    tailnet: options.tailnet,
    cwd: process.cwd(),
    createdAt: before?.createdAt ?? new Date().toISOString(),
    idleHours: 4,
  };
  writeJson(join(dir, 'page.json'), page);
  const { url } = await startServer(dir);
  if (options.open && !options.tailnet) {
    spawn('open', [url], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  }
  return opened(page, url);
}

// Pictures of the page, or of mockups in its folder. They come from a server
// of their own, so the user's open page and its answers are left alone.
async function shot(
  id: string | undefined,
  files: string[],
  options: { view: boolean; phone: boolean },
) {
  if (!id) throw new Exit('missing page id (run new first)');
  const dir = pageDir(id);
  const content = contentDir(id);
  if (!existsSync(dir)) throw new Exit(`no page ${id} (run new first)`);
  for (const file of files) {
    const path = resolve(content, file);
    const inside = path.startsWith(content + sep) && existsSync(path);
    if (!inside || !/\.html?$/i.test(file)) {
      throw new Exit(`${file} is not an HTML file in ${content}`);
    }
  }
  if (!files.length) checkIndex(id);

  const temp = mkdtempSync(join(tmpdir(), 'goerwin-ui-shot-'));
  symlinkSync(content, join(temp, 'page'));
  const page: Page = {
    id,
    title: id,
    view: readJson<Page>(join(dir, 'page.json'))?.view ?? options.view,
    token: newToken(),
    host: '127.0.0.1',
    urlHost: '127.0.0.1',
    tailnet: false,
    cwd: process.cwd(),
    createdAt: new Date().toISOString(),
    idleHours: 1,
  };
  writeJson(join(temp, 'page.json'), page);
  const { url, child } = await startServer(temp);
  const computer = { width: 1440, height: 900, scale: 1, mobile: false };
  const phone = { width: 390, height: 844, scale: 1, mobile: true };
  let shots: Shot[];
  if (files.length) {
    // Twice a phone's size, and a computer's shrunk to fit: both look sharp
    // in an option.
    const size = options.phone
      ? { ...phone, scale: 2 }
      : { ...computer, width: 1280, height: 800 };
    const ending = options.phone ? '-phone.png' : '.png';
    shots = files.map((name) => ({
      ...size,
      name,
      size: '',
      url: new URL(name, url).href,
      path: resolve(content, name.replace(/\.html?$/i, ending)),
      full: false,
    }));
  } else {
    const shotsDir = join(dir, 'shots');
    mkdirSync(shotsDir, { recursive: true });
    shots = Object.entries({ computer, phone }).map(([size, window]) => ({
      ...window,
      name: 'index.html',
      size,
      url,
      path: join(shotsDir, `${size}.png`),
      full: true,
    }));
  }
  try {
    const problems = await takeShots(shots);
    return { shots: shots.map(({ path }) => path), problems };
  } finally {
    const exited = new Promise((resolve) => child.on('exit', resolve));
    child.ref();
    child.kill();
    await Promise.race([exited, sleep(2000)]);
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function wait(id: string | undefined, timeoutSeconds: number) {
  if (!id) throw new Exit('missing page id');
  const dir = pageDir(id);
  const page = readJson<Page>(join(dir, 'page.json'));
  if (!page) throw new Exit(`no page ${id}`);
  if (page.view) throw new Exit('this page asks nothing; nothing to wait for');
  const deadline =
    timeoutSeconds > 0 ? Date.now() + timeoutSeconds * 1000 : Infinity;
  for (let tick = 0; ; tick++) {
    const answers = readJson<Answers>(join(dir, 'answers.json'));
    if (answers) return answers;
    if (tick % 8 === 0) {
      const server = readJson<Server>(join(dir, 'server.json'));
      if (
        existsSync(join(dir, 'stopped.json')) ||
        (server && !isAlive(server.pid))
      ) {
        throw new Exit(`page ${id}'s server stopped before the user answered`);
      }
    }
    if (Date.now() > deadline) {
      throw new Exit(`no answer yet; run: ${waitCommand(id)}`, 2);
    }
    await sleep(250);
  }
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      view: { type: 'boolean', default: false },
      tailnet: { type: 'boolean', default: false },
      'no-open': { type: 'boolean', default: false },
      phone: { type: 'boolean', default: false },
      timeout: { type: 'string', default: '540' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, arg, ...rest] = positionals;
  if (values.help || command === undefined || command === 'help') {
    console.log(usage);
    return undefined;
  }
  switch (command) {
    case 'new':
      return create();
    case 'open':
      return open(arg, {
        title: values.title,
        view: values.view,
        tailnet: values.tailnet,
        open: !values['no-open'],
      });
    case 'shot':
      return shot(arg, rest, { view: values.view, phone: values.phone });
    case 'wait': {
      const timeout = Number(values.timeout);
      if (!Number.isFinite(timeout) || timeout < 0) {
        throw new Exit('--timeout must be a number of seconds ≥ 0');
      }
      return wait(arg, timeout);
    }
    default:
      throw new Exit(`unknown command: ${command}\n\n${usage}`);
  }
}

try {
  const result = await main(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  const exit =
    error instanceof Exit
      ? error
      : new Exit(error instanceof Error ? error.message : String(error));
  console.error(`goerwin-ui: ${exit.message}`);
  process.exitCode = exit.code;
}
