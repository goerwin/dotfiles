import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  budgetsLine,
  colors,
  type Limit,
  type Line,
  limitsLine,
  percentColor,
  timeLeft,
} from '../usage.ts';

const now = Date.UTC(2026, 11, 19);
const inSeconds = (seconds: number) => now / 1000 + seconds;
const plain = (line: Line) => line.map(({ text }) => text).join('');

test('timeLeft shows days and hours, hours and minutes, or minutes', () => {
  assert.equal(timeLeft(inSeconds(3 * 86400 + 4 * 3600 + 59), now), '3d4h');
  assert.equal(timeLeft(inSeconds(2 * 3600 + 10 * 60 + 59), now), '2h10m');
  assert.equal(timeLeft(inSeconds(5 * 60), now), '5m');
  assert.equal(timeLeft(inSeconds(0), now), null);
});

test('percentColor turns yellow at 70% and red at 90%', () => {
  assert.equal(percentColor(69), colors.done);
  assert.equal(percentColor(70), colors.working);
  assert.equal(percentColor(90), colors.blocked);
});

test('limitsLine shows each limit with its time left', () => {
  const limits: Limit[] = [
    { label: '5h', percent: 34, resetsAt: inSeconds(2 * 3600 + 600) },
    { label: 'wk', percent: 91, resetsAt: null },
  ];
  const line = limitsLine(limits, { now });
  assert.equal(plain(line), '5h:34% (2h10m) · wk:91%');
  assert.equal(line.at(-1)?.color, colors.blocked);
  assert.equal(
    plain(limitsLine(limits, { now, style: 'left' })),
    '5h 66% left (2h10m) · wk 9% left',
  );
  assert.equal(
    plain(limitsLine([limits[1]], { now, style: 'bar' })),
    'wk █████████░ 91%',
  );
  assert.deepEqual(limitsLine([], { now }), []);
});

test('budgetsLine leaves out providers without credentials', () => {
  const line = budgetsLine([
    {
      name: 'GoCode',
      status: 'ok' as const,
      text: '$366.49:46%',
      amount: '$366.49',
      percent: 46,
    },
    { name: 'Other', status: 'off' as const, text: 'off' },
    { name: 'Grok Build', status: 'unavailable' as const, text: 'E401' },
    {
      name: 'Spare',
      status: 'ok' as const,
      text: '$5:—',
      amount: '$5',
      percent: null,
    },
  ]);
  assert.equal(
    plain(line),
    'GoCode $366.49:46% • Grok Build E401 • Spare $5:—',
  );
  const amount = line.find(({ text }) => text === '$366.49');
  assert.deepEqual(amount, {
    text: '$366.49',
    color: colors.foreground,
    bold: true,
  });
  assert.equal(
    line.find(({ text }) => text === 'Grok Build E401')?.color,
    colors.dim,
  );
  assert.equal(line.at(-1)?.color, colors.dim);
  assert.deepEqual(
    budgetsLine([{ name: 'Other', status: 'off', text: 'off' }]),
    [],
  );
});
