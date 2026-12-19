// Turns a step's transcript into a readable timeline for tuning the skills:
// the agent's reasoning, what it said, each command with its output, and
// where the effort went (time, tool calls, failures, repeats).

import { readFileSync } from 'node:fs';
import type { Turn } from './agent.ts';
import type { Agent } from './sandbox.ts';

// A transcript line, Claude's or Codex's, as far as this reads it.
type Block = {
  type: string;
  id?: string;
  text?: string;
  thinking?: string;
  name?: string;
  input?: Record<string, string | undefined>;
  tool_use_id?: string;
  content?: string | Block[];
  is_error?: boolean;
};
type Event = {
  type: string;
  subtype?: string;
  message?: { content?: Block[] };
  result?: string;
  duration_ms?: number;
  item?: {
    type: string;
    text?: string;
    phase?: string;
    command?: string;
    aggregated_output?: string;
    exit_code?: number;
    changes?: { kind: string; path: string }[];
  };
};
// A timeline entry. Tool entries get their output once it arrives.
type Entry = {
  type: 'turn' | 'thinking' | 'say' | 'tool' | 'reply';
  text?: string;
  kind?: 'command' | 'tool';
  output?: string;
  failed?: boolean;
  exitCode?: number;
  reads?: string[];
  phase?: string;
  ms?: number;
};

const outputLines = 30;

function clip(text: string | undefined, lines = outputLines) {
  const all = String(text ?? '')
    .trimEnd()
    .split('\n');
  if (all.length <= lines) return all.join('\n');
  return `${all.slice(0, lines).join('\n')}\n[... ${all.length - lines} more lines]`;
}

function readEvents(path: string): Event[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

function claudeResultText(content: Block['content']) {
  if (typeof content === 'string') return content;
  return (content ?? [])
    .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
    .join('\n');
}

function describeClaudeTool(block: Block): Entry {
  const input = block.input ?? {};
  if (block.name === 'Bash') {
    return { type: 'tool', kind: 'command', text: input.command };
  }
  const target = input.file_path ?? input.path ?? input.pattern ?? '';
  const text = `${block.name} ${target}`.trim();
  const reads = block.name === 'Read' ? [target] : [];
  return { type: 'tool', kind: 'tool', text, reads };
}

function claudeTimeline(events: Event[]) {
  const entries: Entry[] = [];
  const tools = new Map<string | undefined, Entry>();
  for (const event of events) {
    if (event.type === 'system' && event.subtype === 'init') {
      entries.push({ type: 'turn' });
    } else if (event.type === 'assistant') {
      for (const block of event.message?.content ?? []) {
        if (block.type === 'thinking' && block.thinking?.trim()) {
          entries.push({ type: 'thinking', text: block.thinking });
        } else if (block.type === 'text' && block.text?.trim()) {
          entries.push({ type: 'say', text: block.text });
        } else if (block.type === 'tool_use') {
          const entry = describeClaudeTool(block);
          tools.set(block.id, entry);
          entries.push(entry);
        }
      }
    } else if (event.type === 'user') {
      for (const block of event.message?.content ?? []) {
        if (block.type !== 'tool_result') continue;
        const entry = tools.get(block.tool_use_id);
        if (!entry) continue;
        entry.output = claudeResultText(block.content);
        entry.failed = Boolean(block.is_error);
      }
    } else if (event.type === 'result') {
      entries.push({
        type: 'reply',
        text: event.result ?? '',
        ms: event.duration_ms,
      });
    }
  }
  return entries;
}

function codexTimeline(events: Event[]) {
  const entries: Entry[] = [];
  for (const event of events) {
    if (event.type === 'turn.started') entries.push({ type: 'turn' });
    const item = event.item;
    if (event.type !== 'item.completed' || !item) continue;
    if (item.type === 'reasoning' && item.text?.trim()) {
      entries.push({ type: 'thinking', text: item.text });
    } else if (item.type === 'agent_message') {
      entries.push({ type: 'say', text: item.text, phase: item.phase });
    } else if (item.type === 'command_execution') {
      entries.push({
        type: 'tool',
        kind: 'command',
        text: item.command,
        output: item.aggregated_output,
        failed: item.exit_code !== 0,
        exitCode: item.exit_code,
      });
    } else if (item.type === 'file_change') {
      for (const change of item.changes ?? []) {
        entries.push({
          type: 'tool',
          kind: 'tool',
          text: `${change.kind} ${change.path}`,
        });
      }
    }
  }
  // Codex has no result event: its final answer is the turn's reply.
  for (const entry of entries) {
    if (entry.type === 'say' && entry.phase === 'final_answer') {
      entry.type = 'reply';
    }
  }
  return entries;
}

// Files a command reads, roughly: cat/sed/head/tail arguments that look like
// paths.
function readsOf(entry: Entry) {
  if (entry.reads) return entry.reads;
  if (entry.kind !== 'command') return [];
  return [
    ...String(entry.text).matchAll(
      /\b(?:cat|sed -n '[^']*'|head(?: -n? ?\d+)?|tail(?: -n? ?\d+)?)\s+("?[\w~./$-]+\.\w+"?)/g,
    ),
  ].map((m) => (m[1] ?? '').replaceAll('"', ''));
}

// What each tool call returned: what actually reached the agent.
export function toolOutputs(transcript: string, agentKind: Agent) {
  const events = readEvents(transcript);
  const entries =
    agentKind === 'codex' ? codexTimeline(events) : claudeTimeline(events);
  return entries
    .filter((e) => e.type === 'tool')
    .map((e) => ({ call: e.text, output: e.output ?? '' }));
}

export function stepStats(entries: Entry[], turns: Turn[]) {
  const tools = entries.filter((e) => e.type === 'tool');
  const counts = (list: (string | undefined)[]) => {
    const map = new Map<string | undefined, number>();
    for (const item of list) map.set(item, (map.get(item) ?? 0) + 1);
    return [...map].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  };
  return {
    turns: turns.length,
    seconds: Math.round(turns.reduce((sum, t) => sum + (t.ms ?? 0), 0) / 1000),
    tokens: turns.reduce((sum, t) => sum + (t.tokens ?? 0), 0),
    toolCalls: tools.length,
    failed: tools.filter((t) => t.failed),
    repeatedCommands: counts(
      tools.filter((t) => t.kind === 'command').map((t) => t.text),
    ),
    rereadFiles: counts(tools.flatMap(readsOf)),
  };
}

export function renderStepDebug({
  label,
  skill,
  args,
  agentKind,
  transcript,
  turns,
}: {
  label: string;
  skill: string;
  args?: string;
  agentKind: Agent;
  transcript: string;
  turns: Turn[];
}) {
  const events = readEvents(transcript);
  const entries =
    agentKind === 'codex' ? codexTimeline(events) : claudeTimeline(events);
  const stats = stepStats(entries, turns);
  const lines = [
    `# ${label}`,
    '',
    `\`${skill}${args ? ` ${args}` : ''}\``,
    '',
    `- ${stats.turns} turn(s), ${stats.seconds}s, ${Math.round(stats.tokens / 1000)}k tokens`,
    `- ${stats.toolCalls} tool calls, ${stats.failed.length} failed`,
  ];
  if (stats.repeatedCommands.length) {
    lines.push('- Repeated commands:');
    for (const [cmd, n] of stats.repeatedCommands) {
      lines.push(`  - ${n}× \`${clip(cmd, 1).slice(0, 160)}\``);
    }
  }
  if (stats.rereadFiles.length) {
    lines.push(
      `- Files read more than once: ${stats.rereadFiles.map(([f, n]) => `${f} (${n}×)`).join(', ')}`,
    );
  }
  lines.push('');

  let turn = 0;
  for (const entry of entries) {
    if (entry.type === 'turn') {
      const prompt = turns[turn]?.prompt ?? '';
      turn += 1;
      lines.push(
        `## Turn ${turn}`,
        '',
        `> ${prompt.replace(/\n/g, '\n> ')}`,
        '',
      );
    } else if (entry.type === 'thinking') {
      lines.push(`💭 _${(entry.text ?? '').trim().replace(/\n+/g, ' ')}_`, '');
    } else if (entry.type === 'say') {
      lines.push(`💬 ${(entry.text ?? '').trim()}`, '');
    } else if (entry.type === 'tool') {
      const mark = entry.failed ? '❌' : '🔧';
      const exit = entry.exitCode ? ` (exit ${entry.exitCode})` : '';
      lines.push(`${mark} \`\`\`${entry.kind === 'command' ? 'sh' : ''}`);
      lines.push(String(entry.text).trimEnd(), '```');
      if (entry.output?.trim()) {
        lines.push(`<details><summary>output${exit}</summary>`, '', '```');
        lines.push(clip(entry.output), '```', '</details>');
      }
      lines.push('');
    } else if (entry.type === 'reply') {
      lines.push('### Reply', '', (entry.text ?? '').trim(), '');
    }
  }
  return { markdown: lines.join('\n'), stats };
}
