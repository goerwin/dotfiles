/**
 *  Hammerspoon 2 config. `make install` compiles it next to window-mode.ts in
 *  ~/.config/Hammerspoon2 and reloads Hammerspoon 2.
 *
 *  Hammerspoon runs init.js at global scope, where compiled `import`s break
 *  (they need `exports`), so this file calls require() itself and imports
 *  only types.
 */

declare function require(path: string): unknown;

const { setupWindowMode } =
  require('./window-mode.js') as typeof import('./window-mode.ts');

// Lets the hs2 command line tool talk to this config (`make install` reloads through it).
hs.ipc.start();
hs.window.animationDuration = 0;

setupWindowMode();
