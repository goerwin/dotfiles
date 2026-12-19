// Plan limits and AI budgets for the Claude Code (~/.claude/statusline.ts)
// and Codex (~/.codex/ai-usage-statusline.ts) status lines. A line is a list
// of segments, { text, color, bold }, that each status line draws its own way.
// color is a hex color, or a name the status line knows.

export type Segment = { text: string; color?: string; bold?: boolean };
export type Line = Segment[];
// A plan limit: its window's label, the % used and when it resets (seconds).
export type Limit = { label: string; percent: number; resetsAt: number | null };
// An ai-budget entry, as far as budgetsLine reads it.
export type BudgetEntry = { name: string; text: string } & (
  | { status: 'ok'; amount: string; percent: number | null }
  | { status: 'unavailable' | 'checking' | 'off' }
);

// Herdr's Graphite theme.
export const colors = {
  dim: '#696a6d',
  foreground: '#eeeeef',
  done: '#76a8ff',
  working: '#e5c07b',
  blocked: '#f0705f',
};

export function percentColor(percent: number) {
  if (percent >= 90) return colors.blocked;
  if (percent >= 70) return colors.working;
  return colors.done;
}

// Time until resetsAt (in seconds), like "3d4h", "2h10m" or "5m". Null once
// it has passed.
export function timeLeft(resetsAt: number, now = Date.now()) {
  const seconds = Math.trunc(resetsAt - now / 1000);
  if (seconds <= 0) return null;
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}d${hours}h`;
  return hours ? `${hours}h${minutes}m` : `${minutes}m`;
}

// Puts the separator's segments between the groups' segments.
export function join(groups: Line[], separator: Line): Line {
  return groups.flatMap((group, index) =>
    index ? [...separator, ...group] : group,
  );
}

// A 10-cell bar for a 0-100 percentage.
function bar(percent: number, filled: string, empty: string) {
  const cells = Math.round(percent / 10);
  return filled.repeat(cells) + empty.repeat(Math.max(0, 10 - cells));
}

// How a limit's value looks: compact (the default), used, left, bar, blocks
// or dots. STATUSLINE_USAGE_STYLE previews another one in Claude Code.
const styles: Record<string, (percent: number) => string> = {
  compact: (percent) => `:${percent}%`,
  used: (percent) => ` ${percent}% used`,
  left: (percent) => ` ${100 - percent}% left`,
  bar: (percent) => ` ${bar(percent, '█', '░')} ${percent}%`,
  blocks: (percent) => ` ${bar(percent, '▰', '▱')} ${percent}%`,
  dots: (percent) => ` ${bar(percent, '●', '○')} ${percent}%`,
};

// Plan limits, e.g. "5h:34% (2h10m) · wk:12% (3d4h)", from a list of
// { label, percent, resetsAt }.
export function limitsLine(
  limits: Limit[],
  {
    now = Date.now(),
    style = 'compact',
  }: { now?: number; style?: string } = {},
): Line {
  const format = styles[style] ?? styles.compact;
  const groups = limits.map(({ label, percent, resetsAt }) => {
    const left = resetsAt ? timeLeft(resetsAt, now) : null;
    return [
      { text: label, color: colors.foreground },
      {
        text: `${format(percent)}${left ? ` (${left})` : ''}`,
        color: percentColor(percent),
      },
    ];
  });
  return join(groups, [{ text: ' · ' }]);
}

// AI budgets from ai-budget, e.g. "GoCode $366.49:46% • Grok Build E401".
// Providers without credentials are left out.
export function budgetsLine(budgets: BudgetEntry[]): Line {
  const groups = budgets
    .filter(({ status }) => status !== 'off')
    .map((budget): Line => {
      const { name, text } = budget;
      if (budget.status !== 'ok')
        return [{ text: `${name} ${text}`, color: colors.dim }];
      const { amount, percent } = budget;
      return [
        { text: `${name} `, color: colors.dim },
        { text: amount, color: colors.foreground, bold: true },
        { text: ':', color: colors.dim, bold: true },
        percent === null
          ? { text: '—', color: colors.dim, bold: true }
          : { text: `${percent}%`, color: percentColor(percent), bold: true },
      ];
    });
  return join(groups, [{ text: ' • ', color: colors.dim }]);
}
