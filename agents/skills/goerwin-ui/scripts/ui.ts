// goerwin-ui: show the user a web page and wait for their answers.
// Run `node ui.ts --help` for usage.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type Answers,
  ensureDir,
  newId,
  newToken,
  type Page,
  pageDir,
  readJson,
  type Server,
  uiHome,
  writeJson,
} from './pages.ts';

const usage = `goerwin-ui: show the user a web page and wait for their answers

Usage:
  ui.ts open <page.html|-> [--view] [--title T] [--tailnet] [--no-open]
      Serve the page and open it in the browser. Prints {"id", "url"}.
      Files in the page's folder are served too, so it can link them by
      relative path (mockups, images). Not with - (stdin).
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

function readInput(file: string | undefined) {
  if (!file) throw new Exit('missing page file (or - for stdin)');
  const html = readFileSync(file === '-' ? 0 : file, 'utf8');
  if (!html.trim()) throw new Exit('the page is empty');
  return html;
}

async function open(
  file: string | undefined,
  options: { title?: string; view: boolean; tailnet: boolean; open: boolean },
) {
  const html = readInput(file);
  const id = newId();
  const dir = pageDir(id);
  ensureDir(dir);
  const hosts = options.tailnet
    ? tailnetHosts()
    : { host: '127.0.0.1', urlHost: '127.0.0.1' };
  const page: Page = {
    id,
    title: options.title ?? 'goerwin-ui',
    view: options.view,
    token: newToken(),
    ...hosts,
    cwd: process.cwd(),
    files: file && file !== '-' ? dirname(resolve(file)) : undefined,
    createdAt: new Date().toISOString(),
    idleHours: 4,
  };
  writeFileSync(join(dir, 'page.html'), html);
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
