/**
 *  Window grid math, with no Hammerspoon calls so `make test` can run it in
 *  Node. A screen is cut into cells; a window covers a span of cells on each
 *  axis.
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type Axis = 'x' | 'y';
export type Span = { start: number; end: number };
export type Cells = { starts: number[]; sizes: number[] };

/** Cuts `size` into `divisions` cells. Leftover pixels go to the middle cells. */
export function getDimensionMeasures(size: number, divisions: number, gap = 0) {
  const measures: number[] = [];
  const positions: number[] = [];
  const sizeWithoutGaps = size - (gap > 0 ? (divisions - 1) * gap : 0);
  const itemSize = Math.floor(sizeWithoutGaps / divisions);

  let remainder = sizeWithoutGaps % divisions;
  const firstWithExtraPixel =
    Math.floor(divisions / 2) - Math.floor(remainder / 2);

  let total = 0;
  for (let i = 0; i < divisions; i++) {
    measures[i] = itemSize;

    if (i >= firstWithExtraPixel && remainder > 0) {
      measures[i] = itemSize + 1;
      remainder = remainder - 1;
    }

    positions[i] = total;
    total = total + measures[i] + gap;
  }

  return { measures, positions };
}

/** Builds horizontal and vertical cell sizes for a screen area. */
export function getGrid({
  sizeW,
  sizeH,
  hDivisions,
  vDivisions,
  gapW = 0,
  gapH = 0,
}: {
  sizeW: number;
  sizeH: number;
  hDivisions: number;
  vDivisions: number;
  gapW?: number;
  gapH?: number;
}) {
  const hor = getDimensionMeasures(sizeW, hDivisions, gapW);
  const ver = getDimensionMeasures(sizeH, vDivisions, gapH);

  return {
    widths: hor.measures,
    horPositions: hor.positions,
    heights: ver.measures,
    verPositions: ver.positions,
  };
}

const sizeKey = (axis: Axis) => (axis === 'x' ? 'w' : 'h');

/** The cells of one screen axis, in screen coordinates. */
export function axisCells(screen: Rect, axis: Axis, divisions: number): Cells {
  const { measures, positions } = getDimensionMeasures(
    screen[sizeKey(axis)],
    divisions,
  );
  return { starts: positions.map((p) => screen[axis] + p), sizes: measures };
}

const cellEnd = (cells: Cells, i: number) => cells.starts[i] + cells.sizes[i];

/** The cells a window's edges fall in: the last cell starting at or before its start, the first ending at or after its end. */
export function spanOf(cells: Cells, start: number, end: number): Span {
  const last = cells.starts.length - 1;
  let first = 0;
  for (let i = 0; i <= last && cells.starts[i] <= start; i++) first = i;

  let final = last;
  for (let i = 0; i <= last; i++) {
    if (cellEnd(cells, i) >= end) {
      final = i;
      break;
    }
  }

  return { start: first, end: Math.max(first, final) };
}

/** A span's start position and size along its axis. */
export function spanToRange(cells: Cells, span: Span) {
  const start = cells.starts[span.start];
  return { start, size: cellEnd(cells, span.end) - start };
}

/** Puts a span onto one axis of a frame, keeping the other axis. */
export function frameWithSpan(
  frame: Rect,
  cells: Cells,
  axis: Axis,
  span: Span,
): Rect {
  const { start, size } = spanToRange(cells, span);
  return { ...frame, [axis]: start, [sizeKey(axis)]: size };
}

/** Whether a frame's edges sit on this span's grid lines. */
export function isSnapped(cells: Cells, frame: Rect, axis: Axis) {
  const span = spanOf(cells, frame[axis], frame[axis] + frame[sizeKey(axis)]);
  const { start, size } = spanToRange(cells, span);
  return start === frame[axis] && size === frame[sizeKey(axis)];
}

/**
 * Moves a window one cell along an axis, keeping its size in cells. An off-grid
 * window first snaps; a snapped window at the screen edge stays put.
 * Returns null when nothing would change.
 */
export function moveFrame(
  frame: Rect,
  cells: Cells,
  axis: Axis,
  dir: -1 | 1,
): Rect | null {
  const span = spanOf(cells, frame[axis], frame[axis] + frame[sizeKey(axis)]);
  const last = cells.starts.length - 1;
  const atEdge = dir < 0 ? span.start === 0 : span.end === last;

  if (atEdge) {
    return isSnapped(cells, frame, axis)
      ? null
      : frameWithSpan(frame, cells, axis, span);
  }

  return frameWithSpan(frame, cells, axis, {
    start: span.start + dir,
    end: span.end + dir,
  });
}

/**
 * Grows (dir 1) or shrinks (dir -1) a window by one cell at its right or
 * bottom edge. It never gets smaller than one cell or bigger than the screen.
 */
export function resizeFrame(
  frame: Rect,
  cells: Cells,
  axis: Axis,
  dir: -1 | 1,
): Rect | null {
  const span = spanOf(cells, frame[axis], frame[axis] + frame[sizeKey(axis)]);
  const last = cells.starts.length - 1;
  const end = Math.min(last, Math.max(span.start, span.end + dir));
  const next = frameWithSpan(frame, cells, axis, { start: span.start, end });

  return rectsEqual(next, frame, 0) ? null : next;
}

/**
 * Spans to try when an app keeps a window bigger than asked: first push the
 * end edge out a cell at a time, then pull the start edge back. Same order as
 * the old Phoenix config.
 */
export function fallbackSpans(span: Span, cellCount: number): Span[] {
  const spans: Span[] = [];
  for (let end = span.end + 1; end < cellCount; end++)
    spans.push({ start: span.start, end });
  for (let start = span.start - 1; start >= 0; start--)
    spans.push({ start, end: span.end });
  return spans;
}

/**
 * The centered size closest to `fraction` of the grid: a cell count that
 * leaves the same number of cells free on both sides.
 */
export function centeredCellCount(cellCount: number, fraction: number) {
  const target = cellCount * fraction;
  let best = cellCount;
  for (let count = cellCount; count >= 1; count -= 2) {
    if (Math.abs(count - target) < Math.abs(best - target)) best = count;
  }
  return best;
}

/** The centered span covering about `fraction` of the axis. */
export function centeredSpan(cellCount: number, fraction: number): Span {
  const count = centeredCellCount(cellCount, fraction);
  const margin = (cellCount - count) / 2;
  return { start: margin, end: margin + count - 1 };
}

/** The frames `c` steps through, without repeats on small grids. */
export function centeredFrames(
  screen: Rect,
  hDivisions: number,
  vDivisions: number,
  fractions: number[],
): Rect[] {
  const xCells = axisCells(screen, 'x', hDivisions);
  const yCells = axisCells(screen, 'y', vDivisions);
  const frames: Rect[] = [];

  for (const fraction of fractions) {
    let frame = frameWithSpan(
      screen,
      xCells,
      'x',
      centeredSpan(hDivisions, fraction),
    );
    frame = frameWithSpan(
      frame,
      yCells,
      'y',
      centeredSpan(vDivisions, fraction),
    );
    if (!frames.some((f) => rectsEqual(f, frame, 0))) frames.push(frame);
  }

  return frames;
}

export type HalfName =
  | 'halfLeft'
  | 'topHalfLeft'
  | 'bottomHalfLeft'
  | 'halfRight'
  | 'topHalfRight'
  | 'bottomHalfRight';

/**
 * Halves and quarters on the grid. With an odd cell count the left or top
 * part gets the smaller share.
 */
export function halfFrames(
  screen: Rect,
  hDivisions: number,
  vDivisions: number,
): Record<HalfName, Rect> {
  const xCells = axisCells(screen, 'x', hDivisions);
  const yCells = axisCells(screen, 'y', vDivisions);
  const midX = Math.floor(hDivisions / 2);
  const midY = Math.floor(vDivisions / 2);
  const left = frameWithSpan(screen, xCells, 'x', { start: 0, end: midX - 1 });
  const right = frameWithSpan(screen, xCells, 'x', {
    start: midX,
    end: hDivisions - 1,
  });
  const top = (f: Rect) =>
    frameWithSpan(f, yCells, 'y', { start: 0, end: midY - 1 });
  const bottom = (f: Rect) =>
    frameWithSpan(f, yCells, 'y', { start: midY, end: vDivisions - 1 });

  return {
    halfLeft: left,
    topHalfLeft: top(left),
    bottomHalfLeft: bottom(left),
    halfRight: right,
    topHalfRight: top(right),
    bottomHalfRight: bottom(right),
  };
}

export function rectsEqual(a: Rect, b: Rect, tolerance = 1) {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.w - b.w) <= tolerance &&
    Math.abs(a.h - b.h) <= tolerance
  );
}

/** What was last placed on a window: which step of which cycle, and where the window ended up. */
export type Placement = { cycle: string; index: number; actual: Rect };

/**
 * Which step of a cycle a window is on, or -1. A window counts as on a step if
 * it matches that step's frame, or if it hasn't moved since we last put it
 * there (apps like terminals round their size, so the frame never matches
 * exactly).
 */
export function cycleIndex(
  cycle: string,
  frames: Rect[],
  current: Rect,
  last?: Placement,
) {
  if (last?.cycle === cycle && rectsEqual(last.actual, current))
    return last.index;
  return frames.findIndex((f) => rectsEqual(f, current, 2));
}

/** The next step of a cycle. A window not on any step goes to the first one. */
export function nextCycleIndex(index: number, length: number, dir: -1 | 1) {
  if (index < 0) return 0;
  return (index + dir + length) % length;
}
