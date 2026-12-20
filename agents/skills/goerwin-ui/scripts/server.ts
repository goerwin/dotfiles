// One session's web server, started detached by `ui.ts start`:
// node server.ts <session-dir>. It serves the current round's page with the
// kit added, and saves the user's answers to that round's answers.json.
// Everything lives under /<token>/, so other local programs can't post.

import { existsSync, readFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { join } from 'node:path';
import {
  type Answers,
  currentRound,
  log,
  type Meta,
  readJson,
  roundDir,
  type Session,
  writeJson,
} from './sessions.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node server.ts <session-dir>');
  process.exit(1);
}
const session = readJson<Session>(join(dir, 'session.json'));
if (!session) {
  console.error(`no session.json in ${dir}`);
  process.exit(1);
}
const kitDir = join(import.meta.dirname, 'kit');
const base = `/${session.token}/`;
const maxBody = 1024 * 1024;
let lastActivity = Date.now();
let lastRound = currentRound(dir);

function state() {
  const round = currentRound(dir);
  const meta = round
    ? readJson<Meta>(join(roundDir(dir, round), 'meta.json'))
    : undefined;
  const answered =
    round > 0 && existsSync(join(roundDir(dir, round), 'answers.json'));
  return { round, mode: meta?.mode ?? 'wait', answered };
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`,
  );

// Adds the kit to the agent's page: into its <head> when it's a whole
// document, or around it when it's a fragment.
function render() {
  const now = state();
  const kit = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="dark">',
    '<link rel="stylesheet" href="_kit.css">',
    `<script>window.__UI = ${JSON.stringify(now)};</script>`,
    '<script src="_kit.js" defer></script>',
  ].join('\n');
  const page = now.round
    ? readFileSync(join(roundDir(dir, now.round), 'page.html'), 'utf8')
    : '<div class="ui-waiting"><p>Waiting for the agent…</p></div>';
  if (/<head[\s>]/i.test(page)) {
    return page.replace(/<head[^>]*>/i, (head) => `${head}\n${kit}`);
  }
  if (/<html[\s>]/i.test(page)) {
    return page.replace(
      /<html[^>]*>/i,
      (html) => `${html}\n<head>\n${kit}\n</head>`,
    );
  }
  return `<!doctype html>
<html lang="en">
<head>
<title>${escapeHtml(session?.title ?? 'goerwin-ui')}</title>
${kit}
</head>
<body>
<main class="ui-page">
${page}
</main>
</body>
</html>
`;
}

function send(res: ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

const sendJson = (res: ServerResponse, status: number, data: unknown) =>
  send(res, status, 'application/json', JSON.stringify(data));

function readBody(req: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBody) reject(new Error('body too large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function answer(req: IncomingMessage, res: ServerResponse) {
  let posted: { round?: unknown; fields?: unknown; comment?: unknown };
  try {
    posted = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON' });
  }
  const now = state();
  if (posted.round !== now.round || now.mode !== 'ask') {
    return sendJson(res, 409, { error: 'this page is no longer current' });
  }
  if (now.answered) {
    return sendJson(res, 409, { error: 'already answered' });
  }
  const fields =
    posted.fields && typeof posted.fields === 'object'
      ? (posted.fields as Record<string, unknown>)
      : {};
  const answers: Answers = {
    session: session?.id ?? '',
    round: now.round,
    submittedAt: new Date().toISOString(),
    fields,
    comment: typeof posted.comment === 'string' ? posted.comment : '',
  };
  writeJson(join(roundDir(dir, now.round), 'answers.json'), answers);
  lastActivity = Date.now();
  log(dir, `round ${now.round} answered`);
  sendJson(res, 200, { ok: true });
}

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path === base.slice(0, -1)) {
    res.writeHead(302, { location: base });
    return res.end();
  }
  if (!path.startsWith(base)) return send(res, 404, 'text/plain', 'not found');
  const route = path.slice(base.length);
  if (req.method === 'GET' && route === '') {
    lastActivity = Date.now();
    return send(res, 200, 'text/html; charset=utf-8', render());
  }
  if (req.method === 'GET' && (route === '_kit.css' || route === '_kit.js')) {
    const type = route.endsWith('.css') ? 'text/css' : 'text/javascript';
    return send(
      res,
      200,
      `${type}; charset=utf-8`,
      readFileSync(join(kitDir, route.slice(1)), 'utf8'),
    );
  }
  if (req.method === 'GET' && route === 'api/state')
    return sendJson(res, 200, state());
  if (req.method === 'POST' && route === 'api/answer') {
    answer(req, res).catch((error: Error) =>
      sendJson(res, 400, { error: error.message }),
    );
    return;
  }
  send(res, 404, 'text/plain', 'not found');
});

function stop(reason: string) {
  writeJson(join(dir, 'stopped.json'), {
    at: new Date().toISOString(),
    reason,
  });
  log(dir, `stopped: ${reason}`);
  server.close();
  process.exit(0);
}

process.on('SIGTERM', () => stop('stopped by ui.ts stop'));
process.on('SIGINT', () => stop('interrupted'));

// A new round counts as activity; page polls don't, so an open tab alone
// doesn't keep the server up forever.
setInterval(() => {
  const round = currentRound(dir);
  if (round !== lastRound) {
    lastRound = round;
    lastActivity = Date.now();
    log(dir, `round ${round} ${state().mode}`);
  }
  if (Date.now() - lastActivity > session.idleHours * 3_600_000) {
    stop(`idle for ${session.idleHours}h`);
  }
}, 1000).unref();

server.listen(0, session.host, () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://${session.urlHost}:${port}${base}`;
  writeJson(join(dir, 'server.json'), { pid: process.pid, port, url });
  log(dir, `listening on ${session.host}:${port}`);
});
