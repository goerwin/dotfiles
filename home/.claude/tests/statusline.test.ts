import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import {
  contextLabel,
  newestLimits,
  planLimits,
  render,
} from '../statusline.ts';

const now = Date.UTC(2026, 11, 19);
const inSeconds = (seconds: number) => now / 1000 + seconds;
const plain = (text: string) => stripVTControlCharacters(text);

test('contextLabel shows the auto-compact window when it is smaller', () => {
  const context = { used_percentage: 12.4, context_window_size: 1_000_000 };
  assert.equal(contextLabel(context, '300000'), '12% (300K)');
  assert.equal(contextLabel(context, undefined), '12% (1M)');
  assert.equal(contextLabel(context, '2000000'), '12% (1M)');
  assert.equal(contextLabel({ used_percentage: 5 }, undefined), '5%');
  assert.equal(contextLabel({}, '300000'), '');
});

test('newestLimits keeps the later window, or the higher % in the same one', () => {
  const early = { used_percentage: 80, resets_at: 100 };
  const late = { used_percentage: 5, resets_at: 200 };
  assert.deepEqual(newestLimits({ five_hour: early }, { five_hour: late }), {
    five_hour: late,
  });
  assert.deepEqual(newestLimits({ five_hour: late }, { five_hour: early }), {
    five_hour: late,
  });
  const higher = { used_percentage: 9, resets_at: 200 };
  assert.deepEqual(
    newestLimits({ five_hour: higher, seven_day: early }, { five_hour: late }),
    { five_hour: higher, seven_day: early },
  );
  assert.deepEqual(newestLimits({}, {}), {});
});

test('planLimits shows a window whose reset has passed as 0%', () => {
  assert.deepEqual(
    planLimits(
      {
        five_hour: { used_percentage: 34.4, resets_at: inSeconds(600) },
        seven_day: { used_percentage: 91, resets_at: inSeconds(-1) },
      },
      now,
    ),
    [
      { label: '5h', percent: 34, resetsAt: inSeconds(600) },
      { label: 'wk', percent: 0, resetsAt: null },
    ],
  );
  assert.deepEqual(planLimits({ five_hour: { resets_at: 1 } }, now), []);
});

test('render puts usage and budgets on their own lines', () => {
  const base = {
    cwd: '/Users/me/Projects/app',
    home: '/Users/me',
    branch: 'main',
    model: 'Opus',
    effort: 'high',
    context: '12% (300K)',
    now,
  };
  assert.equal(
    plain(
      render({
        ...base,
        limits: [{ label: '5h', percent: 34, resetsAt: inSeconds(600) }],
        liveLimits: false,
        budgets: [
          { id: 'gocode', name: 'GoCode', status: 'unavailable', text: 'E401' },
        ],
      }),
    ),
    '~/Projects/app (main) Opus (high) 12% (300K)\n5h:34% (10m) (cached)\nGoCode E401',
  );
  assert.equal(
    plain(render({ ...base, cwd: '/Users/meow', branch: '', effort: '' })),
    '/Users/meow Opus 12% (300K)',
  );
  const uncommitted = [
    { text: '+120', color: 'green' },
    { text: ' ' },
    { text: '-34', color: 'red' },
  ];
  assert.equal(
    render({ ...base, uncommitted }).replaceAll('\x1b', ''),
    '[34m~/Projects/app[0m [35m(main)[0m [32m+120[0m [31m-34[0m [36mOpus[0m [32m(high)[0m [33m12% (300K)[0m',
  );
  // The folder keeps the terminal's blue.
  assert.ok(render(base).startsWith('\x1b[34m~/Projects/app\x1b[0m'));
});
