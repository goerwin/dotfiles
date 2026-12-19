// Runs steps in titled sections, as a list with one row per step. The steps of
// a group run in order; groups run in parallel, up to maxJobs at once. After a
// failure, running steps finish and no new ones start. Each step's output goes
// to its own log file in logDir.
//
// On a terminal the rows update in place, with a timer on running steps.
// Otherwise (Alfred, a pipe) each row is printed once, when it is final. A
// compact section is one line, with the title and how many steps are done.

import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, openSync, writeSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';

export type StepContext = {
  // Runs a command with its output in the step's log and resolves to its exit
  // code: 128 + the signal number when a signal ended it, 127 when it could
  // not start.
  spawn: (
    argv: string[],
    options?: { cwd?: string; env?: NodeJS.ProcessEnv },
  ) => Promise<number>;
};

export type Step = {
  // Steps that share a group run one after the other.
  group: string;
  name: string;
  // Shown after a success, or as the reason for a step with no run.
  label: string;
  // Resolves to the step's exit code. A step without one is shown as skipped.
  run?: (context: StepContext) => Promise<number>;
};

export type StepState =
  | { kind: 'skipped' }
  | { kind: 'waiting' }
  | { kind: 'running'; started: number }
  | { kind: 'done'; code: number; seconds: number }
  | { kind: 'not-started' };

export type Failure = { name: string; code: number; log: string };

export type RunnerOptions = {
  logDir: string;
  write?: (text: string) => void;
  tty?: boolean;
  refreshMs?: number;
};

const now = () => Date.now() / 1000;

export function duration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
}

export function statusText(step: Step, state: StepState, at: number): string {
  switch (state.kind) {
    case 'skipped':
      return `⏭️  ${step.label}`;
    case 'waiting':
      return '⏳ Waiting';
    case 'running':
      return `🔨 ${duration(at - state.started)}`;
    case 'not-started':
      return '⏸️  Not started';
    case 'done':
      return state.code === 0
        ? `✅ ${step.label} (${duration(state.seconds)})`
        : `❌ Failed (exit ${state.code}, ${duration(state.seconds)})`;
  }
}

// A compact section's status: steps done so far, then the result.
export function compactText(
  steps: Step[],
  states: StepState[],
  seconds: number,
): string {
  const done = states.filter(
    (state) => state.kind === 'skipped' || state.kind === 'done',
  ).length;
  const failed = steps.filter((_, i) => {
    const state = states[i];
    return state.kind === 'done' && state.code !== 0;
  });
  const busy = states.some(
    (state) => state.kind === 'waiting' || state.kind === 'running',
  );
  if (busy) return `🔨 ${done}/${steps.length}`;
  if (failed.length) {
    const names = failed.map((step) => step.name).join(', ');
    return `❌ ${done - failed.length}/${steps.length}, failed: ${names}`;
  }
  return `✅ ${done}/${steps.length} (${duration(seconds)})`;
}

export class Runner {
  readonly logDir: string;
  readonly #write: (text: string) => void;
  readonly #tty: boolean;
  readonly #refreshMs: number;
  readonly #children = new Set<ChildProcess>();
  readonly #running = new Set<string>();
  #logCount = 0;

  constructor(options: RunnerOptions) {
    this.logDir = options.logDir;
    this.#write = options.write ?? ((text) => process.stdout.write(text));
    this.#tty = options.tty ?? false;
    this.#refreshMs = options.refreshMs ?? 200;
  }

  // Names of the steps running now.
  get running(): string[] {
    return [...this.#running];
  }

  // Ends every running command, with whatever it started: each runs in its own
  // process group.
  stop(): void {
    for (const child of this.#children) {
      if (child.pid === undefined) continue;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // Already gone.
      }
    }
  }

  // Shows the cursor and turns line wrapping back on, after an interrupt.
  restoreTerminal(): void {
    if (this.#tty) this.#write('\x1b[?7h\x1b[?25h');
  }

  async section(
    title: string,
    steps: Step[],
    maxJobs: number,
    { compact = false }: { compact?: boolean } = {},
  ): Promise<Failure[]> {
    const started = now();
    const states: StepState[] = steps.map((step) =>
      step.run ? { kind: 'waiting' } : { kind: 'skipped' },
    );
    const logs = steps.map((step) =>
      step.run ? this.#logPath(step.name) : '',
    );
    const width = Math.max(0, ...steps.map((step) => step.name.length));
    const groups = new Map<string, number[]>();
    steps.forEach((step, i) => {
      if (!step.run) return;
      groups.set(step.group, [...(groups.get(step.group) ?? []), i]);
    });

    const printed = new Set<number>();
    let drawn = false;
    const render = (final = false) => {
      const at = now();
      if (compact) {
        const line = `${title} ... ${compactText(steps, states, at - started)}`;
        if (this.#tty) this.#write(`\r\x1b[2K${line}${final ? '\n' : ''}`);
        else if (final) this.#write(`${line}\n`);
        return;
      }
      const rows = steps.map((step, i) => {
        // Padded so the dots and statuses line up, also past 9 steps.
        const number = String(i + 1).padStart(String(steps.length).length);
        const name = step.name.padEnd(width);
        return `  [${number}/${steps.length}] ${name} ... ${statusText(step, states[i], at)}`;
      });
      if (this.#tty) {
        const up = drawn ? `\x1b[${steps.length}A` : '';
        this.#write(up + rows.map((row) => `\r\x1b[2K${row}\n`).join(''));
        drawn = true;
        return;
      }
      rows.forEach((row, i) => {
        const { kind } = states[i];
        if (printed.has(i) || kind === 'waiting' || kind === 'running') return;
        printed.add(i);
        this.#write(`${row}\n`);
      });
    };

    let failed = false;
    const runGroup = async (indexes: number[]) => {
      for (const i of indexes) {
        if (failed) return;
        const stepStarted = now();
        states[i] = { kind: 'running', started: stepStarted };
        this.#running.add(steps[i].name);
        render();
        const code = await this.#runStep(steps[i], logs[i]);
        this.#running.delete(steps[i].name);
        states[i] = { kind: 'done', code, seconds: now() - stepStarted };
        if (code !== 0) failed = true;
        render();
        if (code !== 0) return;
      }
    };
    const queue = [...groups.values()];
    const worker = async () => {
      while (!failed && queue.length) await runGroup(queue.shift() ?? []);
    };

    this.#write(compact ? '\n' : `\n${title}\n`);
    if (this.#tty) this.#write('\x1b[?25l\x1b[?7l');
    render();
    const timer = this.#tty ? setInterval(render, this.#refreshMs) : undefined;
    try {
      const jobs = Math.min(Math.max(1, maxJobs), queue.length);
      await Promise.all(Array.from({ length: jobs }, worker));
      states.forEach((state, i) => {
        if (state.kind === 'waiting') states[i] = { kind: 'not-started' };
      });
      render(true);
    } finally {
      clearInterval(timer);
      this.restoreTerminal();
    }

    return steps.flatMap((step, i) => {
      const state = states[i];
      return state.kind === 'done' && state.code !== 0
        ? [{ name: step.name, code: state.code, log: logs[i] }]
        : [];
    });
  }

  #logPath(name: string): string {
    this.#logCount++;
    const number = String(this.#logCount).padStart(2, '0');
    return join(
      this.logDir,
      `${number}-${name.replace(/[^a-zA-Z0-9]/g, '-')}.log`,
    );
  }

  async #runStep(step: Step, logPath: string): Promise<number> {
    const log = openSync(logPath, 'w');
    try {
      return await (step.run?.({
        spawn: (argv, options) => this.#spawn(log, argv, options),
      }) ?? 0);
    } catch (error) {
      writeSync(log, `${error instanceof Error ? error.stack : error}\n`);
      return 1;
    } finally {
      closeSync(log);
    }
  }

  #spawn(
    log: number,
    [command, ...args]: string[],
    options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
  ): Promise<number> {
    return new Promise((resolve) => {
      // Detached: its own process group, which stop() ends as a whole, and
      // which Ctrl+C in the terminal doesn't reach.
      const child = spawn(command, args, {
        ...options,
        detached: true,
        stdio: ['ignore', log, log],
      });
      this.#children.add(child);
      child.on('error', (error) => {
        this.#children.delete(child);
        writeSync(log, `${error.message}\n`);
        resolve(127);
      });
      child.on('close', (code, signal) => {
        this.#children.delete(child);
        resolve(code ?? 128 + (signal ? constants.signals[signal] : 0));
      });
    });
  }
}
