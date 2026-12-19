import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { duration, Runner, type Step } from '../run-steps.ts';

function runner() {
  let output = '';
  const instance = new Runner({
    logDir: mkdtempSync(join(tmpdir(), 'run-steps-')),
    write: (text) => {
      output += text;
    },
  });
  return { runner: instance, output: () => output };
}

// A step that waits ms, then ends with code, recording its start and end.
function timed(
  events: string[],
  group: string,
  name: string,
  ms = 20,
  code = 0,
): Step {
  return {
    group,
    name,
    label: 'Done',
    run: async () => {
      events.push(`start ${name}`);
      await sleep(ms);
      events.push(`end ${name}`);
      return code;
    },
  };
}

test('duration formats minutes and seconds', () => {
  assert.equal(duration(0), '0m 00s');
  assert.equal(duration(65.9), '1m 05s');
});

test('runs at most maxJobs groups at once', async () => {
  const { runner: r } = runner();
  let running = 0;
  let most = 0;
  const steps: Step[] = ['a', 'b', 'c', 'd', 'e'].map((name) => ({
    group: name,
    name,
    label: 'Done',
    run: async () => {
      most = Math.max(most, ++running);
      await sleep(20);
      running--;
      return 0;
    },
  }));
  assert.deepEqual(await r.section('Title', steps, 2), []);
  assert.equal(most, 2);
});

test('runs the steps of a group in order', async () => {
  const { runner: r } = runner();
  const events: string[] = [];
  await r.section(
    'Title',
    [timed(events, 'app', 'mac', 30), timed(events, 'app', 'ios', 10)],
    3,
  );
  assert.deepEqual(events, ['start mac', 'end mac', 'start ios', 'end ios']);
});

test('after a failure, running steps finish and no new ones start', async () => {
  const { runner: r, output } = runner();
  const events: string[] = [];
  const failures = await r.section(
    'Title',
    [
      timed(events, 'a', 'fails', 10, 3),
      timed(events, 'b', 'slow', 40),
      timed(events, 'b', 'after slow'),
      timed(events, 'c', 'queued'),
    ],
    2,
  );
  assert.deepEqual(events, [
    'start fails',
    'start slow',
    'end fails',
    'end slow',
  ]);
  assert.deepEqual(
    failures.map(({ name, code }) => ({ name, code })),
    [{ name: 'fails', code: 3 }],
  );
  assert.match(
    output(),
    /\[1\/4\] fails {6}\.\.\. ❌ Failed \(exit 3, 0m 00s\)/,
  );
  assert.match(output(), /\[2\/4\] slow {7}\.\.\. ✅ Done \(0m 00s\)/);
  assert.match(output(), /\[3\/4\] after slow \.\.\. ⏸️ {2}Not started/);
  assert.match(output(), /\[4\/4\] queued {5}\.\.\. ⏸️ {2}Not started/);
});

test('shows steps without a run as skipped, with their label', async () => {
  const { runner: r, output } = runner();
  await r.section('Title', [{ group: 'a', name: 'a', label: 'Up to date' }], 1);
  assert.equal(output(), '\nTitle\n  [1/1] a ... ⏭️  Up to date\n');
});

test('without a terminal, prints each row once, when it is final', async () => {
  const { runner: r, output } = runner();
  const events: string[] = [];
  await r.section(
    'Title',
    [timed(events, 'a', 'slow', 30), timed(events, 'b', 'fast', 5)],
    2,
  );
  const rows = output()
    .split('\n')
    .filter((line) => line.startsWith('  ['));
  assert.deepEqual(
    rows.map((row) => row.trim()),
    ['[2/2] fast ... ✅ Done (0m 00s)', '[1/2] slow ... ✅ Done (0m 00s)'],
  );
});

test('spawn logs the output and resolves to the exit code', async () => {
  const { runner: r } = runner();
  let log = '';
  const failures = await r.section(
    'Title',
    [
      {
        group: 'a',
        name: 'echo',
        label: 'Done',
        run: ({ spawn }) =>
          spawn(['sh', '-c', 'echo out; echo err >&2; exit 4']),
      },
      {
        group: 'b',
        name: 'missing',
        label: 'Done',
        run: ({ spawn }) => spawn(['no-such-command-for-run-steps']),
      },
    ],
    2,
  );
  assert.deepEqual(
    failures.map(({ name, code }) => ({ name, code })),
    [
      { name: 'echo', code: 4 },
      { name: 'missing', code: 127 },
    ],
  );
  log = readFileSync(failures[0].log, 'utf8');
  assert.equal(log, 'out\nerr\n');
  assert.match(readFileSync(failures[1].log, 'utf8'), /ENOENT/);
});

test('a step that throws fails with its error in the log', async () => {
  const { runner: r } = runner();
  const [failure] = await r.section(
    'Title',
    [
      {
        group: 'a',
        name: 'throws',
        label: 'Done',
        run: async () => {
          throw new Error('broken step');
        },
      },
    ],
    1,
  );
  assert.equal(failure.code, 1);
  assert.match(readFileSync(failure.log, 'utf8'), /broken step/);
});

test('stop ends running commands and what they started', async () => {
  const { runner: r } = runner();
  const section = r.section(
    'Title',
    [
      {
        group: 'a',
        name: 'sleeper',
        label: 'Done',
        // The shell waits on a child sleep, which stop() has to end too.
        run: ({ spawn }) => spawn(['sh', '-c', 'sleep 30; echo late']),
      },
    ],
    1,
  );
  await sleep(100);
  assert.deepEqual(r.running, ['sleeper']);
  r.stop();
  const [failure] = await section;
  assert.equal(failure.code, 143);
  assert.equal(readFileSync(failure.log, 'utf8'), '');
});

test('a compact section is one line with the count of steps done', async () => {
  const { runner: r, output } = runner();
  const events: string[] = [];
  await r.section(
    'Pulling',
    [timed(events, 'a', 'a'), timed(events, 'b', 'b')],
    2,
    { compact: true },
  );
  assert.equal(output(), '\nPulling ... ✅ 2/2 (0m 00s)\n');
});

test('a compact section names the steps that failed', async () => {
  const { runner: r, output } = runner();
  const events: string[] = [];
  const failures = await r.section(
    'Pulling',
    [timed(events, 'a', 'a'), timed(events, 'b', 'b', 5, 1)],
    2,
    { compact: true },
  );
  assert.equal(failures.length, 1);
  assert.equal(output(), '\nPulling ... ❌ 1/2, failed: b\n');
});

test('rows line up their numbers, dots and statuses', async () => {
  const { runner: r, output } = runner();
  const steps: Step[] = Array.from({ length: 10 }, (_, i) => ({
    group: String(i),
    name: i === 9 ? 'Long name' : 'App',
    label: 'Up to date',
  }));
  await r.section('Title', steps, 1);
  const rows = output()
    .split('\n')
    .filter((line) => line.startsWith('  ['));
  assert.equal(rows[0], '  [ 1/10] App       ... ⏭️  Up to date');
  assert.equal(rows[9], '  [10/10] Long name ... ⏭️  Up to date');
});
