// Claude Code status line, Starship style: folder, branch, uncommitted lines,
// model, effort and context, then plan limits and AI budgets on their own lines,
// so narrow terminals (like a phone's) don't cut them off. The Grok Build CLI uses it
// too (~/.cursor/statusline.sh sets STATUSLINE_HOST=cursor), without the
// effort fallback and plan limits, which are Claude's.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join as joinPath } from 'node:path';
import { cachedBudgets, type Entry } from '../.local/bin/ai-budget.ts';
import { uncommittedLine } from '../.local/lib/uncommitted.ts';
import {
  budgetsLine,
  colors,
  join,
  type Limit,
  type Line,
  limitsLine,
} from '../.local/lib/usage.ts';

// What Claude Code sends on stdin, as far as this reads it.
type Context = { used_percentage?: number; context_window_size?: number };
type Window = { used_percentage?: number; resets_at?: number };
type RateLimits = { five_hour?: Window; seven_day?: Window };
type Input = {
  workspace?: { current_dir?: string };
  cwd?: string;
  model?: { display_name?: string };
  effort?: { level?: string };
  context_window?: Context;
  rate_limits?: RateLimits;
};

// The terminal's own colors for the first line.
const ansiColors: Record<string, number> = {
  blue: 34,
  magenta: 35,
  cyan: 36,
  yellow: 33,
  green: 32,
  red: 31,
};

function ansi(line: Line) {
  return line
    .map(({ text, color, bold }) => {
      const codes: (number | string)[] = bold ? [1] : [];
      if (color?.startsWith('#')) {
        const [r, g, b] = [1, 3, 5].map((i) =>
          Number.parseInt(color.slice(i, i + 2), 16),
        );
        codes.push(`38;2;${r};${g};${b}`);
      } else if (color && ansiColors[color]) {
        codes.push(ansiColors[color]);
      }
      return codes.length ? `\x1b[${codes.join(';')}m${text}\x1b[0m` : text;
    })
    .join('');
}

// Context use, like "12% (300K)". used_percentage counts against the
// auto-compact window when it's smaller than the model's, so that window is
// shown as the size.
export function contextLabel(context: Context = {}, compactWindow?: string) {
  const used = context.used_percentage;
  if (used == null) return '';
  let size = context.context_window_size;
  const compact = /^\d+$/.test(compactWindow ?? '')
    ? Number(compactWindow)
    : null;
  if (compact && (size == null || compact < size)) size = compact;
  if (size == null) return `${Math.round(used)}%`;
  const scaled =
    size >= 1_000_000
      ? `${Math.floor(size / 1_000_000)}M`
      : `${Math.floor(size / 1_000)}K`;
  return `${Math.round(used)}% (${scaled})`;
}

// Claude Code sends rate_limits only after a session's first API response, so
// the last known limits are cached and shared by all sessions. Per window, the
// newest wins: a later reset, or the higher % within the same window (usage
// only grows until it resets). That keeps an idle session's old numbers from
// overwriting a busier session's.
export function newestLimits(
  cached: RateLimits = {},
  live: RateLimits = {},
): RateLimits {
  const newest = (a?: Window, b?: Window) => {
    if (a == null) return b;
    if (b == null) return a;
    if ((b.resets_at ?? 0) !== (a.resets_at ?? 0)) {
      return (b.resets_at ?? 0) > (a.resets_at ?? 0) ? b : a;
    }
    return (b.used_percentage ?? 0) >= (a.used_percentage ?? 0) ? b : a;
  };
  const merged: RateLimits = {};
  for (const window of ['five_hour', 'seven_day'] as const) {
    const value = newest(cached[window], live[window]);
    if (value != null) merged[window] = value;
  }
  return merged;
}

// The 5-hour and weekly limits to show. A window whose reset has passed is 0%.
export function planLimits(limits: RateLimits, now = Date.now()) {
  const shown: Limit[] = [];
  for (const [label, window] of [
    ['5h', limits.five_hour],
    ['wk', limits.seven_day],
  ] as const) {
    if (window?.used_percentage == null) continue;
    const reset = window.resets_at;
    shown.push(
      reset != null && reset <= now / 1000
        ? { label, percent: 0, resetsAt: null }
        : {
            label,
            percent: Math.round(window.used_percentage),
            resetsAt: reset ?? null,
          },
    );
  }
  return shown;
}

export function render({
  cwd,
  home,
  branch,
  uncommitted = [],
  model,
  effort,
  context,
  limits = [],
  liveLimits = true,
  budgets = [],
  now = Date.now(),
  style,
}: {
  cwd: string;
  home: string;
  branch: string;
  uncommitted?: Line;
  model?: string;
  effort?: string | null;
  context: string;
  limits?: Limit[];
  liveLimits?: boolean;
  budgets?: Entry[];
  now?: number;
  style?: string;
}) {
  const path =
    home && (cwd === home || cwd.startsWith(`${home}/`))
      ? `~${cwd.slice(home.length)}`
      : cwd;
  const first: Line[] = [[{ text: path, color: 'blue' }]];
  if (branch) first.push([{ text: `(${branch})`, color: 'magenta' }]);
  if (uncommitted.length) first.push(uncommitted);
  if (model) first.push([{ text: model, color: 'cyan' }]);
  if (effort) first.push([{ text: `(${effort})`, color: 'green' }]);
  if (context) first.push([{ text: context, color: 'yellow' }]);

  const lines = [join(first, [{ text: ' ' }])];
  const usage = limitsLine(limits, { now, style });
  if (usage.length) {
    // Numbers this session hasn't confirmed yet, before its first response.
    if (!liveLimits) usage.push({ text: ' (cached)', color: colors.dim });
    lines.push(usage);
  }
  const budgetLine = budgetsLine(budgets);
  if (budgetLine.length) lines.push(budgetLine);
  return lines.map(ansi).join('\n');
}

// The branch, or the commit when detached. Skips git's optional locks, so it
// never waits on another git command.
function gitBranch(cwd: string) {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 500,
    }).trim();
  try {
    return git('symbolic-ref', '--short', 'HEAD');
  } catch {
    try {
      return git('rev-parse', '--short', 'HEAD');
    } catch {
      return '';
    }
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// Merges the live limits into the shared cache and returns them.
function cachedLimits(live: RateLimits | undefined, env: NodeJS.ProcessEnv) {
  const file = joinPath(
    env.XDG_CACHE_HOME || joinPath(homedir(), '.cache'),
    'claude-statusline/rate-limits.json',
  );
  const cached = (readJson(file) ?? {}) as RateLimits;
  const merged = newestLimits(cached, live ?? {});
  if (JSON.stringify(merged) !== JSON.stringify(cached)) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.${process.pid}`, JSON.stringify(merged));
      renameSync(`${file}.${process.pid}`, file);
    } catch {
      // The next run tries again.
    }
  }
  return merged;
}

async function main() {
  const env = process.env;
  let input: Input = {};
  try {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    input = JSON.parse(text);
  } catch {
    // Shows what it can without the session's details.
  }
  const home = homedir();
  const claude = (env.STATUSLINE_HOST || 'claude') === 'claude';
  const cwd = input.workspace?.current_dir ?? input.cwd ?? '';
  // The live session effort, else the saved default.
  const effort =
    input.effort?.level ??
    (claude
      ? (
          readJson(joinPath(home, '.claude/settings.json')) as {
            effortLevel?: string;
          } | null
        )?.effortLevel
      : null);
  const live = input.rate_limits;
  let budgets: Entry[] = [];
  try {
    budgets = cachedBudgets();
  } catch {
    // Budgets are left out.
  }
  const now = Date.now();
  process.stdout.write(
    render({
      cwd,
      home,
      branch: cwd ? gitBranch(cwd) : '',
      uncommitted: cwd ? await uncommittedLine(cwd) : [],
      model: input.model?.display_name,
      effort,
      context: contextLabel(
        input.context_window,
        env.CLAUDE_CODE_AUTO_COMPACT_WINDOW,
      ),
      limits: claude ? planLimits(cachedLimits(live, env), now) : [],
      liveLimits: live != null && Object.keys(live).length > 0,
      budgets,
      now,
      style: env.STATUSLINE_USAGE_STYLE,
    }),
  );
}

if (import.meta.main) await main();
