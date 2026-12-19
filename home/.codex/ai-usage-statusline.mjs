// Render the Codex context and AI budgets as a local MCP status line.

import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { cachedBudgets } from '../.local/bin/ai-budget.mjs';
import { budgetsLine, join, limitsLine } from '../.local/lib/usage.mjs';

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
const HOME = homedir();
// Answers from ai-budget's cache at once and refreshes it in the background.
function readBudgets() {
  try {
    return cachedBudgets();
  } catch {
    return [];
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

// Draws a line of segments from usage.mjs as Codex status line nodes.
function nodes(line) {
  return line.map(({ text: value, color, bold }) => {
    const node = color ? text(value, color) : value;
    return bold ? { type: 'bold', children: [node] } : node;
  });
}

// The Codex plan limits, as usage.mjs's limitsLine takes them.
function planLimits(account) {
  const snapshots = account.rate_limits || [];
  const snapshot =
    snapshots.find((s) => s.limit_id === 'codex') || snapshots[0] || {};
  return [snapshot.primary_limit, snapshot.secondary_limit]
    .filter(Boolean)
    .map((window) => {
      const minutes = window.window_minutes;
      return {
        label:
          { 300: '5h', 10080: 'wk' }[minutes] ||
          `${Math.round((minutes || 0) / 60)}h`,
        percent: Math.round(window.used_percent),
        resetsAt: window.resets_at,
      };
    });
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

  const first = [{ text: modelLabel, color: 'status-model' }];
  if (cwd) {
    const displayPath =
      cwd === HOME || cwd.startsWith(`${HOME}/`)
        ? `~${cwd.slice(HOME.length)}`
        : cwd;
    first.push({ text: displayPath, color: 'status-path' });
    const branch = gitBranch(cwd);
    if (branch) first.push({ text: branch, color: 'status-branch' });
  }
  if (context.used_percentage != null) {
    const used = `Context ${context.used_percentage}% used`;
    first.push({ text: used, color: 'status-usage' });
  }
  if (context.context_window_size != null) {
    const size = contextWindow(context.context_window_size);
    first.push({ text: size, color: 'status-usage' });
  }

  const lines = [
    join(
      first.map((segment) => [segment]),
      [{ text: ' · ' }],
    ),
    limitsLine(planLimits(state.account || {})),
    budgetsLine(budgets),
  ].filter((line) => line.length);
  const children = lines.flatMap((line, index) =>
    index ? ['\n', ...nodes(line)] : nodes(line),
  );
  return { type: 'text', children };
}

class MethodNotFound extends Error {}

function respond(method, params) {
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
          text: JSON.stringify(footer(state, readBudgets())),
        },
      ],
    };
  }
  throw new MethodNotFound(method);
}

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
        reply.result = respond(request.method, request.params || {});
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
