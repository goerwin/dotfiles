/**
 *  Hammerspoon 2 config, loaded by init.js. `make install` compiles it next to
 *  window-mode.ts in ~/.config/Hammerspoon2 and reloads Hammerspoon 2.
 */

import { setupWindowMode } from './window-mode.ts';

// Lets the hs2 command line tool talk to this config (`make install` reloads through it).
hs.ipc.start();
hs.window.animationDuration = 0;

setupWindowMode();
