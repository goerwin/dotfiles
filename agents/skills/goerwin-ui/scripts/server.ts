// One page's web server, started detached by `ui.ts open`:
// node server.ts <page-dir>. It serves page/index.html with the kit added
// and page/'s other files as they are, reloads open tabs when those files
// change, saves the user's answers to answers.json, then stops. Everything
// lives under /<token>/, so other local programs can't read or post.

import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  watch,
} from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { type Answers, log, type Page, readJson, writeJson } from './pages.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node server.ts <page-dir>');
  process.exit(1);
}
function loadPage(path: string): Page {
  const page = readJson<Page>(join(path, 'page.json'));
  if (page) return page;
  console.error(`no page.json in ${path}`);
  process.exit(1);
}
const page = loadPage(dir);
const root = resolve(dir, 'page');
const kitDir = join(import.meta.dirname, 'kit');
const answersFile = join(dir, 'answers.json');
const base = `/${page.token}/`;
const maxBody = 1024 * 1024;
let lastActivity = Date.now();

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

// A file from page/, or undefined. Nothing outside it, and no dotfiles or
// dot folders.
function pageFile(route: string) {
  let relative: string;
  try {
    relative = decodeURIComponent(route);
  } catch {
    return undefined;
  }
  if (relative.split(/[/\\]/).some((part) => part.startsWith('.'))) {
    return undefined;
  }
  const file = resolve(root, relative);
  if (!file.startsWith(root + sep)) return undefined;
  try {
    return statSync(file).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`,
  );

// Adds the kit to the agent's page: into its <head> when it's a whole
// document, or around it when it's a fragment.
function render() {
  const settings = {
    view: page.view,
    answered: existsSync(answersFile),
    version: version(),
  };
  const kit = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="dark">',
    '<link rel="stylesheet" href="_kit.css">',
    `<script>window.__UI = ${JSON.stringify(settings)};</script>`,
    // Blocks rendering, so the page never shows before the kit lays it out.
    '<script src="_kit.js" defer blocking="render"></script>',
  ].join('\n');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (head) => `${head}\n${kit}`);
  }
  if (/<html[\s>]/i.test(html)) {
    return html.replace(
      /<html[^>]*>/i,
      (tag) => `${tag}\n<head>\n${kit}\n</head>`,
    );
  }
  return `<!doctype html>
<html lang="en">
<head>
<title>${escapeHtml(page.title)}</title>
${kit}
</head>
<body>
<main class="ui-page">
${html}
</main>
</body>
</html>
`;
}

// Hot reload: each open tab listens on _events, and reloads when the version
// it was served isn't the current one.
const tabs = new Set<ServerResponse>();

// Changes whenever a file in page/ does. Dotfiles aren't served, so they
// don't count.
function version() {
  const hash = createHash('sha1');
  const names = readdirSync(root, { recursive: true, encoding: 'utf8' });
  for (const name of names.sort()) {
    if (name.split(sep).some((part) => part.startsWith('.'))) continue;
    const stat = statSync(join(root, name), { throwIfNoEntry: false });
    if (stat?.isFile()) hash.update(`${name}:${stat.mtimeMs}:${stat.size}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}

// False while index.html is missing or half written.
function hasPage() {
  try {
    return readFileSync(join(root, 'index.html'), 'utf8').trim() !== '';
  } catch {
    return false;
  }
}

function listen(res: ServerResponse) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
  });
  tabs.add(res);
  res.on('close', () => tabs.delete(res));
  if (hasPage()) res.write(`data: ${version()}\n\n`);
}

// Waits for the writes to settle, so one edit gives one reload.
let settled: NodeJS.Timeout | undefined;
watch(root, { recursive: true }, () => {
  clearTimeout(settled);
  settled = setTimeout(() => {
    if (!hasPage()) return;
    const event = `data: ${version()}\n\n`;
    for (const tab of tabs) tab.write(event);
  }, 100);
}).on('error', (error) => log(dir, `hot reload stopped: ${error.message}`));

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

function stop(reason: string) {
  writeJson(join(dir, 'stopped.json'), {
    at: new Date().toISOString(),
    reason,
  });
  log(dir, `stopped: ${reason}`);
  process.exit(0);
}

async function answer(req: IncomingMessage, res: ServerResponse) {
  let posted: { fields?: unknown; comment?: unknown };
  try {
    posted = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON' });
  }
  if (page.view) {
    return sendJson(res, 409, { error: 'this page asks nothing' });
  }
  if (existsSync(answersFile)) {
    return sendJson(res, 409, { error: 'already answered' });
  }
  const fields =
    posted.fields && typeof posted.fields === 'object'
      ? (posted.fields as Record<string, unknown>)
      : {};
  const answers: Answers = {
    id: page.id,
    submittedAt: new Date().toISOString(),
    fields,
    comment: typeof posted.comment === 'string' ? posted.comment : '',
  };
  writeJson(answersFile, answers);
  log(dir, 'answered');
  // The page is done once answered: reply, then stop.
  res.on('finish', () => setTimeout(() => stop('answered'), 200));
  sendJson(res, 200, { ok: true });
}

function handle(req: IncomingMessage, res: ServerResponse) {
  lastActivity = Date.now();
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path === base.slice(0, -1)) {
    res.writeHead(302, { location: base });
    return res.end();
  }
  if (!path.startsWith(base)) return send(res, 404, 'text/plain', 'not found');
  const route = path.slice(base.length);
  if (req.method === 'GET' && route === '_events') return listen(res);
  if (req.method === 'GET' && route === '') {
    if (!hasPage()) return send(res, 503, 'text/plain', 'no index.html yet');
    return send(res, 200, 'text/html; charset=utf-8', render());
  }
  if (req.method === 'GET' && (route === '_kit.css' || route === '_kit.js')) {
    const type = route.endsWith('.css') ? 'text/css' : 'text/javascript';
    const file = join(kitDir, route.slice(1));
    return send(res, 200, `${type}; charset=utf-8`, readFileSync(file, 'utf8'));
  }
  if (req.method === 'POST' && route === 'api/share') {
    share(req, res).catch((error: Error) =>
      sendJson(res, 400, { error: error.message }),
    );
    return;
  }
  if (req.method === 'POST' && route === 'api/answer') {
    answer(req, res).catch((error: Error) =>
      sendJson(res, 400, { error: error.message }),
    );
    return;
  }
  const file = req.method === 'GET' ? pageFile(route) : undefined;
  if (file) {
    const type =
      types[extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    return res.end(readFileSync(file));
  }
  send(res, 404, 'text/plain', 'not found');
}

process.on('SIGTERM', () => stop('terminated'));
process.on('SIGINT', () => stop('interrupted'));

setInterval(() => {
  if (Date.now() - lastActivity > page.idleHours * 3_600_000) {
    stop(`idle for ${page.idleHours}h`);
  }
}, 60_000).unref();

// Listens on page.host, and makes that address the page's URL.
async function start() {
  const server = createServer(handle).listen(0, page.host);
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://${page.urlHost}:${port}${base}`;
  writeJson(join(dir, 'server.json'), { pid: process.pid, port, url });
  log(dir, `listening on ${page.host}:${port}`);
  return url;
}

// The user moved to another device while the page is open: also listens on
// the tailnet. The first address stays, so the tab they left keeps working.
// Only for ui.ts open, which runs on this computer.
async function share(req: IncomingMessage, res: ServerResponse) {
  if (req.socket.remoteAddress !== '127.0.0.1') {
    return sendJson(res, 403, { error: 'only from this computer' });
  }
  const { host, urlHost } = JSON.parse(await readBody(req)) as Page;
  const before = { ...page };
  Object.assign(page, { host, urlHost, tailnet: true });
  try {
    const url = await start();
    writeJson(join(dir, 'page.json'), page);
    sendJson(res, 200, { url });
  } catch (error) {
    Object.assign(page, before);
    throw error;
  }
}

await start();
