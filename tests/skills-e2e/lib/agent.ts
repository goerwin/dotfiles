// Runs one skill step as a headless agent session in the sandbox (Claude or
// Codex), then plays the user: while the agent's last message asks
// something, it resumes the session with the step's scripted answer.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Agent,
  codexPrefix,
  pluginName,
  type Sandbox,
  sh,
} from './sandbox.ts';

// The agent a run uses: which one, its model, and Codex's reasoning effort.
export type AgentConfig = { kind: Agent; model: string; effort?: string };
export type Turn = {
  prompt: string;
  text: string;
  isError: boolean;
  cost: number;
  tokens: number;
  tools: string[];
  ms: number;
};
export type StepResult = Awaited<ReturnType<typeof runStep>>;
type Session = { id: string; started: boolean };
type TurnInput = {
  sandbox: Sandbox;
  cwd: string;
  prompt: string;
  session: Session;
  agent: AgentConfig;
  transcript: string;
};
type Runner = {
  invoke(skill: string, args: string): string;
  turn(input: TurnInput): Promise<Omit<Turn, 'prompt' | 'ms'>>;
};

// The stream-json events of `claude -p`, as far as this reads them.
type ClaudeEvent = {
  type: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
    output_tokens?: number;
  };
  message?: {
    content?: {
      type: string;
      name?: string;
      input?: Record<string, string | undefined>;
    }[];
  };
};
// The --json events of `codex exec`.
type CodexItem = {
  type: string;
  text?: string;
  phase?: string;
  command?: string;
  changes?: { kind: string; path: string }[];
};
type CodexEvent = {
  type: string;
  thread_id?: string;
  item?: CodexItem;
  usage?: { input_tokens?: number; output_tokens?: number };
};

const turnTimeoutMs = 20 * 60 * 1000;

// The models the skills run on day to day. Cheaper ones (--model haiku,
// --model gpt-6-luna) make a stress test of how clear the wording is.
export const agentDefaults: Record<Agent, Omit<AgentConfig, 'kind'>> = {
  claude: { model: 'sonnet' },
  codex: { model: 'gpt-5.6-terra', effort: 'high' },
};

// Claude logs in with a long-lived token, since the sandbox HOME has no
// Claude login: CLAUDE_CODE_OAUTH_TOKEN, or the keychain item the README
// explains.
let token: string | undefined;
function claudeToken() {
  if (token) return token;
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
    return token;
  }
  try {
    token = sh('security', [
      'find-generic-password',
      '-s',
      'goerwin-skills-e2e',
      '-a',
      'claude',
      '-w',
    ]);
    return token;
  } catch {
    throw new Error(
      'No Claude token for the sandbox. Run `claude setup-token`, then ' +
        '`security add-generic-password -U -s goerwin-skills-e2e -a claude -w` ' +
        'and paste it (see tests/skills-e2e/README.md).',
    );
  }
}

// Spawns one agent process and collects its JSON lines.
// It runs inside the sandbox.
function spawnJson<Event>(
  command: string,
  args: string[],
  {
    sandbox,
    cwd,
    transcript,
    env = {},
  }: Pick<TurnInput, 'sandbox' | 'cwd' | 'transcript'> & {
    env?: Record<string, string>;
  },
): Promise<{ events: Event[]; code: number | null; stderr: string }> {
  const [cmd, wrapped] = sandbox.wrap(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, wrapped, {
      cwd,
      env: { ...sandbox.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), turnTimeoutMs);
    let buffer = '';
    let stderr = '';
    const events: Event[] = [];
    child.stdout.on('data', (chunk: Buffer) => {
      appendFileSync(transcript, chunk);
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          // A non-JSON line; the transcript keeps it anyway.
        }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ events, code, stderr });
    });
  });
}

// A Claude config folder per step, so no step sees another one's sessions,
// history, or memory; the turns of one step share it.
function freshConfig(sandbox: Sandbox, session: Session) {
  const dir = join(sandbox.root, 'claude-config', session.id);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(sandbox.globalRules, join(dir, 'CLAUDE.md'));
  }
  return dir;
}

const claude: Runner = {
  invoke: (skill, args) => `/${pluginName}:${skill}${args ? ` ${args}` : ''}`,
  async turn({ sandbox, cwd, prompt, session, agent, transcript }) {
    const args = [
      '-p',
      prompt,
      '--model',
      agent.model,
      '--plugin-dir',
      sandbox.pluginDir,
      '--dangerously-skip-permissions',
      // Summarized thinking in the transcript, for the debug timelines.
      '--settings',
      JSON.stringify({ showThinkingSummaries: true }),
      '--output-format',
      'stream-json',
      '--verbose',
      ...(session.started
        ? ['--resume', session.id]
        : ['--session-id', session.id]),
    ];
    const { events, code, stderr } = await spawnJson<ClaudeEvent>(
      'claude',
      args,
      {
        sandbox,
        cwd,
        transcript,
        env: {
          CLAUDE_CODE_OAUTH_TOKEN: claudeToken(),
          CLAUDE_CONFIG_DIR: freshConfig(sandbox, session),
          // No notes carried from one step to the next.
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
        },
      },
    );
    const result = events.findLast((e) => e.type === 'result');
    if (!result) throw new Error(`claude exited ${code}: ${stderr}`);
    // A usage limit (or other API error) is a crash, not an answer.
    if (result.is_error && /\blimit\b|API Error/i.test(result.result ?? '')) {
      throw new Error(`claude stopped: ${result.result}`);
    }
    session.started = true;
    const tools: string[] = [];
    for (const event of events) {
      if (event.type !== 'assistant') continue;
      for (const block of event.message?.content ?? []) {
        if (block.type !== 'tool_use') continue;
        const input = block.input ?? {};
        if (block.name === 'Bash') tools.push(`$ ${input.command}`);
        else if (block.name === 'Skill') tools.push(`skill ${input.skill}`);
        else {
          const target = input.file_path ?? input.path ?? input.pattern ?? '';
          tools.push(`${block.name} ${target}`.trim());
        }
      }
    }
    const usage = result.usage ?? {};
    return {
      text: result.result ?? '',
      isError: Boolean(result.is_error),
      cost: result.total_cost_usd ?? 0,
      tokens:
        (usage.input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.output_tokens ?? 0),
      tools,
    };
  },
};

const codex: Runner = {
  invoke: (skill, args) => `$${codexPrefix}${skill}${args ? ` ${args}` : ''}`,
  async turn({ sandbox, cwd, prompt, session, agent, transcript }) {
    const options = [
      '-m',
      agent.model,
      '-c',
      `model_reasoning_effort=${agent.effort}`,
      // Reasoning summaries in the transcript, for the debug timelines.
      '-c',
      'model_reasoning_summary=detailed',
      '-c',
      'hide_agent_reasoning=false',
      '--json',
      '--dangerously-bypass-approvals-and-sandbox',
      '--skip-git-repo-check',
    ];
    const args = session.started
      ? ['exec', 'resume', ...options, session.id, prompt]
      : ['exec', ...options, prompt];
    const { events, code, stderr } = await spawnJson<CodexEvent>(
      'codex',
      args,
      { sandbox, cwd, transcript },
    );
    const thread = events.find((e) => e.type === 'thread.started');
    if (thread?.thread_id) session.id = thread.thread_id;
    session.started = true;
    const items = events
      .filter((e) => e.type === 'item.completed')
      .flatMap((e) => (e.item ? [e.item] : []));
    const messages = items.filter((i) => i.type === 'agent_message');
    const final =
      messages.findLast((m) => m.phase === 'final_answer') ?? messages.at(-1);
    const failed = events.find(
      (e) => e.type === 'turn.failed' || e.type === 'error',
    );
    // A failed turn (such as a usage limit) is a crash, not an answer.
    if (!final || failed) {
      throw new Error(
        `codex exited ${code}: ${failed ? JSON.stringify(failed) : stderr.slice(-2000)}`,
      );
    }
    const tools: string[] = [];
    for (const item of items) {
      if (item.type === 'command_execution') tools.push(`$ ${item.command}`);
      if (item.type === 'file_change') {
        for (const change of item.changes ?? []) {
          const verb = change.kind === 'add' ? 'Write' : 'Edit';
          tools.push(`${verb} ${change.path}`);
        }
      }
    }
    const usage = events.findLast((e) => e.type === 'turn.completed')?.usage;
    return {
      text: final.text ?? '',
      isError: Boolean(failed),
      cost: 0,
      tokens: (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0),
      tools,
    };
  },
};

const runners: Record<Agent, Runner> = { claude, codex };

// Whether the agent's last message waits on the user: a question, numbered
// questions, a request to reply or confirm, or the 🔴 status line.
export function looksLikeQuestion(text: string) {
  const tail = text.trim().split('\n').slice(-12).join('\n');
  return (
    /\?\s*(\*\*)?\s*$/m.test(tail) ||
    /\*\*Q\d+/.test(text) ||
    /🔴|waiting on your?\b|\b(reply|answer|say)\b[^\n]*\byes\b|\bconfirm\b/i.test(
      tail,
    )
  );
}

// The agent's "Next:" line, where a skill names the next step, or else the end
// of its last message.
export function nextLine(text: string) {
  return (
    text.match(/^.*\bNext\b\**:.*$/im)?.[0] ??
    text.trim().split('\n').slice(-3).join(' ')
  );
}

// answer(text, n) returns the user's reply to the agent's n-th message, or
// null when the step is done.
export async function runStep({
  sandbox,
  cwd,
  skill,
  args = '',
  answer = () => null,
  agent,
  transcript,
}: Omit<TurnInput, 'prompt' | 'session'> & {
  skill: string;
  args?: string;
  answer?: (text: string, n: number) => string | null | undefined;
}) {
  const runner = runners[agent.kind];
  const session: Session = { id: randomUUID(), started: false };
  const turns: Turn[] = [];
  let prompt = runner.invoke(skill, args);
  for (let n = 0; ; n++) {
    const started = Date.now();
    const turn = await runner.turn({
      sandbox,
      cwd,
      prompt,
      session,
      agent,
      transcript,
    });
    turns.push({ prompt, ...turn, ms: Date.now() - started });
    const reply = turn.isError ? null : answer(turn.text, n);
    if (!reply) break;
    prompt = reply;
  }
  return {
    turns,
    text: turns.at(-1)?.text ?? '',
    cost: turns.reduce((sum, t) => sum + t.cost, 0),
    tokens: turns.reduce((sum, t) => sum + t.tokens, 0),
    tools: turns.flatMap((t) => t.tools),
  };
}
