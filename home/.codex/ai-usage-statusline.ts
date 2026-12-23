// Render the Codex context, uncommitted lines and AI budgets as a local MCP status line.

import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { cachedBudgets, type Entry } from '../.local/bin/ai-budget.ts';
import { uncommittedLine } from '../.local/lib/uncommitted.ts';
import {
  budgetsLine,
  join,
  type Limit,
  type Line,
  limitsLine,
} from '../.local/lib/usage.ts';

// The Codex status line state, as far as this reads it. A plan can have only
// one limit, and then the other is null.
type RateWindow = {
  window_minutes?: number | null;
  used_percent: number;
  resets_at?: number | null;
};
type Snapshot = {
  limit_id?: string;
  primary_limit?: RateWindow | null;
  secondary_limit?: RateWindow | null;
};
type State = {
  thread?: {
    model?: { display_name?: string; reasoning_level?: string };
    workspace?: { cwd?: string };
    usage?: {
      context?: { used_percentage?: number; context_window_size?: number };
    };
  };
  account?: { rate_limits?: Snapshot[] };
};
// A Codex status line node: text, or a styled node around its children.
type Node = string | { type: string; props?: object; children: Node[] };
type Params = {
  name?: string;
  uri?: string;
  _meta?: Record<string, State | undefined>;
};
type Reply = {
  jsonrpc: '2.0';
  id: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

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
function readBudgets(): Entry[] {
  try {
    return cachedBudgets();
  } catch {
    return [];
  }
}

function gitBranch(cwd: string) {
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

const text = (value: string, color: string): Node => ({
  type: 'text',
  props: { color },
  children: [value],
});

// Draws a line of segments from usage.ts as Codex status line nodes.
function nodes(line: Line): Node[] {
  return line.map(({ text: value, color, bold }) => {
    const node = color ? text(value, color) : value;
    return bold ? { type: 'bold', children: [node] } : node;
  });
}

// The Codex plan limits, as usage.ts's limitsLine takes them.
const windowLabels: Record<number, string> = {
  300: '5h',
  10080: 'wk',
  43200: 'mo',
};

function planLimits(account: NonNullable<State['account']>): Limit[] {
  const snapshots = account.rate_limits || [];
  const snapshot: Snapshot =
    snapshots.find((s) => s.limit_id === 'codex') || snapshots[0] || {};
  return [snapshot.primary_limit, snapshot.secondary_limit]
    .filter((window) => window != null)
    .map((window) => {
      const minutes = window.window_minutes || 0;
      return {
        label: windowLabels[minutes] || `${Math.round(minutes / 60)}h`,
        percent: Math.round(window.used_percent),
        resetsAt: window.resets_at ?? null,
      };
    });
}

function contextWindow(size: number) {
  for (const [scale, suffix] of [
    [1_000_000, 'M'],
    [1_000, 'K'],
  ] as const) {
    if (size >= scale) {
      const compact = (size / scale).toFixed(1).replace(/\.0$/, '');
      return `${compact}${suffix} window`;
    }
  }
  return `${size} window`;
}

async function footer(state: State, budgets: Entry[]): Promise<Node> {
  const thread = state.thread || {};
  const model = thread.model || {};
  const cwd = thread.workspace?.cwd;
  const context = thread.usage?.context || {};
  let modelLabel = model.display_name || 'Codex';
  if (model.reasoning_level) modelLabel += ` ${model.reasoning_level}`;

  const first: Line[] = [[{ text: modelLabel, color: 'status-model' }]];
  if (cwd) {
    const displayPath =
      cwd === HOME || cwd.startsWith(`${HOME}/`)
        ? `~${cwd.slice(HOME.length)}`
        : cwd;
    first.push([{ text: displayPath, color: 'status-path' }]);
    const branch = gitBranch(cwd);
    if (branch) first.push([{ text: branch, color: 'status-branch' }]);
    const uncommitted = await uncommittedLine(cwd);
    if (uncommitted.length) first.push(uncommitted);
  }
  if (context.used_percentage != null) {
    const used = `Context ${context.used_percentage}% used`;
    first.push([{ text: used, color: 'status-usage' }]);
  }
  if (context.context_window_size != null) {
    const size = contextWindow(context.context_window_size);
    first.push([{ text: size, color: 'status-usage' }]);
  }

  const lines = [
    join(first, [{ text: ' · ' }]),
    limitsLine(planLimits(state.account || {})),
    budgetsLine(budgets),
  ].filter((line) => line.length);
  const children = lines.flatMap((line, index) =>
    index ? ['\n', ...nodes(line)] : nodes(line),
  );
  return { type: 'text', children };
}

class MethodNotFound extends Error {}

async function respond(method: string, params: Params) {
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
          text: JSON.stringify(await footer(state, readBudgets())),
        },
      ],
    };
  }
  throw new MethodNotFound(method);
}

for await (const line of createInterface({ input: process.stdin })) {
  const reply: Reply = { jsonrpc: '2.0', id: null };
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    reply.error = { code: -32700, message: 'Parse error' };
  }
  if (request !== undefined) {
    if (
      typeof request !== 'object' ||
      request === null ||
      !('method' in request) ||
      typeof request.method !== 'string'
    ) {
      reply.error = { code: -32600, message: 'Invalid request' };
    } else if (!('id' in request)) {
      continue;
    } else {
      reply.id = request.id;
      try {
        const params = 'params' in request ? request.params : null;
        reply.result = await respond(request.method, (params || {}) as Params);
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
