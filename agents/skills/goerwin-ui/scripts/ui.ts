// goerwin-ui: show the user web pages and wait for their answers.
// Run `node ui.ts --help` for usage.

import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type Answers,
  currentRound,
  ensureDir,
  type Meta,
  type Mode,
  newId,
  newToken,
  nextRound,
  readJson,
  roundDir,
  type Server,
  type Session,
  sessionDir,
  uiHome,
  writeJson,
} from './sessions.ts';

const usage = `goerwin-ui: show the user web pages and wait for their answers

Usage:
  ui.ts start [--title T] [--tailnet] [--no-open] [--idle-hours 4]
      Start a session's server and open it in the browser. Prints
      {"session", "url"}. With --tailnet, serves on the Tailscale IP and
      doesn't open a browser: give the user the URL.
  ui.ts ask <session> <page.html|-> [--timeout 540]
      Show the page as the session's next round, then wait for the answers
      and print them as JSON. The open tab switches to it by itself.
  ui.ts show <session> <page.html|->
      Show the page as the next round, without waiting (nothing to answer).
  ui.ts wait <session> [--timeout 540]
      Wait again for the current round's answers.
  ui.ts stop <session>
      Stop the session's server. Its pages and answers stay on disk.
  ui.ts list
      List sessions, newest first.

--timeout is in seconds; 0 waits forever.
Exit codes: 0 done, 1 error, 2 timed out with no answer yet (run wait again).
Sessions live in ${uiHome()}/sessions.`;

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

function loadSession(id: string | undefined) {
  if (!id) throw new Exit('missing session id');
  const dir = sessionDir(id);
  const session = readJson<Session>(join(dir, 'session.json'));
  if (!session) throw new Exit(`no session ${id}`);
  return { dir, session };
}

function running(dir: string) {
  const server = readJson<Server>(join(dir, 'server.json'));
  if (!server || existsSync(join(dir, 'stopped.json')) || !isAlive(server.pid))
    return undefined;
  return server;
}

function tailnetHosts() {
  try {
    const ip = execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8' })
      .split('\n')[0]
      ?.trim();
    if (!ip) throw new Error('no IP');
    let name = '';
    try {
      const status = JSON.parse(
        execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8' }),
      );
      name = String(status?.Self?.DNSName ?? '').replace(/\.$/, '');
    } catch {}
    return { host: ip, urlHost: name || ip };
  } catch {
    throw new Exit('Tailscale is not connected (tailscale ip -4 failed)');
  }
}

async function start(options: {
  title?: string;
  tailnet?: boolean;
  open?: boolean;
  idleHours: number;
}) {
  const id = newId();
  const dir = sessionDir(id);
  ensureDir(dir);
  const hosts = options.tailnet
    ? tailnetHosts()
    : { host: '127.0.0.1', urlHost: '127.0.0.1' };
  const session: Session = {
    id,
    title: options.title ?? 'goerwin-ui',
    token: newToken(),
    ...hosts,
    cwd: process.cwd(),
    createdAt: new Date().toISOString(),
    idleHours: options.idleHours,
  };
  writeJson(join(dir, 'session.json'), session);
  const logFile = openSync(join(dir, 'server.log'), 'a');
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, 'server.ts'), dir],
    {
      detached: true,
      stdio: ['ignore', logFile, logFile],
    },
  );
  child.unref();
  for (let waited = 0; waited < 10_000; waited += 50) {
    const server = readJson<Server>(join(dir, 'server.json'));
    if (server) {
      if (options.open && !options.tailnet) {
        spawn('open', [server.url], { stdio: 'ignore', detached: true })
          .on('error', () => {})
          .unref();
      }
      return { session: id, url: server.url };
    }
    if (child.exitCode !== null) break;
    await sleep(50);
  }
  throw new Exit(`the server didn't start; see ${join(dir, 'server.log')}`);
}

function readPage(file: string | undefined) {
  if (!file) throw new Exit('missing page file (or - for stdin)');
  const page = readFileSync(file === '-' ? 0 : file, 'utf8');
  if (!page.trim()) throw new Exit('the page is empty');
  return page;
}

function addRound(
  id: string | undefined,
  file: string | undefined,
  mode: Mode,
) {
  const { dir } = loadSession(id);
  if (!running(dir))
    throw new Exit(`session ${id}'s server isn't running; start a new session`);
  const page = readPage(file);
  const round = nextRound(dir);
  const folder = roundDir(dir, round);
  ensureDir(folder);
  writeFileSync(join(folder, 'page.html'), page);
  // meta.json last: the round counts once it exists.
  writeJson(join(folder, 'meta.json'), {
    round,
    mode,
    createdAt: new Date().toISOString(),
  } satisfies Meta);
  return round;
}

async function wait(id: string | undefined, timeoutSeconds: number) {
  const { dir } = loadSession(id);
  const round = currentRound(dir);
  const meta = round
    ? readJson<Meta>(join(roundDir(dir, round), 'meta.json'))
    : undefined;
  if (meta?.mode !== 'ask')
    throw new Exit('the current round asks nothing; nothing to wait for');
  const answersFile = join(roundDir(dir, round), 'answers.json');
  const deadline =
    timeoutSeconds > 0 ? Date.now() + timeoutSeconds * 1000 : Infinity;
  for (let tick = 0; ; tick++) {
    const answers = readJson<Answers>(answersFile);
    if (answers) return answers;
    if (currentRound(dir) !== round)
      throw new Exit(`round ${round} was replaced by a newer one`);
    if (tick % 8 === 0 && !running(dir))
      throw new Exit(`session ${id}'s server stopped`);
    if (Date.now() > deadline) {
      throw new Exit(
        `no answer yet; run: node ${join(import.meta.dirname, 'ui.ts')} wait ${id}`,
        2,
      );
    }
    await sleep(250);
  }
}

async function stop(id: string | undefined) {
  const { dir } = loadSession(id);
  const server = running(dir);
  if (!server)
    return { session: id, stopped: true, note: 'it was not running' };
  process.kill(server.pid, 'SIGTERM');
  for (let waited = 0; waited < 5000 && isAlive(server.pid); waited += 50)
    await sleep(50);
  return { session: id, stopped: !isAlive(server.pid) };
}

function list() {
  const root = join(uiHome(), 'sessions');
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .sort()
    .reverse()
    .flatMap((id) => {
      const dir = join(root, id);
      const session = readJson<Session>(join(dir, 'session.json'));
      if (!session) return [];
      const server = running(dir);
      return [
        {
          session: id,
          title: session.title,
          cwd: session.cwd,
          rounds: currentRound(dir),
          running: Boolean(server),
          url: server?.url,
        },
      ];
    });
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      tailnet: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      'idle-hours': { type: 'string', default: '4' },
      timeout: { type: 'string', default: '540' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, id, file] = positionals;
  const number = (name: 'timeout' | 'idle-hours') => {
    const value = Number(values[name]);
    if (!Number.isFinite(value) || value < 0)
      throw new Exit(`--${name} must be a number ≥ 0`);
    return value;
  };
  switch (command) {
    case 'start':
      return start({
        title: values.title,
        tailnet: values.tailnet,
        open: !values['no-open'],
        idleHours: number('idle-hours'),
      });
    case 'ask': {
      const timeout = number('timeout');
      addRound(id, file, 'ask');
      return wait(id, timeout);
    }
    case 'show':
      return { session: id, round: addRound(id, file, 'show') };
    case 'wait':
      return wait(id, number('timeout'));
    case 'stop':
      return stop(id);
    case 'list':
      return list();
    case undefined:
    case 'help':
      console.log(usage);
      return undefined;
    default:
      throw new Exit(`unknown command: ${command}\n\n${usage}`);
  }
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(usage);
} else {
  try {
    const result = await main(process.argv.slice(2));
    if (result !== undefined) console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    const exit =
      error instanceof Exit
        ? error
        : new Exit(String((error as Error)?.message ?? error));
    console.error(`goerwin-ui: ${exit.message}`);
    process.exitCode = exit.code;
  }
}
