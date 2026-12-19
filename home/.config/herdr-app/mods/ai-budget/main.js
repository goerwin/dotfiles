import { h_flex, v_flex } from 'gpui-base';
import { div, View } from 'gpui-kit';
import { checking, exec, home, run, settings, theme, window } from 'herdr';

// ai-budget answers from its cache, which it refreshes at most once a minute,
// so reading it often costs little and shows new numbers soon.
const refreshInterval = 10_000;
// This mod's block in the generated main-custom layout, in the sidebar above
// its footer. It's sized to one row per shown provider, and to 0 when none is.
const block = 'ai-budget';
const rowHeight = 16;
const rowGap = 4;
const paddingY = 8;
// Below this width the sidebar is a compact rail, so rows show only the percent.
const narrowWidth = 160;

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

/**
 * One provider from ai-budget. status is ok, checking, unavailable or off.
 * text is what follows the name, like "$366.49:46%" or "E401".
 * amount and percent come only with ok, and detail only with unavailable.
 * @typedef {{id: string, name: string, status: string, text: string, amount?: string, percent?: number | null, detail?: string}} Budget
 */

/**
 * The hover: the full row, which the narrow rail cuts down to the percent,
 * and what went wrong when the provider is unavailable.
 * @param {Budget} budget
 */
function tooltip({ name, text, detail }) {
  return detail ? `${name} ${text}: ${detail}` : `${name} ${text}`;
}

export default class AIBudget extends View {
  init(_props, cx) {
    /** @type {Budget[]} */
    this.budgets = [];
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
      Date.now() - this.lastRefresh < refreshInterval - 1_000
    )
      return;

    this.lastRefresh = Date.now();
    this.refreshing = true;
    cx.spawn(async (cx) => {
      try {
        const result = await exec(
          '/bin/zsh',
          ['-f', `${home()}/.local/bin/ai-budget`],
          { timeout: 5_000 },
        );
        if (result.code !== 0) return;
        this.budgets = JSON.parse(result.stdout);
        cx.notify();
        // Resizing (not hiding) keeps this mod running, since a hidden block's
        // mod doesn't start on launch. Herdr remembers the size across restarts.
        const rows = this.shown().length;
        const px = rows
          ? paddingY * 2 + rows * rowHeight + (rows - 1) * rowGap
          : 0;
        if (px !== this.px) {
          this.px = px;
          run('layout.resize', { id: block, px });
        }
      } catch {
        // A failed run or bad output keeps the last budgets.
      } finally {
        this.refreshing = false;
      }
    });
  }

  shown() {
    return this.budgets.filter((budget) => budget.status !== 'off');
  }

  /**
   * @param {Budget} budget
   * @param {Record<string, string>} colors
   * @param {boolean} narrow
   */
  budgetRow(budget, colors, narrow) {
    const percent = div()
      .text_color(percentColor(budget.percent, colors))
      .child(budget.percent === null ? '—' : `${budget.percent}%`);
    const row = h_flex()
      .id(`budget-${budget.id}`)
      .tooltip(tooltip(budget))
      .h(rowHeight)
      .items_center()
      .gap(6);
    if (narrow)
      return row
        .justify_center()
        .font_family(String(settings().font_family))
        .font_semibold()
        .child(
          budget.status === 'ok'
            ? percent
            : div().text_color(colors.dim).child('·'),
        );
    const value =
      budget.status !== 'ok'
        ? div().text_color(colors.dim).child(budget.text)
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
    const shown = this.shown();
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
      .children(shown.map((budget) => this.budgetRow(budget, colors, narrow)));
  }
}
