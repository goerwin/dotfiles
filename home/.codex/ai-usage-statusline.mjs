// Render the Codex context and AI budgets as a local MCP status line.

import { execFile, execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const URI = 'ui://ai-usage-statusline/footer';
const STATE_KEY = 'com.openai/codex-statusline-state';
const TOOL = {
  name: 'statusline',
  title: 'AI usage',
  description:
    'Show the current Codex context and GoCode and Grok Build budgets.',
  inputSchema: { type: 'object', properties: {} },
  _meta: {
    'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: URI }] },
  },
};
const PROVIDERS = [
  { name: 'GoCode', provider: 'gocode', shellOptions: ['-f'], timeout: 20 },
  { name: 'Grok Build', provider: 'cursor', shellOptions: [], timeout: 12 },
];
const HOME = homedir();
const QUERY = join(HOME, '.local/bin/ai-budget');
// The query's exit code for a provider without credentials, which is hidden.
const NOT_SET_UP = 78;
const REFRESH_MS = 60_000;
const NOT_SET_UP_REFRESH_MS = 30 * 60_000;
// Budget colors from Herdr's Graphite theme.
const HERDR_COLORS = {
  dim: '#696a6d',
  foreground: '#eeeeef',
  done: '#76a8ff',
  working: '#e5c07b',
  blocked: '#f0705f',
};

function queryBudget({ provider, shellOptions, timeout }) {
  const env = {
    ...process.env,
    PATH: `${process.env.PATH || '/usr/bin:/bin'}:/opt/homebrew/bin:/usr/local/bin`,
  };
  return new Promise((resolve) => {
    const child = execFile(
      '/bin/zsh',
      [...shellOptions, QUERY, provider],
      { env, timeout: timeout * 1000 },
      (error, stdout) => {
        if (error) {
          resolve(error.code === NOT_SET_UP ? NOT_SET_UP : null);
          return;
        }
        try {
          const { spend, max_budget: limit } = JSON.parse(stdout);
          const valid =
            Number.isFinite(spend) &&
            (limit === null || Number.isFinite(limit));
          resolve(valid ? { spend, limit } : null);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin.end();
  });
}

class Budgets {
  refreshAt = new Map();
  pending = new Set();
  values = new Map();

  read() {
    const now = Date.now();
    for (const entry of PROVIDERS) {
      const { name } = entry;
      if (this.pending.has(name) || now < (this.refreshAt.get(name) ?? 0)) {
        continue;
      }
      this.refreshAt.set(name, now + REFRESH_MS);
      this.pending.add(name);
      queryBudget(entry).then((value) => {
        this.values.set(name, value);
        this.pending.delete(name);
        if (value === NOT_SET_UP) {
          this.refreshAt.set(name, Date.now() + NOT_SET_UP_REFRESH_MS);
        }
      });
    }
    return this.values;
  }
}

function gitBranch(cwd) {
  try {
    return execFileSync(
      'git',
      ['-C', cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 200 },
    ).trim();
  } catch {
    return '';
  }
}

const text = (value, color) => ({
  type: 'text',
  props: { color },
  children: [value],
});

function percentColor(percent) {
  if (percent >= 90) return HERDR_COLORS.blocked;
  if (percent >= 70) return HERDR_COLORS.working;
  return HERDR_COLORS.done;
}

function timeLeft(resetsAt) {
  const seconds = Math.trunc(resetsAt - Date.now() / 1000);
  if (seconds <= 0) return null;
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}d${hours}h`;
  return hours ? `${hours}h${minutes}m` : `${minutes}m`;
}

// Plan limits, e.g. "5h:34% (2h10m) · wk:12% (3d4h)", like the Claude Code status line.
function limitLabels(account) {
  const snapshots = account.rate_limits || [];
  const snapshot =
    snapshots.find((s) => s.limit_id === 'codex') || snapshots[0] || {};
  const labels = [];
  for (const window of [snapshot.primary_limit, snapshot.secondary_limit]) {
    if (!window) continue;
    const minutes = window.window_minutes;
    const name =
      { 300: '5h', 10080: 'wk' }[minutes] ||
      `${Math.round((minutes || 0) / 60)}h`;
    const percent = Math.floor(window.used_percent + 0.5);
    let value = `:${percent}%`;
    const left = window.resets_at && timeLeft(window.resets_at);
    if (left) value += ` (${left})`;
    labels.push({
      type: 'text',
      children: [
        text(name, HERDR_COLORS.foreground),
        text(value, percentColor(percent)),
      ],
    });
  }
  return labels;
}

function budgetLabel(name, values) {
  const { dim } = HERDR_COLORS;
  if (!values.has(name)) return text(`${name} checking…`, dim);
  const budget = values.get(name);
  if (budget === null) return text(`${name} unavailable`, dim);

  const { spend, limit } = budget;
  const amount = String(Number(spend.toFixed(2)));
  const percent =
    limit && limit > 0 ? Math.floor((spend / limit) * 100 + 0.5) : null;
  const [percentage, color] =
    percent === null ? ['—', dim] : [`${percent}%`, percentColor(percent)];
  return {
    type: 'text',
    children: [
      text(`${name} `, dim),
      {
        type: 'bold',
        children: [
          text(`$${amount}`, HERDR_COLORS.foreground),
          text(':', dim),
          text(percentage, color),
        ],
      },
    ],
  };
}

function contextWindow(size) {
  for (const [scale, suffix] of [
    [1_000_000, 'M'],
    [1_000, 'K'],
  ]) {
    if (size >= scale) {
      const compact = (size / scale).toFixed(1).replace(/\.0$/, '');
      return `${compact}${suffix} window`;
    }
  }
  return `${size} window`;
}

function footer(state, budgets) {
  const thread = state.thread || {};
  const model = thread.model || {};
  const cwd = thread.workspace?.cwd;
  const context = thread.usage?.context || {};
  let modelLabel = model.display_name || 'Codex';
  if (model.reasoning_level) modelLabel += ` ${model.reasoning_level}`;

  const first = [text(modelLabel, 'status-model')];
  if (cwd) {
    const displayPath =
      cwd === HOME || cwd.startsWith(`${HOME}/`)
        ? `~${cwd.slice(HOME.length)}`
        : cwd;
    first.push(text(displayPath, 'status-path'));
    const branch = gitBranch(cwd);
    if (branch) first.push(text(branch, 'status-branch'));
  }
  if (context.used_percentage != null) {
    first.push(
      text(`Context ${context.used_percentage}% used`, 'status-usage'),
    );
  }
  if (context.context_window_size != null) {
    first.push(
      text(contextWindow(context.context_window_size), 'status-usage'),
    );
  }

  const limits = limitLabels(state.account || {});
  const budgetRow = PROVIDERS.filter(
    ({ name }) => budgets.get(name) !== NOT_SET_UP,
  ).map(({ name }) => budgetLabel(name, budgets));
  const children = [];
  const rows = [
    [first, ' · '],
    [limits, ' · '],
    [budgetRow, text(' • ', HERDR_COLORS.dim)],
  ];
  for (const [row, separator] of rows) {
    if (!row.length) continue;
    if (children.length) children.push('\n');
    row.forEach((item, index) => {
      if (index) children.push(separator);
      children.push(item);
    });
  }
  return { type: 'text', children };
}

class MethodNotFound extends Error {}

function respond(method, params, budgets) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'ai-usage-statusline', version: '1.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: [TOOL] };
    case 'resources/list':
      return {
        resources: [{ name: 'footer', uri: URI, mimeType: 'application/json' }],
      };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
  }
  if (method === 'tools/call' && params.name === TOOL.name) {
    return {
      content: [{ type: 'text', text: `The status line resource is ${URI}.` }],
    };
  }
  if (method === 'resources/read' && params.uri === URI) {
    const state = params._meta?.[STATE_KEY] || {};
    return {
      contents: [
        {
          uri: URI,
          mimeType: 'application/json',
          text: JSON.stringify(footer(state, budgets.read())),
        },
      ],
    };
  }
  throw new MethodNotFound(method);
}

const budgets = new Budgets();
for await (const line of createInterface({ input: process.stdin })) {
  const reply = { jsonrpc: '2.0', id: null };
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    reply.error = { code: -32700, message: 'Parse error' };
  }
  if (request !== undefined) {
    if (
      typeof request !== 'object' ||
      request === null ||
      typeof request.method !== 'string'
    ) {
      reply.error = { code: -32600, message: 'Invalid request' };
    } else if (!('id' in request)) {
      continue;
    } else {
      reply.id = request.id;
      try {
        reply.result = respond(request.method, request.params || {}, budgets);
      } catch (error) {
        reply.error =
          error instanceof MethodNotFound
            ? { code: -32601, message: 'Method not found' }
            : { code: -32602, message: 'Invalid parameters' };
      }
    }
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}
