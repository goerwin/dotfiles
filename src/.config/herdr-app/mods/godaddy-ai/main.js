import { h_flex } from 'gpui-base';
import { div, View } from 'gpui-kit';
import { appHome, checking, exec, settings, theme, window } from 'herdr';

const refreshInterval = 60_000;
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

export default class GoDaddyAI extends View {
  init() {
    this.budgets = providers.map((provider) => ({
      ...provider,
      status: 'checking…',
      amount: '',
      percent: null,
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
    const script = `${appHome()}/mods/godaddy-ai/query.zsh`;
    cx.spawn(async (cx) => {
      try {
        await Promise.all(
          this.budgets.map(async (budget) => {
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
              }
            } catch {
              // Command and parsing errors leave this provider unavailable.
            }
            budget.status = status;
            cx.notify();
          }),
        );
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
    const children = this.budgets.flatMap((budget, index) => [
      ...(index ? [div().text_color(colors.dim).child('•')] : []),
      this.budgetView(budget, colors),
    ]);
    return h_flex()
      .size_full()
      .justify_end()
      .items_center()
      .px(14)
      .bg(colors.chrome)
      .border_t(1)
      .border_color(colors.border)
      .child(
        h_flex()
          .id('budget')
          .gap(8)
          .text_size(11.8)
          .overflow_hidden()
          .tooltip(this.budgets.map(plainLabel).join(' • '))
          .children(children),
      );
  }
}
