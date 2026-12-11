// Herdr's API with tab.close and pane.close sent to confirm-close, which closes
// idle tabs and panes at once and asks first when they have running work.
import { run as herdrRun, openOverlay } from 'herdr';

export * from 'herdr';

function confirmClose(props) {
  openOverlay({
    mod: 'confirm-close',
    kind: 'window',
    frame: 'none',
    width: 2,
    height: 2,
    props,
  });
  return null;
}

export function run(name, args) {
  if (name === 'tab.close') return confirmClose({ tab: args?.id });
  if (name === 'pane.close')
    return confirmClose({ scope: 'pane', pane: args?.pane });
  return herdrRun(name, args);
}
