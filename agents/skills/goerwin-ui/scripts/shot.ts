// Takes pictures of pages with a headless Chrome of its own, through its
// debugging protocol, and lists what's broken on them. Chrome's --screenshot
// flag isn't enough: it can wait forever on a page's hot reload connection.

import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export type Shot = {
  url: string;
  // Where the PNG goes.
  path: string;
  // The page's name in the problems, and the window's when it has a few.
  name: string;
  size: string;
  width: number;
  height: number;
  scale: number;
  mobile: boolean;
  // The whole page, or only what fits in the window.
  full: boolean;
};

const loadTimeout = 10_000;
// Chrome can't take a picture taller than 16384 pixels.
const maxHeight = 12_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Unlike sleep, doesn't keep the script running once the pictures are done.
const timeout = (ms: number) =>
  new Promise<false>((resolve) => setTimeout(resolve, ms, false).unref());

export function findChrome() {
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chrome'];
  return [
    process.env.CHROME_PATH ?? '',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .flatMap((dir) => names.map((name) => join(dir, name))),
  ].find((path) => path && existsSync(path));
}

// The address of Chrome's debugging server, which it prints when it's ready.
function debugOrigin(chrome: ChildProcess) {
  return new Promise<string>((resolve, reject) => {
    let output = '';
    const fail = (why: string) =>
      reject(new Error(`Chrome didn't start (${why}): ${output.slice(-500)}`));
    const timer = setTimeout(() => fail('timed out'), 20_000).unref();
    chrome.stderr?.on('data', (chunk) => {
      output += chunk;
      const host = /ws:\/\/([^/\s]+)\/\S+\s/.exec(output)?.[1];
      if (!host) return;
      clearTimeout(timer);
      resolve(`http://${host}`);
    });
    chrome.on('error', (error) => fail(error.message));
    chrome.on('exit', (code) => fail(`exit code ${code}`));
  });
}

type Message = {
  id?: number;
  method?: string;
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's protocol has no types here
  params?: any;
  // biome-ignore lint/suspicious/noExplicitAny: Chrome's protocol has no types here
  result?: any;
  error?: { message: string };
};

async function openTab(origin: string, onEvent: (message: Message) => void) {
  const response = await fetch(`${origin}/json/new?about:blank`, {
    method: 'PUT',
  });
  const { webSocketDebuggerUrl } = (await response.json()) as {
    webSocketDebuggerUrl: string;
  };
  const socket = new WebSocket(webSocketDebuggerUrl);
  const waiting = new Map<number, (message: Message) => void>();
  let lastId = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data)) as Message;
    if (message.id === undefined) return onEvent(message);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () =>
      reject(new Error("can't connect to Chrome")),
    );
  });
  return async (method: string, params = {}) => {
    const id = ++lastId;
    const reply = new Promise<Message>((resolve, reject) => {
      waiting.set(id, resolve);
      setTimeout(
        () => reject(new Error(`Chrome didn't answer ${method}`)),
        30_000,
      ).unref();
    });
    socket.send(JSON.stringify({ id, method, params }));
    const { result, error } = await reply;
    if (error) throw new Error(`${method}: ${error.message}`);
    return result;
  };
}

async function take(origin: string, shot: Shot, problems: Set<string>) {
  const { name, width, height } = shot;
  let loaded = () => {};
  const load = new Promise<boolean>((resolve) => {
    loaded = () => resolve(true);
  });
  const urls = new Map<string, string>();
  const send = await openTab(origin, ({ method, params }) => {
    if (method === 'Page.loadEventFired') loaded();
    // An alert would block the page until someone closes it.
    if (method === 'Page.javascriptDialogOpening') {
      send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
    if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      const error = String(exception?.description ?? text);
      problems.add(`${name}: script error: ${error.split('\n')[0]}`);
    }
    if (method === 'Network.requestWillBeSent') {
      urls.set(params.requestId, params.request.url);
    }
    if (method === 'Network.responseReceived') {
      const { status, url } = params.response;
      if (status >= 400 && !url.endsWith('/favicon.ico')) {
        problems.add(`${name}: ${status} for ${url}`);
      }
    }
    if (method === 'Network.loadingFailed' && !params.canceled) {
      const url = urls.get(params.requestId);
      problems.add(`${name}: couldn't load ${url}: ${params.errorText}`);
    }
  });
  for (const domain of ['Page', 'Runtime', 'Network']) {
    await send(`${domain}.enable`);
  }
  const resize = (tall: number) =>
    send('Emulation.setDeviceMetricsOverride', {
      width,
      height: tall,
      deviceScaleFactor: shot.scale,
      mobile: shot.mobile,
    });
  await resize(height);
  await send('Page.navigate', { url: shot.url });
  const done = await Promise.race([load, timeout(loadTimeout)]);
  if (!done) {
    problems.add(`${name}: still loading after ${loadTimeout / 1000}s`);
  }
  // Lets fonts, scripts and transitions settle.
  await sleep(500);
  const { result } = await send('Runtime.evaluate', {
    expression: `(({ scrollWidth, scrollHeight }) =>
      [scrollWidth, scrollHeight])(document.documentElement)`,
    returnByValue: true,
  });
  const [pageWidth, pageHeight] = result.value as [number, number];
  // Against the window's width, not innerWidth: a phone zooms out to fit what
  // overflows, and innerWidth grows with it.
  if (pageWidth > width) {
    problems.add(
      `${shot.size || name}: scrolls sideways by ${pageWidth - width}px`,
    );
  }
  let tall = height;
  if (shot.full && pageHeight > height) {
    // A window as tall as the page keeps the Send bar at its end, instead of
    // over the questions in the middle.
    tall = Math.min(pageHeight, maxHeight);
    if (pageHeight > maxHeight) {
      problems.add(
        `${shot.size || name}: ${pageHeight}px tall, picture cut off at ${maxHeight}px`,
      );
    }
    await resize(tall);
    await sleep(200);
  }
  const { data } = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width, height: tall, scale: 1 },
  });
  writeFileSync(shot.path, Buffer.from(data, 'base64'));
}

// Takes the shots at once, one tab each. Returns the problems found.
export async function takeShots(shots: Shot[]) {
  const path = findChrome();
  if (!path) throw new Error("can't find Chrome; set CHROME_PATH to it");
  // A profile of its own: Chrome won't share one with another Chrome.
  const profile = mkdtempSync(join(tmpdir(), 'goerwin-ui-chrome-'));
  const chrome = spawn(
    path,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--hide-scrollbars',
      // Chrome copies its whole app on macOS, and leaves the copy when killed.
      '--disable-features=MacAppCodeSignClone',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const closed = new Promise((resolve) => {
    chrome.on('close', resolve);
    chrome.on('error', resolve);
  });
  // Fails instead of exiting on the spot, so the cleanup below still runs.
  const interrupted = new Promise<never>((_, reject) => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.once(signal, () => reject(new Error(`stopped by ${signal}`)));
    }
  });
  const problems = new Set<string>();
  const takeAll = async () => {
    const origin = await debugOrigin(chrome);
    await Promise.all(shots.map((shot) => take(origin, shot, problems)));
  };
  try {
    await Promise.race([takeAll(), interrupted]);
    return [...problems];
  } finally {
    chrome.kill();
    await Promise.race([closed, timeout(5000)]);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
