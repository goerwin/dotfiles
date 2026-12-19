#!/usr/bin/env node
// Runs the goerwin-* skills end to end with cheap headless agents in a
// sandbox, and checks what each step did.
//
//   node tests/skills-e2e/run.ts [scenario...] [--agent claude|codex]
//     [--model MODEL] [--effort LEVEL] [--runs N]
//     [--parallel] [--out DIR]
//
// Each run's sandbox, transcripts, and report.md stay in the output folder
// (default: $TMPDIR/goerwin-skills-e2e) for inspection.

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AgentConfig,
  agentDefaults,
  runStep,
  type StepResult,
} from './lib/agent.ts';
import { renderStepDebug, type stepStats, toolOutputs } from './lib/debug.ts';
import {
  type Allow,
  type Check,
  dateChecks,
  type Effects,
  effects,
  sideEffectChecks,
  snapshot,
} from './lib/inspect.ts';
import {
  type Agent,
  createSandbox,
  harnessDir,
  type Sandbox,
} from './lib/sandbox.ts';

// What a scenario gets: the sandbox, the agent, and a way to run and check
// steps.
export type Context = {
  sandbox: Sandbox;
  agent: AgentConfig;
  check(name: string, pass: unknown, detail?: string): boolean;
  warn(message: string): void;
  step(
    label: string,
    options: {
      cwd: string;
      skill: string;
      args?: string;
      answer?: (text: string, n: number) => string | null | undefined;
      allow?: Allow;
    },
  ): Promise<{
    text: string;
    fx: Effects;
    turns: StepResult['turns'];
    tools: string[];
    outputs: ReturnType<typeof toolOutputs>;
  }>;
};
export type Scenario = { name: string; run(t: Context): Promise<void> };

type Options = {
  agent: string;
  model?: string;
  effort?: string;
  runs: number;
  parallel: boolean;
  out?: string;
  scenarios: string[];
};
type ReportStep = {
  label: string;
  skill: string;
  args?: string;
  checks: Check[];
  warnings: string[];
  error?: string;
  result?: StepResult;
  fx?: Effects;
};
type DebugRow = { label: string; file: string } & ReturnType<typeof stepStats>;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function parseArgs(argv: string[]) {
  const opts: Options = {
    agent: 'claude',
    runs: 1,
    parallel: false,
    scenarios: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const value = () => argv[++i] ?? '';
    if (arg === '--agent') opts.agent = value();
    else if (arg === '--model') opts.model = value();
    else if (arg === '--effort') opts.effort = value();
    else if (arg === '--runs') opts.runs = Number(value());
    else if (arg === '--parallel') opts.parallel = true;
    else if (arg === '--out') opts.out = value();
    else opts.scenarios.push(arg);
  }
  return opts;
}

const agentLabel = (agent: AgentConfig) =>
  `${agent.kind} ${agent.model}${agent.effort ? ` (${agent.effort})` : ''}`;

// Claude reports dollars; Codex on a ChatGPT login reports only tokens.
const spend = ({ cost, tokens }: { cost: number; tokens: number }) =>
  `${cost ? `$${cost.toFixed(3)} · ` : ''}${Math.round(tokens / 1000)}k tokens`;

const truncate = (text: string, max = 1500) =>
  text.length > max ? `${text.slice(0, max)}\n[...]` : text;

async function runScenario(
  scenario: Scenario,
  { agent, runId, out }: { agent: AgentConfig; runId: string; out: string },
) {
  const sandbox = createSandbox({
    scenario: scenario.name,
    runId,
    outRoot: out,
    agent: agent.kind,
  });
  const transcripts = join(sandbox.root, 'transcripts');
  const debugDir = join(sandbox.root, 'debug');
  mkdirSync(transcripts);
  mkdirSync(debugDir);
  const debugRows: DebugRow[] = [];
  const report: ReportStep[] = [];
  // The step that checks and warnings go to.
  const current = () => {
    const step = report.at(-1);
    if (!step) throw new Error('check or warn before any step');
    return step;
  };
  let cost = 0;
  let tokens = 0;
  let stepIndex = 0;

  const t: Context = {
    sandbox,
    agent,
    check(name, pass, detail = '') {
      current().checks.push({ name, pass: Boolean(pass), detail });
      return Boolean(pass);
    },
    warn(message) {
      current().warnings.push(message);
    },
    async step(label, { cwd, skill, args, answer, allow }) {
      stepIndex += 1;
      const entry: ReportStep = {
        label,
        skill,
        args,
        checks: [],
        warnings: [],
      };
      report.push(entry);
      const before = snapshot(sandbox);
      const transcript = join(
        transcripts,
        `${String(stepIndex).padStart(2, '0')}-${label.replace(/\W+/g, '-')}.jsonl`,
      );
      let result: StepResult;
      const startedAt = Date.now();
      try {
        result = await runStep({
          sandbox,
          cwd,
          skill,
          args,
          answer,
          agent,
          transcript,
        });
      } catch (error) {
        entry.error = errorMessage(error);
        console.log(`  ${scenario.name} · ${label} · crashed`);
        throw error;
      }
      const after = snapshot(sandbox);
      const fx = effects(sandbox, before, after);
      Object.assign(entry, { result, fx });
      const debugName = (transcript.split('/').at(-1) ?? '').replace(
        /\.jsonl$/,
        '.md',
      );
      const debug = renderStepDebug({
        label,
        skill,
        args,
        agentKind: agent.kind,
        transcript,
        turns: result.turns,
      });
      writeFileSync(join(debugDir, debugName), debug.markdown);
      debugRows.push({ label, file: debugName, ...debug.stats });
      cost += result.cost;
      tokens += result.tokens;
      entry.checks.push(...sideEffectChecks(fx, allow));
      entry.checks.push(...dateChecks(sandbox, fx, startedAt, Date.now()));
      for (const call of fx.unsupported) {
        entry.warnings.push(`unsupported: gh ${call.argv.join(' ')}`);
      }
      const failedHere = entry.checks.filter((c) => !c.pass).length;
      console.log(
        `  ${scenario.name} · ${label} · ${spend(result)}${failedHere ? ` · ${failedHere} failed` : ''}`,
      );
      return {
        text: result.text,
        fx,
        turns: result.turns,
        tools: result.tools,
        outputs: toolOutputs(transcript, agent.kind),
      };
    },
  };

  let crashed: unknown = null;
  try {
    await scenario.run(t);
  } catch (error) {
    crashed = error;
  }

  const checks = report.flatMap((s) => s.checks);
  const failed = checks.filter((c) => !c.pass);
  const lines = [
    `# ${scenario.name} (${agentLabel(agent)})`,
    '',
    `Sandbox: ${sandbox.root}`,
    `Spend: ${spend({ cost, tokens })}`,
    `Checks: ${checks.length - failed.length}/${checks.length} passed${crashed ? ` · CRASHED: ${errorMessage(crashed)}` : ''}`,
    '',
  ];
  for (const step of report) {
    lines.push(`## ${step.label}`, '');
    lines.push(`\`/${step.skill}${step.args ? ` ${step.args}` : ''}\``, '');
    for (const c of step.checks) {
      lines.push(`- ${c.pass ? '✅' : '❌'} ${c.name}`);
      if (!c.pass && c.detail) {
        lines.push(`  ${String(c.detail).replace(/\n/g, '\n  ')}`);
      }
    }
    for (const w of step.warnings) lines.push(`- ⚠️ ${w}`);
    if (step.error) lines.push(`- 💥 ${step.error}`);
    lines.push('');
    for (const [i, turn] of (step.result?.turns ?? []).entries()) {
      lines.push(`### Turn ${i + 1}`, '', `> ${turn.prompt}`, '');
      lines.push('<details><summary>Tool calls</summary>', '', '```');
      lines.push(...turn.tools.map((tool) => truncate(tool, 300)));
      lines.push('```', '</details>', '', truncate(turn.text), '');
    }
  }
  writeFileSync(join(sandbox.root, 'report.md'), lines.join('\n'));
  writeFileSync(
    join(debugDir, 'summary.md'),
    [
      `# Where the effort went: ${scenario.name} (${agentLabel(agent)})`,
      '',
      '| Step | Turns | Time | Tokens | Tool calls | Failed | Repeats | Rereads |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      ...debugRows.map(
        (r) =>
          `| [${r.label}](${r.file}) | ${r.turns} | ${r.seconds}s | ${Math.round(r.tokens / 1000)}k | ${r.toolCalls} | ${r.failed.length} | ${r.repeatedCommands.length} | ${r.rereadFiles.length} |`,
      ),
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(sandbox.root, 'summary.json'),
    JSON.stringify(
      {
        scenario: scenario.name,
        agent,
        cost,
        tokens,
        crashed: crashed ? errorMessage(crashed) : null,
        checks: report.map((s) => ({ step: s.label, checks: s.checks })),
      },
      null,
      2,
    ),
  );
  return {
    name: scenario.name,
    sandbox,
    cost,
    tokens,
    checks,
    failed,
    crashed,
  };
}

const opts = parseArgs(process.argv.slice(2));
const available = readdirSync(join(harnessDir, 'scenarios'))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => f.replace(/\.ts$/, ''));
const names = opts.scenarios.length ? opts.scenarios : available;
const unknown = names.filter((n) => !available.includes(n));
if (unknown.length) {
  console.error(`Unknown scenarios: ${unknown.join(', ')}`);
  console.error(`Available: ${available.join(', ')}`);
  process.exit(2);
}

const isAgent = (name: string): name is Agent =>
  Object.hasOwn(agentDefaults, name);
if (!isAgent(opts.agent)) {
  console.error(`Unknown agent: ${opts.agent} (claude or codex)`);
  process.exit(2);
}
const agent: AgentConfig = {
  kind: opts.agent,
  ...agentDefaults[opts.agent],
  ...(opts.model && { model: opts.model }),
  ...(opts.effort && { effort: opts.effort }),
};

const runId = Date.now().toString(36);
const out = opts.out ?? join(tmpdir(), 'goerwin-skills-e2e', runId);
const jobs: (() => ReturnType<typeof runScenario>)[] = [];
for (const name of names) {
  const { default: scenario }: { default: Scenario } = await import(
    `./scenarios/${name}.ts`
  );
  for (let i = 1; i <= opts.runs; i++) {
    const tagged = { ...scenario, name: opts.runs > 1 ? `${name}-${i}` : name };
    jobs.push(() => runScenario(tagged, { agent, runId, out }));
  }
}

console.log(
  `Running ${jobs.length} scenario run(s) with ${agentLabel(agent)} in ${out}`,
);
const results: Awaited<ReturnType<typeof runScenario>>[] = [];
if (opts.parallel) {
  results.push(...(await Promise.all(jobs.map((job) => job()))));
} else {
  for (const job of jobs) results.push(await job());
}

console.log('');
const total = { cost: 0, tokens: 0 };
for (const r of results) {
  total.cost += r.cost;
  total.tokens += r.tokens;
  const status = r.crashed ? 'CRASHED' : r.failed.length ? 'FAIL' : 'PASS';
  console.log(
    `${status}  ${r.name}  ${r.checks.length - r.failed.length}/${r.checks.length} checks  ${spend(r)}`,
  );
  for (const c of r.failed) console.log(`      ❌ ${c.name}`);
  if (r.crashed) console.log(`      💥 ${errorMessage(r.crashed)}`);
  console.log(`      ${join(r.sandbox.root, 'report.md')}`);
}
console.log(`\nTotal: ${spend(total)}`);
process.exit(results.some((r) => r.crashed || r.failed.length) ? 1 : 0);
