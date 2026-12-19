import { h_flex, v_flex } from 'gpui-base';
import { div, View } from 'gpui-kit';
import { checking, exec, home, run, settings, theme, window } from 'herdr';

const refreshInterval = 60_000;
// The query's exit code for a provider without credentials, which is hidden
// and checked again less often.
const notSetUp = 78;
const notSetUpRefreshInterval = 30 * 60_000;
// This mod's block in the generated main-custom layout, in the sidebar above
// its footer. It's sized to one row per shown provider, and to 0 when none is.
const block = 'ai-budget';
const rowHeight = 16;
const rowGap = 4;
const paddingY = 8;
// Below this width the sidebar is a compact rail, so rows show only the percent.
const narrowWidth = 160;
const providers = [
  { id: 'gocode', name: 'GoCode', shellOptions: ['-f'], timeout: 20_000 },
  { id: 'cursor', name: 'Grok Build', shellOptions: [], timeout: 12_000 },
];

/** @param {number} amount */
function dollars(amount) {
  return `$${amount.toFixed(2).replace(/\.?0+$/, '')}`;
}

/** @param {{spend: number, max_budget: number | null}} budget */
function usage({ spend, max_budget }) {
  return {
    amount: dollars(spend),
    percent: max_budget ? Math.round((spend / max_budget) * 100) : null,
  };
}

/**
 * @param {number | null} percent
 * @param {Record<string, string>} colors
 */
function percentColor(percent, colors) {
  if (percent === null) return colors.dim;
  if (percent >= 90) return colors.blocked;
  if (percent >= 70) return colors.working;
  return colors.done;
}

/** @param {{name: string, status: string | null, amount: string, percent: number | null}} budget */
function plainLabel({ name, status, amount, percent }) {
  return `${name} ${status ?? `${amount}:${percent === null ? '—' : `${percent}%`}`}`;
}

export default class AIBudget extends View {
  init(_props, cx) {
    this.budgets = providers.map((provider) => ({
      ...provider,
      status: 'checking…',
      amount: '',
      percent: null,
      checkAt: 0,
    }));
    this.lastRefresh = 0;
    this.refreshing = false;
    this.width = Infinity;
    if (checking()) return;
    // Started here, not only from render, so a block sized to 0 still checks.
    cx.timer.every(refreshInterval, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    if (
      checking() ||
      !window()?.visible ||
      this.refreshing ||
      Date.now() - this.lastRefresh < refreshInterval - 5_000
    )
      return;

    this.lastRefresh = Date.now();
    this.refreshing = true;
    const script = `${home()}/.local/bin/ai-budget`;
    cx.spawn(async (cx) => {
      try {
        await Promise.all(
          this.budgets.map(async (budget) => {
            if (Date.now() < budget.checkAt) return;
            let status = 'unavailable';
            try {
              const result = await exec(
                '/bin/zsh',
                [...budget.shellOptions, script, budget.id],
                { timeout: budget.timeout },
              );
              if (result.code === 0) {
                Object.assign(budget, usage(JSON.parse(result.stdout)));
                status = null;
              } else if (result.code === notSetUp) {
                status = 'hidden';
                budget.checkAt = Date.now() + notSetUpRefreshInterval;
              }
            } catch {
              // Command and parsing errors leave this provider unavailable.
            }
            budget.status = status;
            cx.notify();
          }),
        );
        // Resizing (not hiding) keeps this mod running, since a hidden block's
        // mod doesn't start on launch. Herdr remembers the size across restarts.
        const rows = this.budgets.filter(
          (budget) => budget.status !== 'hidden',
        ).length;
        const px = rows
          ? paddingY * 2 + rows * rowHeight + (rows - 1) * rowGap
          : 0;
        if (px !== this.px) {
          this.px = px;
          run('layout.resize', { id: block, px });
        }
      } finally {
        this.refreshing = false;
      }
    });
  }

  /**
   * @param {{name: string, status: string | null, amount: string, percent: number | null}} budget
   * @param {Record<string, string>} colors
   * @param {boolean} narrow
   */
  budgetRow(budget, colors, narrow) {
    const percent = div()
      .text_color(percentColor(budget.percent, colors))
      .child(budget.percent === null ? '—' : `${budget.percent}%`);
    const row = h_flex().h(rowHeight).items_center().gap(6);
    if (narrow)
      return row
        .justify_center()
        .font_family(String(settings().font_family))
        .font_semibold()
        .child(
          budget.status === null
            ? percent
            : div().text_color(colors.dim).child('·'),
        );
    const value =
      budget.status !== null
        ? div().text_color(colors.dim).child(budget.status)
        : h_flex()
            .font_family(String(settings().font_family))
            .font_semibold()
            .child(div().text_color(colors.foreground).child(budget.amount))
            .child(div().text_color(colors.dim).child(':'))
            .child(percent);
    return row
      .justify_between()
      .child(
        div().min_w(0).truncate().text_color(colors.dim).child(budget.name),
      )
      .child(value);
  }

  render(cx) {
    this.refresh(cx);
    const colors = theme();
    const shown = this.budgets.filter((budget) => budget.status !== 'hidden');
    const narrow = this.width < narrowWidth;
    return v_flex()
      .id('root')
      .on_size_change((size, cx) => {
        // Sizes come in window px; the rail width is in logical px.
        this.width = size.width / (Number(settings().zoom) || 1);
        cx.notify();
      })
      .size_full()
      .justify_center()
      .gap(rowGap)
      .px(narrow ? 4 : 16)
      .bg(colors.chrome)
      .text_size(11.8)
      .overflow_hidden()
      .when(shown.length > 0, (el) =>
        el.tooltip(shown.map(plainLabel).join(' • ')),
      )
      .children(shown.map((budget) => this.budgetRow(budget, colors, narrow)));
  }
}
