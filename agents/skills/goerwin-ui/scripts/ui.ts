// goerwin-ui: show the user a web page and wait for their answers.
// Run `node ui.ts --help` for usage.

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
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

const keepDays = 30;

const usage = `goerwin-ui: show the user a web page and wait for their answers

Usage:
  ui.ts new
      Make a page. Prints {"id", "dir"}: write index.html in dir, with any
      files it links (mockups, images, other pages). Also deletes pages
      older than ${keepDays} days.
  ui.ts open <id> [--view] [--title T] [--tailnet] [--no-open]
      Serve the page and open it in the browser. Prints {"id", "url"}.
      Run it again to reopen a stopped page: its answers move to
      answers-1.json (-2, …) and wait waits for new ones. If the page is
      still open, prints its URL.
      --view: nothing to answer (no Send button).
      --tailnet: serve on the Tailscale IP, for the user's other devices,
      and don't open a browser: give the user the URL.
  ui.ts wait <id> [--timeout 540]
      Wait until the user sends the page, then print the answers as JSON.
      --timeout is in seconds; 0 waits forever.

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

async function open(
  id: string | undefined,
  options: { title?: string; view: boolean; tailnet: boolean; open: boolean },
) {
  if (!id) throw new Exit('missing page id (run new first)');
  const dir = pageDir(id);
  const index = join(contentDir(id), 'index.html');
  if (!existsSync(dir)) throw new Exit(`no page ${id} (run new first)`);
  const before = readJson<Page>(join(dir, 'page.json'));
  if (before) {
    const running = readJson<Server>(join(dir, 'server.json'));
    if (
      running &&
      !existsSync(join(dir, 'stopped.json')) &&
      isAlive(running.pid)
    ) {
      return { id, url: running.url };
    }
  }
  if (!existsSync(index)) throw new Exit(`write the page to ${index} first`);
  if (!readFileSync(index, 'utf8').trim()) throw new Exit(`${index} is empty`);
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
    cwd: process.cwd(),
    createdAt: before?.createdAt ?? new Date().toISOString(),
    idleHours: 4,
  };
  writeJson(join(dir, 'page.json'), page);
  const logFile = openSync(join(dir, 'server.log'), 'a');
  const server = join(import.meta.dirname, 'server.ts');
  const child = spawn(process.execPath, [server, dir], {
    detached: true,
    stdio: ['ignore', logFile, logFile],
  });
  child.unref();
  for (let waited = 0; waited < 10_000; waited += 50) {
    const running = readJson<Server>(join(dir, 'server.json'));
    if (running) {
      if (options.open && !options.tailnet) {
        spawn('open', [running.url], { stdio: 'ignore', detached: true })
          .on('error', () => {})
          .unref();
      }
      return { id, url: running.url };
    }
    if (child.exitCode !== null) break;
    await sleep(50);
  }
  throw new Exit(`the server didn't start; see ${join(dir, 'server.log')}`);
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
      const cli = join(import.meta.dirname, 'ui.ts');
      throw new Exit(`no answer yet; run: node ${cli} wait ${id}`, 2);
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
      timeout: { type: 'string', default: '540' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, arg] = positionals;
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
