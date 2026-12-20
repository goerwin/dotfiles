/**
 * "Device - *" complex modification rules (scoped to specific hardware).
 * Mirrored in keyRemapperMac/rules/devices.json
 */

import { g10ControlConditions, googleChromeConditions } from '../constants.ts';

type KeyEvent = { key_code?: string; consumer_key_code?: string };
type Remap = [description: string, from: KeyEvent, to: KeyEvent];

const key = (key_code: string, modifiers?: string[]) =>
  modifiers ? { key_code, modifiers } : { key_code };
const consumer = (consumer_key_code: string) => ({ consumer_key_code });

/** One manipulator per remap, all sharing the same conditions. */
const remaps = (conditions: unknown[], list: Remap[]) =>
  list.map(([description, from, to]) => ({
    description,
    type: 'basic',
    conditions,
    from,
    to: [to],
  }));

export const deviceRules = [
  {
    description: 'Device - G10 Control - Apps (Google Chrome)',
    manipulators: remaps(
      [...googleChromeConditions, ...g10ControlConditions],
      [
        ['Enter to Space', key('return_or_enter'), key('spacebar')],
        ['Play/Pause to Escape', consumer('play_or_pause'), key('escape')],
      ],
    ),
  },
  {
    description: 'Device - G10 Control',
    manipulators: [
      ...remaps(g10ControlConditions, [
        [
          'Page Down to Volume Down',
          key('page_down'),
          consumer('volume_decrement'),
        ],
        ['Page Up to Volume Up', key('page_up'), consumer('volume_increment')],
        [
          'Volume Down to Brightness Down',
          consumer('volume_decrement'),
          consumer('display_brightness_decrement'),
        ],
        [
          'Volume Up to Brightness Up',
          consumer('volume_increment'),
          consumer('display_brightness_increment'),
        ],
      ]),
      {
        description: 'Delete[Hold] to Ctrl + Shift + Tab [Close tab: Cmd + W]',
        type: 'basic',
        conditions: g10ControlConditions,
        from: { key_code: 'delete_or_backspace' },
        to_if_alone: [
          {
            key_code: 'tab',
            modifiers: ['left_control', 'left_shift'],
          },
        ],
        to_if_held_down: [
          {
            key_code: 'w',
            modifiers: ['left_command'],
            repeat: false,
            halt: true,
          },
        ],
      },
      {
        description:
          'Mute[Hold] to Ctrl + Tab [App switcher: Cmd + Shift + Tab]',
        type: 'basic',
        conditions: g10ControlConditions,
        from: { consumer_key_code: 'mute' },
        to_if_alone: [
          {
            key_code: 'tab',
            modifiers: ['left_control'],
            repeat: false,
          },
        ],
        to_if_held_down: [
          {
            key_code: 'tab',
            modifiers: ['left_command', 'left_shift'],
            repeat: false,
            halt: true,
          },
        ],
      },
    ],
  },
];
