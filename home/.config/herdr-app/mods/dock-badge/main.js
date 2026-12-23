import { div, View } from 'gpui-kit';
import { agents, checking, setBadge } from 'herdr';

// Reading agents() is cheap: Herdr already has them in memory.
const refreshInterval = 1_000;

// Herdr turns "done" into "idle" once you look at the agent.
function badgeText() {
  const waiting = agents().filter(
    ({ status }) => status === 'blocked' || status === 'done',
  ).length;
  return waiting ? String(waiting) : null;
}

// Shows on the Dock icon how many agents need you or finished unseen. Its block
// in the generated main-custom layout has no size, so it works from a timer and
// not from render.
export default class DockBadge extends View {
  init(_props, cx) {
    if (checking()) return;
    cx.timer.every(refreshInterval, () => this.refresh());
    this.refresh();
  }

  refresh() {
    const text = badgeText();
    if (text === this.text) return;
    this.text = text;
    setBadge(text);
  }

  // Another layout doesn't run this mod, so the count would get stuck.
  async close() {
    setBadge(null);
  }

  render() {
    return div();
  }
}
