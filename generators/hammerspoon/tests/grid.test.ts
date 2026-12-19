import assert from 'node:assert/strict';
import test from 'node:test';
import {
  axisCells,
  centeredCellCount,
  centeredFrames,
  cycleIndex,
  fallbackSpans,
  getGrid,
  halfFrames,
  moveFrame,
  nextCycleIndex,
  resizeFrame,
} from '../grid.ts';

const screen = { x: 0, y: 32, w: 1600, h: 800 };
const xCells = axisCells(screen, 'x', 16);
const yCells = axisCells(screen, 'y', 16);

test('getGrid spreads leftover pixels over the middle cells', () => {
  const cases: [Parameters<typeof getGrid>[0], ReturnType<typeof getGrid>][] = [
    [
      { sizeW: 27, sizeH: 26, hDivisions: 5, vDivisions: 5 },
      {
        widths: [5, 6, 6, 5, 5],
        horPositions: [0, 5, 11, 17, 22],
        heights: [5, 5, 6, 5, 5],
        verPositions: [0, 5, 10, 16, 21],
      },
    ],
    [
      { sizeW: 10, sizeH: 28, hDivisions: 2, vDivisions: 5 },
      {
        widths: [5, 5],
        horPositions: [0, 5],
        heights: [5, 6, 6, 6, 5],
        verPositions: [0, 5, 11, 17, 23],
      },
    ],
    [
      { sizeW: 27, sizeH: 26, hDivisions: 5, vDivisions: 5, gapW: 2, gapH: 2 },
      {
        widths: [4, 4, 4, 4, 3],
        horPositions: [0, 6, 12, 18, 24],
        heights: [3, 4, 4, 4, 3],
        verPositions: [0, 5, 11, 17, 23],
      },
    ],
    [
      { sizeW: 27, sizeH: 26, hDivisions: 5, vDivisions: 5, gapW: 3, gapH: 3 },
      {
        widths: [3, 3, 3, 3, 3],
        horPositions: [0, 6, 12, 18, 24],
        heights: [3, 3, 3, 3, 2],
        verPositions: [0, 6, 12, 18, 24],
      },
    ],
    [
      { sizeW: 27, sizeH: 26, hDivisions: 5, vDivisions: 5, gapW: 4, gapH: 4 },
      {
        widths: [2, 2, 3, 2, 2],
        horPositions: [0, 6, 12, 19, 25],
        heights: [2, 2, 2, 2, 2],
        verPositions: [0, 6, 12, 18, 24],
      },
    ],
    [
      { sizeW: 10, sizeH: 28, hDivisions: 2, vDivisions: 5, gapW: 1, gapH: 1 },
      {
        widths: [4, 5],
        horPositions: [0, 5],
        heights: [5, 5, 5, 5, 4],
        verPositions: [0, 6, 12, 18, 24],
      },
    ],
    [
      { sizeW: 10, sizeH: 28, hDivisions: 2, vDivisions: 5, gapW: 2, gapH: 2 },
      {
        widths: [4, 4],
        horPositions: [0, 6],
        heights: [4, 4, 4, 4, 4],
        verPositions: [0, 6, 12, 18, 24],
      },
    ],
    [
      { sizeW: 10, sizeH: 28, hDivisions: 2, vDivisions: 5, gapW: 3, gapH: 3 },
      {
        widths: [3, 4],
        horPositions: [0, 6],
        heights: [3, 3, 4, 3, 3],
        verPositions: [0, 6, 12, 19, 25],
      },
    ],
    [
      { sizeW: 10, sizeH: 28, hDivisions: 2, vDivisions: 5, gapW: 4, gapH: 4 },
      {
        widths: [3, 3],
        horPositions: [0, 7],
        heights: [2, 3, 3, 2, 2],
        verPositions: [0, 6, 13, 20, 26],
      },
    ],
  ];

  for (const [input, expected] of cases)
    assert.deepEqual(getGrid(input), expected);
});

test('moveFrame shifts a snapped window one cell and keeps its size', () => {
  const frame = { x: 200, y: 32, w: 300, h: 400 };
  assert.deepEqual(moveFrame(frame, xCells, 'x', 1), { ...frame, x: 300 });
  assert.deepEqual(moveFrame(frame, xCells, 'x', -1), { ...frame, x: 100 });
  assert.deepEqual(moveFrame(frame, yCells, 'y', 1), { ...frame, y: 82 });
});

test('moveFrame stops at the screen edge', () => {
  const frame = { x: 0, y: 32, w: 300, h: 400 };
  assert.equal(moveFrame(frame, xCells, 'x', -1), null);
  assert.equal(
    moveFrame({ ...frame, x: 1300 }, xCells, 'x', 1),
    null,
    'right edge',
  );
});

test('moveFrame snaps an off-grid window at the edge instead of moving it', () => {
  const frame = { x: 0, y: 32, w: 250, h: 400 };
  assert.deepEqual(moveFrame(frame, xCells, 'x', -1), { ...frame, w: 300 });
});

test('moveFrame moves an off-grid window onto the grid', () => {
  const frame = { x: 150, y: 32, w: 300, h: 400 };
  // Its edges fall in cells 1 and 4, so one step left is cells 0 to 3.
  assert.deepEqual(moveFrame(frame, xCells, 'x', -1), {
    ...frame,
    x: 0,
    w: 400,
  });
});

test('resizeFrame grows and shrinks the right or bottom edge only', () => {
  const frame = { x: 200, y: 32, w: 300, h: 400 };
  assert.deepEqual(resizeFrame(frame, xCells, 'x', 1), { ...frame, w: 400 });
  assert.deepEqual(resizeFrame(frame, xCells, 'x', -1), { ...frame, w: 200 });
  assert.deepEqual(resizeFrame(frame, yCells, 'y', 1), { ...frame, h: 450 });
});

test('resizeFrame keeps at least one cell and stays on screen', () => {
  const oneCell = { x: 200, y: 32, w: 100, h: 400 };
  assert.equal(resizeFrame(oneCell, xCells, 'x', -1), null);
  const full = { x: 1500, y: 32, w: 100, h: 400 };
  assert.equal(resizeFrame(full, xCells, 'x', 1), null);
});

test('fallbackSpans pushes the end out first, then the start back', () => {
  assert.deepEqual(fallbackSpans({ start: 1, end: 2 }, 4), [
    { start: 1, end: 3 },
    { start: 0, end: 2 },
  ]);
});

test('centeredCellCount picks the closest count with equal margins', () => {
  assert.deepEqual(
    [0.875, 0.625, 0.5].map((f) => centeredCellCount(16, f)),
    [14, 10, 8],
  );
  assert.deepEqual(
    [0.875, 0.625, 0.5].map((f) => centeredCellCount(23, f)),
    [21, 15, 11],
  );
});

test('centeredFrames sit in the middle of the screen', () => {
  assert.deepEqual(centeredFrames(screen, 16, 16, [0.875, 0.625, 0.5]), [
    { x: 100, y: 82, w: 1400, h: 700 },
    { x: 300, y: 182, w: 1000, h: 500 },
    { x: 400, y: 232, w: 800, h: 400 },
  ]);
});

test('centeredFrames drops repeated sizes on small grids', () => {
  assert.equal(centeredFrames(screen, 4, 4, [0.875, 0.625, 0.5]).length, 2);
});

test('halfFrames gives the left part the smaller share on odd grids', () => {
  const halves = halfFrames({ x: 0, y: 0, w: 230, h: 100 }, 23, 4);
  assert.equal(halves.halfLeft.w, 110);
  assert.equal(halves.halfRight.x, 110);
  assert.equal(halves.halfRight.w, 120);
  assert.deepEqual(halves.bottomHalfRight, { x: 110, y: 50, w: 120, h: 50 });
});

test('cycleIndex finds a step by frame or by the last placement', () => {
  const frames = centeredFrames(screen, 16, 16, [0.875, 0.625, 0.5]);
  assert.equal(cycleIndex('center', frames, frames[1]), 1);
  assert.equal(
    cycleIndex('center', frames, { x: 1, y: 1, w: 1, h: 1 }),
    -1,
    'off any step',
  );

  // A terminal that rounded its size still counts as on step 2.
  const rounded = { x: 402, y: 236, w: 795, h: 391 };
  assert.equal(
    cycleIndex('center', frames, rounded, {
      cycle: 'center',
      index: 2,
      actual: rounded,
    }),
    2,
  );
});

test('nextCycleIndex wraps and starts at the first step', () => {
  assert.equal(nextCycleIndex(-1, 3, 1), 0);
  assert.equal(nextCycleIndex(-1, 3, -1), 0);
  assert.equal(nextCycleIndex(2, 3, 1), 0);
  assert.equal(nextCycleIndex(0, 3, -1), 2);
});
