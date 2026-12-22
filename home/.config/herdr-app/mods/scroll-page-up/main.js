import { div, View } from 'gpui-kit';
import { closeOverlay, focused, panes, props, run } from 'herdr';

// Scrolls the terminal's history. Full-screen programs (agents, vim, less) have
// none, so they get the key instead and scroll themselves.
export default class ScrollPage extends View {
  init(_props, cx) {
    const { overlay, key, pages } = props() ?? {};
    if (!overlay) return; // `herdr-app check` must never press a key.

    const context = focused();
    const terminal = context?.terminal;
    const pane = panes().find(({ pane }) => pane === context?.pane);

    cx.spawn(async () => {
      try {
        if (!terminal) return;
        if (pane && !pane.scroll)
          run('terminal.send_key', { keys: key, terminal });
        else run('terminal.scroll', { pages, terminal });
      } finally {
        closeOverlay(overlay);
      }
    });
  }

  render() {
    return div();
  }
}
