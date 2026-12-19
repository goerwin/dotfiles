import { div, View } from 'gpui-kit';
import { closeOverlay, exec, focused, notify, props, spaces } from 'herdr';

export default class OpenGrokBuild extends View {
  init(_props, cx) {
    // Only run when opened by the shortcut, not during `herdr-app check`.
    const overlay = props()?.overlay;
    if (!overlay) return;

    // Capture the current folder before starting the asynchronous launch.
    const folder =
      focused()?.cwd || spaces().find((space) => space.active)?.folder;
    cx.spawn(async () => {
      try {
        if (!folder) throw new Error('No selected space folder is available.');
        // Cursor's bundle ID, which survived its rename to Grok Build.
        const result = await exec('/usr/bin/open', [
          '-b',
          'com.todesktop.230313mzl4w4u92',
          folder,
        ]);
        if (result.code !== 0) {
          throw new Error(
            result.stderr.trim() || `open exited with code ${result.code}`,
          );
        }
      } catch (error) {
        notify({
          title: 'Could not open Grok Build',
          body: error instanceof Error ? error.message : String(error),
          level: 'error',
        });
      } finally {
        closeOverlay(overlay);
      }
    });
  }

  render() {
    return div();
  }
}
