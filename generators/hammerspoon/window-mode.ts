/**
 *  Window mode: option+w turns it on and shows a HUD; esc, return or option+w
 *  turns it off. While it's on, only the keys bound below are taken, and they
 *  act on whichever window has focus. Everything else reaches macOS as usual.
 */

import {
  type Axis,
  axisCells,
  type Cells,
  centeredFrames,
  cycleIndex,
  fallbackSpans,
  frameWithSpan,
  halfFrames,
  moveFrame,
  nextCycleIndex,
  type Placement,
  type Rect,
  resizeFrame,
  spanOf,
} from './grid.ts';

/** Change these and run `make install` to use another grid. */
const HOR_DIVISIONS = 16;
const VER_DIVISIONS = 16;
/** The sizes `c` steps through, as a share of the screen. */
const CENTER_FRACTIONS = [0.875, 0.625, 0.5];

type Cycle = 'center' | 'left' | 'right' | 'maximized';

/** Where each window was last put by a cycle, by window id. */
const placements = new Map<number, Placement>();

const toRect = (r: HSRect): Rect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/** The focused window, unless there's none or it's in native fullscreen. */
function targetWindow() {
  const win = hs.window.focusedWindow();
  if (!win || win.isFullscreen || !win.frame || !win.screen) return null;
  return { win, frame: toRect(win.frame), screen: win.screen };
}

/** Sets a window's frame and returns where it actually ended up. */
function place(win: HSWindow, frame: Rect): Rect | null {
  win.moveAndResize(new HSRect(frame.x, frame.y, frame.w, frame.h), 0);
  return win.frame ? toRect(win.frame) : null;
}

function cycleFrames(cycle: Cycle, screen: Rect): Rect[] {
  if (cycle === 'maximized') return [screen];
  if (cycle === 'center')
    return centeredFrames(
      screen,
      HOR_DIVISIONS,
      VER_DIVISIONS,
      CENTER_FRACTIONS,
    );

  const halves = halfFrames(screen, HOR_DIVISIONS, VER_DIVISIONS);
  return cycle === 'left'
    ? [halves.halfLeft, halves.topHalfLeft, halves.bottomHalfLeft]
    : [halves.halfRight, halves.topHalfRight, halves.bottomHalfRight];
}

/** Puts a window on a cycle step and remembers it, so the next press goes on from there. */
function placeOnCycle(
  win: HSWindow,
  cycle: Cycle,
  screen: Rect,
  index: number,
) {
  const actual = place(win, cycleFrames(cycle, screen)[index]);
  if (actual) placements.set(win.id, { cycle, index, actual });
}

function stepCycle(cycle: Cycle, dir: -1 | 1) {
  const target = targetWindow();
  if (!target) return;

  const screen = toRect(target.screen.frame);
  const frames = cycleFrames(cycle, screen);
  const index = cycleIndex(
    cycle,
    frames,
    target.frame,
    placements.get(target.win.id),
  );
  placeOnCycle(
    target.win,
    cycle,
    screen,
    nextCycleIndex(index, frames.length, dir),
  );
}

/**
 * Sets a frame that changed along one axis. If the app keeps the window
 * bigger than asked, tries the nearest bigger spans that still sit on the grid.
 */
function placeOnGrid(win: HSWindow, frame: Rect, cells: Cells, axis: Axis) {
  const size = axis === 'x' ? 'w' : 'h';
  const actual = place(win, frame);
  if (!actual || actual[size] <= frame[size]) return;

  const span = spanOf(cells, frame[axis], frame[axis] + frame[size]);
  for (const candidate of fallbackSpans(span, cells.starts.length)) {
    const next = frameWithSpan(frame, cells, axis, candidate);
    const result = place(win, next);
    if (result && result[size] <= next[size]) return;
  }
}

function gridStep(axis: Axis, dir: -1 | 1, resize: boolean) {
  const target = targetWindow();
  if (!target) return;

  const cells = axisCells(
    toRect(target.screen.frame),
    axis,
    axis === 'x' ? HOR_DIVISIONS : VER_DIVISIONS,
  );
  const next = (resize ? resizeFrame : moveFrame)(
    target.frame,
    cells,
    axis,
    dir,
  );
  if (next) placeOnGrid(target.win, next, cells, axis);
}

/**
 * Sends a window to the next or previous screen. A window on a cycle step
 * gets the same step there; any other window keeps its relative frame, scaled.
 */
function toScreen(dir: -1 | 1) {
  const target = targetWindow();
  if (!target) return;

  const next = dir > 0 ? target.screen.next() : target.screen.previous();
  if (next.id === target.screen.id) return;

  const from = toRect(target.screen.frame);
  const last = placements.get(target.win.id);
  const cycles: Cycle[] = ['center', 'left', 'right', 'maximized'];
  for (const cycle of cycles) {
    const index = cycleIndex(
      cycle,
      cycleFrames(cycle, from),
      target.frame,
      last,
    );
    if (index >= 0) {
      placeOnCycle(target.win, cycle, toRect(next.frame), index);
      hud.follow();
      return;
    }
  }

  target.win.moveToScreen(next, { duration: 0 });
  hud.follow();
}

const HUD_TEXT = [
  'WINDOW',
  '',
  'h j k l  ← ↓ ↑ →   move',
  '⇧ + the same       resize',
  'c  ⇧c              center, smaller',
  'm                  maximize',
  '[  ]               left / right half',
  'n  ⇧n              next / prev screen',
  'esc  ⏎  ⌥w         exit',
].join('\n');

/** The on-screen box shown while window mode is on. */
const hud = (() => {
  const padding = 18;
  const textStyle = {
    textSize: 14,
    textDesign: 'monospaced',
    textColor: '#f2f2f2',
  } as const;
  let canvas: HSCanvas | null = null;

  function frameOn(screen: HSScreen, size: { w: number; h: number }) {
    const s = screen.frame;
    return {
      x: Math.round(s.x + (s.w - size.w) / 2),
      y: Math.round(s.y + s.h - size.h - 48),
      w: size.w,
      h: size.h,
    };
  }

  function currentScreen() {
    return hs.window.focusedWindow()?.screen ?? hs.screen.main();
  }

  function build(screen: HSScreen) {
    const probe = hs.canvas.create({ x: 0, y: 0, w: 10, h: 10 });
    const text = probe.minimumTextSize(textStyle, HUD_TEXT);
    probe.destroy();
    const size = {
      w: Math.ceil(('w' in text ? text.w : 360) + padding * 2),
      h: Math.ceil(('h' in text ? text.h : 200) + padding * 2),
    };

    return hs.canvas
      .create(frameOn(screen, size))
      .level('overlay')
      .behavior('canJoinAllSpaces')
      .ignoreMouseEvents(true)
      .appendElements([
        {
          type: 'rectangle',
          action: 'fill',
          fillColor: { hex: '#161616', alpha: 0.96 },
          roundedRectRadii: { xRadius: 12, yRadius: 12 },
        },
        {
          ...textStyle,
          type: 'text',
          text: HUD_TEXT,
          frame: {
            x: padding,
            y: padding,
            w: size.w - padding * 2,
            h: size.h - padding * 2,
          },
        },
      ]);
  }

  return {
    show() {
      const screen = currentScreen();
      if (!screen) return;
      canvas ??= build(screen);
      canvas.setFrame(frameOn(screen, canvas.size())).show();
    },
    hide() {
      canvas?.hide();
    },
    /** Moves the HUD to the focused window's screen. */
    follow() {
      const screen = currentScreen();
      if (canvas?.isShowing() && screen)
        canvas.setFrame(frameOn(screen, canvas.size()));
    },
  };
})();

export function setupWindowMode() {
  const mode = hs.hotkey.createModal(['alt'], 'w');
  const followFocus = () => hud.follow();

  mode.onEnter = () => {
    hud.show();
    hs.windowfilter.defaultFilter.on('windowFocused', followFocus);
  };
  mode.onExit = () => {
    hud.hide();
    hs.windowfilter.defaultFilter.off('windowFocused', followFocus);
  };

  const exit = () => mode.exit();
  mode.bind([], 'escape', exit);
  mode.bind([], 'return', exit);
  mode.bind(['alt'], 'w', exit);

  /** Binds a key that also repeats while held. */
  const bindHeld = (mods: string[], key: string, action: () => void) =>
    mode.bind(mods, key, action, null, action);

  const directions: [string[], Axis, -1 | 1][] = [
    [['h', 'left'], 'x', -1],
    [['l', 'right'], 'x', 1],
    [['k', 'up'], 'y', -1],
    [['j', 'down'], 'y', 1],
  ];
  for (const [keys, axis, dir] of directions) {
    for (const key of keys) {
      bindHeld([], key, () => gridStep(axis, dir, false));
      bindHeld(['shift'], key, () => gridStep(axis, dir, true));
    }
  }

  mode.bind([], 'c', () => stepCycle('center', 1));
  mode.bind(['shift'], 'c', () => stepCycle('center', -1));
  mode.bind([], 'm', () => stepCycle('maximized', 1));
  mode.bind([], '[', () => stepCycle('left', 1));
  mode.bind([], ']', () => stepCycle('right', 1));
  mode.bind([], 'n', () => toScreen(1));
  mode.bind(['shift'], 'n', () => toScreen(-1));

  return mode;
}
