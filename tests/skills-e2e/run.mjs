#!/usr/bin/env node
// Runs the goerwin-* skills end to end with cheap headless agents in a
// sandbox, and checks what each step did.
//
//   node tests/skills-e2e/run.mjs [scenario...] [--agent claude|codex]
//     [--model MODEL] [--effort LEVEL] [--runs N]
//     [--parallel] [--out DIR]
//
// Each run's sandbox, transcripts, and report.md stay in the output folder
// (default: $TMPDIR/goerwin-skills-e2e) for inspection.

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentDefaults, runStep } from './lib/agent.mjs';
import { renderStepDebug, toolOutputs } from './lib/debug.mjs';
import {
  dateChecks,
  effects,
  sideEffectChecks,
  snapshot,
} from './lib/inspect.mjs';
import { createSandbox, harnessDir } from './lib/sandbox.mjs';

function parseArgs(argv) {
  const opts = { agent: 'claude', runs: 1, parallel: false, scenarios: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--agent') opts.agent = argv[++i];
    else if (arg === '--model') opts.model = argv[++i];
    else if (arg === '--effort') opts.effort = argv[++i];
    else if (arg === '--runs') opts.runs = Number(argv[++i]);
    else if (arg === '--parallel') opts.parallel = true;
    else if (arg === '--out') opts.out = argv[++i];
    else opts.scenarios.push(arg);
  }
  return opts;
}

const agentLabel = (agent) =>
  `${agent.kind} ${agent.model}${agent.effort ? ` (${agent.effort})` : ''}`;

// Claude reports dollars; Codex on a ChatGPT login reports only tokens.
const spend = ({ cost, tokens }) =>
  `${cost ? `$${cost.toFixed(3)} · ` : ''}${Math.round(tokens / 1000)}k tokens`;

const truncate = (text, max = 1500) =>
  text.length > max ? `${text.slice(0, max)}\n[...]` : text;

async function runScenario(scenario, { agent, runId, out }) {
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
  const debugRows = [];
  const report = [];
  let cost = 0;
  let tokens = 0;
  let stepIndex = 0;

  const t = {
    sandbox,
    agent,
    check(name, pass, detail = '') {
      report.at(-1).checks.push({ name, pass: Boolean(pass), detail });
      return Boolean(pass);
    },
    warn(message) {
      report.at(-1).warnings.push(message);
    },
    async step(label, { cwd, skill, args, answer, allow }) {
      stepIndex += 1;
      const entry = { label, skill, args, checks: [], warnings: [] };
      report.push(entry);
      const before = snapshot(sandbox);
      const transcript = join(
        transcripts,
        `${String(stepIndex).padStart(2, '0')}-${label.replace(/\W+/g, '-')}.jsonl`,
      );
      let result;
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
        entry.error = error.message;
        console.log(`  ${scenario.name} · ${label} · crashed`);
        throw error;
      }
      const after = snapshot(sandbox);
      const fx = effects(sandbox, before, after);
      Object.assign(entry, { result, fx });
      const debugName = transcript
        .split('/')
        .at(-1)
        .replace(/\.jsonl$/, '.md');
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

  let crashed = null;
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
    `Checks: ${checks.length - failed.length}/${checks.length} passed${crashed ? ` · CRASHED: ${crashed.message}` : ''}`,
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
        crashed: crashed?.message ?? null,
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
  .filter((f) => f.endsWith('.mjs'))
  .map((f) => f.replace(/\.mjs$/, ''));
const names = opts.scenarios.length ? opts.scenarios : available;
const unknown = names.filter((n) => !available.includes(n));
if (unknown.length) {
  console.error(`Unknown scenarios: ${unknown.join(', ')}`);
  console.error(`Available: ${available.join(', ')}`);
  process.exit(2);
}

if (!agentDefaults[opts.agent]) {
  console.error(`Unknown agent: ${opts.agent} (claude or codex)`);
  process.exit(2);
}
const agent = {
  kind: opts.agent,
  ...agentDefaults[opts.agent],
  ...(opts.model && { model: opts.model }),
  ...(opts.effort && { effort: opts.effort }),
};

const runId = Date.now().toString(36);
const out = opts.out ?? join(tmpdir(), 'goerwin-skills-e2e', runId);
const jobs = [];
for (const name of names) {
  const { default: scenario } = await import(`./scenarios/${name}.mjs`);
  for (let i = 1; i <= opts.runs; i++) {
    const tagged = { ...scenario, name: opts.runs > 1 ? `${name}-${i}` : name };
    jobs.push(() => runScenario(tagged, { agent, runId, out }));
  }
}

console.log(
  `Running ${jobs.length} scenario run(s) with ${agentLabel(agent)} in ${out}`,
);
const results = [];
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
  if (r.crashed) console.log(`      💥 ${r.crashed.message}`);
  console.log(`      ${join(r.sandbox.root, 'report.md')}`);
}
console.log(`\nTotal: ${spend(total)}`);
process.exit(results.some((r) => r.crashed || r.failed.length) ? 1 : 0);
