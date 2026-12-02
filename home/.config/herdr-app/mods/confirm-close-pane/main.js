import { div, View } from 'gpui-kit';
import { closeOverlay, openOverlay, props } from 'herdr';

// Key bindings can't pass props, so this opens confirm-close for one pane.
export default class ConfirmClosePane extends View {
  init() {
    const overlay = props()?.overlay;
    if (!overlay) return; // `herdr-app check` must never close a pane.
    closeOverlay(overlay);
    openOverlay({
      mod: 'confirm-close',
      kind: 'window',
      frame: 'none',
      width: 2,
      height: 2,
      props: { scope: 'pane' },
    });
  }

  render() {
    return div();
  }
}
