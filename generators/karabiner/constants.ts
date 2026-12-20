/**
 * Shared constants for the Karabiner config: global variable names, key maps,
 * reusable condition arrays, and env-derived values.
 */

import { frontmostApp } from './helper.ts';

export const LOCAL_PW = process.env.LOCAL_PW;

export const F18_IS_DOWN = 'f18isDown';
export const VIM_SHIFT_DOWN = 'vimShiftDown';
export const VIM_SHIFT_KEY = 'f';
export const VIM_KEYS = [
  { key: 'h', to: 'left_arrow' },
  { key: 'j', to: 'down_arrow' },
  { key: 'k', to: 'up_arrow' },
  { key: 'l', to: 'right_arrow' },
];

export const googleChromeConditions = frontmostApp('com.google.Chrome');
export const g10ControlConditions = [
  { type: 'device_if', identifiers: [{ vendor_id: 6421, product_id: 4133 }] },
];
export const f3f4CmdHCmdLTabberConditions = frontmostApp(
  'com.google.Chrome',
  'com.apple.finder',
  'com.mitchellh.ghostty',
  'com.apple.dt.Xcode',
);
