import { h_flex } from 'gpui-base';
import { div, View } from 'gpui-kit';
import { checking, exec, home, run, settings, theme, window } from 'herdr';

const refreshInterval = 60_000;
// The query's exit code for a provider without credentials, which is hidden
// and checked again less often.
const notSetUp = 78;
const notSetUpRefreshInterval = 30 * 60_000;
// This mod's block in the generated main-custom layout. It replaces the work
// column's bottom margin, so it's as tall as the sidebar footer when shown and
// as tall as that margin when hidden.
const block = 'ai-budget';
const height = 32;
const hiddenHeight = 8;
const providers = [
  { id: 'gocode', name: 'GoCode', shellOptions: ['-f'], timeout: 20_000 },
  { id: 'cursor', name: 'Cursor', shellOptions: [], timeout: 12_000 },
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
  init() {
    this.budgets = providers.map((provider) => ({
      ...provider,
      status: 'checking…',
      amount: '',
      percent: null,
      checkAt: 0,
    }));
    this.waiting = false;
    this.refreshing = false;
  }

  refresh(cx) {
    if (checking() || !window()?.visible || this.waiting || this.refreshing)
      return;

    this.waiting = true;
    cx.timer.after(refreshInterval, (cx) => {
      this.waiting = false;
      this.refresh(cx);
    });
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
        // Shrink the block back to a margin when every provider is hidden.
        // Resizing keeps this mod running (a hidden block's mod doesn't start
        // on launch), and Herdr remembers the size across restarts.
        const px = this.budgets.some((budget) => budget.status !== 'hidden')
          ? height
          : hiddenHeight;
        if (px !== this.px) {
          this.px = px;
          run('layout.resize', { id: block, px });
        }
      } finally {
        this.refreshing = false;
      }
    });
  }

  /** @param {Record<string, string>} colors */
  budgetView(budget, colors) {
    const name = div().text_color(colors.dim).child(budget.name);
    if (budget.status !== null) {
      return h_flex()
        .gap(5)
        .child(name)
        .child(div().text_color(colors.dim).child(budget.status));
    }
    return h_flex()
      .gap(5)
      .child(name)
      .child(
        h_flex()
          .font_family(String(settings().font_family))
          .font_semibold()
          .child(div().text_color(colors.foreground).child(budget.amount))
          .child(div().text_color(colors.dim).child(':'))
          .child(
            div()
              .text_color(percentColor(budget.percent, colors))
              .child(budget.percent === null ? '—' : `${budget.percent}%`),
          ),
      );
  }

  render(cx) {
    this.refresh(cx);
    const colors = theme();
    const shown = this.budgets.filter((budget) => budget.status !== 'hidden');
    const children = shown.flatMap((budget, index) => [
      ...(index ? [div().text_color(colors.dim).child('•')] : []),
      this.budgetView(budget, colors),
    ]);
    return h_flex()
      .size_full()
      .justify_end()
      .items_center()
      .px(14)
      // Matches the sidebar footer's top hairline, so both rows center alike.
      .pt(1)
      .bg(colors.chrome)
      .child(
        h_flex()
          .id('budget')
          .gap(8)
          .text_size(11.8)
          .overflow_hidden()
          .when(shown.length > 0, (el) =>
            el.tooltip(shown.map(plainLabel).join(' • ')),
          )
          .children(children),
      );
  }
}
