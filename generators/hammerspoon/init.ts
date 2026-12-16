/**
 *  Hammerspoon 2 config. `make install` bundles this into
 *  ~/.config/Hammerspoon2/init.js and reloads Hammerspoon 2.
 */

import { setupWindowMode } from './window-mode.ts';

// Lets the hs2 command line tool talk to this config (`make install` reloads through it).
hs.ipc.start();
hs.window.animationDuration = 0;

setupWindowMode();
