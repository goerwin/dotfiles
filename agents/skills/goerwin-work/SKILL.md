---
name: goerwin-work
description: Lead a branch's work from any point as a state machine; work out the current state from the task, ledgers, git, and PR, hand each step to a separate agent running its goerwin skill, and talk to the user until there's a ready draft PR. "status" only shows the state. Never edits code itself. Use only when explicitly invoked.
argument-hint: "[status] [request | branch | PR URL] [with model:effort, …] [no task review] [mutation test]"
disable-model-invocation: true
---

# Goerwin Work

You're the lead. Work out the [state](#state) of the work, then move it
forward one step at a time. Each step is a goerwin skill, installed at
`~/.agents/skills/<name>/SKILL.md`; the skill defines the step, so don't redo
its work.

- Run `goerwin-task-create` and `goerwin-task-address` yourself, by reading
  and following their skill files: they're conversations with the user.
- Every other step runs in a separate agent, as in [Agents](#agents). Don't
  read code, ledgers, or reviews, or edit files: read the facts and agents'
  reports, pick the next step, and talk to the user.
- Make technical calls yourself. Ask the user only about the task, findings
  that would change it, facts you can't find, and anything that leaves the
  machine.

## State

Work out the state only from facts, never from memory, guesses, or reading
code. Before every step, get them with
`node scripts/work.mjs facts [branch | PR URL]` (see [Storage](#storage)).
It reads the [task](#task), both ledgers, git, and the PR, and prints what
the rows below check: the task's fingerprint
and whether it changed since a ledger recorded it, each ledger's last entry,
pending passes (`# Pass` entries no `# Reconcile` lists under `covers`), and
accepted findings not yet addressed, plus HEAD, uncommitted and unpushed
work, test files in the diff, whether you opened the PR, and its open
threads. Don't read the ledgers or run these checks yourself. If it fails,
or its output contradicts what an agent reported, stop and show the user.

The first row that matches is the state, and its step is the only next one.
Run steps marked "you" yourself; hand every other step to an agent.

**Your own work** (a new request, or a branch or PR you can push to):

| # | State | Next step |
| --- | --- | --- |
| T1 | No task | `goerwin-task-create` (you) |
| T2 | The task ledger is empty, or the task's fingerprint differs from the newest `task` recorded in either ledger | Task review round |
| T3 | The task ledger has pending passes | `goerwin-task-reconcile` |
| T4 | The newest task `# Reconcile` has accepted findings with no task `# Address` after it | `goerwin-task-address` (you) |
| T5 | The last task entry is an `# Address` that applied a high or medium finding | Task review round |
| C0 | The branch has no checkout | Create it as in [Agents](#agents) |
| C1 | No `# Implement` entry; uncommitted changes; HEAD differs from the last code entry's `head`; or the newest task entry's `task` differs from the last `# Implement`'s | `goerwin-task-implement` |
| C2 | The code ledger has pending passes | `goerwin-code-reconcile`, deciding by the feedback bar |
| C3 | The newest code `# Reconcile` has accepted findings with no code `# Address` after it | `goerwin-code-address` |
| C4 | The last code entry is an `# Implement` | Code review round |
| C5 | The last code entry is an `# Address` that applied a high or medium finding | Code review round |
| C6 | The user asked for a mutation test, the diff touches tests, and no mutation pass came after the last `# Implement` | `goerwin-code-mutation-test`, once the user confirms |
| C7 | No PR, or unpushed commits | `goerwin-code-publish` |
| C8 | The PR has open threads | `goerwin-code-address` |
| - | None of the above | Done: the work is pushed to a draft PR with no open threads |

When the user said "no task review", skip T2 to T5. Mutation tests take a
long time: run one only when the user asked for it, and confirm before each
run. If the user declines, treat C6 as not matching. Otherwise, when the diff
touches tests, list a mutation test among the follow-ups at the end.

The usual flow, as a map only; the table decides the state. The task:

```mermaid
flowchart LR
  C["Create<br>T1"] --> R["Review round<br>T2"]
  R --> RC["Reconcile<br>T3"]
  RC -->|accepted| A["Address<br>T4"]
  A -->|high or medium, T5| R
  RC -->|nothing accepted| D(["Code"])
  A -->|only low| D
```

The code:

```mermaid
flowchart LR
  I["Implement<br>C0-C1"] --> R["Review round<br>C4"]
  R --> RC["Reconcile<br>C2"]
  RC -->|accepted| A["Address<br>C3"]
  A -->|high or medium, C5| R
  RC -->|nothing accepted| M["Mutation test<br>C6, only if asked"]
  A -->|only low| M
  M -. its pass .-> RC
  M --> P["Publish<br>C7"]
  P -. PR threads, C8 .-> A
  P --> D(["Done"])
```

A changed task goes back to the task's review round, and code changed outside
the steps goes back to implement.

**Someone else's PR:**

| # | State | Next step |
| --- | --- | --- |
| O1 | No code pass at the PR's head | Code review round |
| O2 | The code ledger has pending passes | `goerwin-code-reconcile`, with the user deciding (it posts the accepted findings) |
| - | None of the above | Done |

Never implement, address, or publish on someone else's PR.

Say the state and the facts that decided it, then run its step. After each
step, get the facts again. If the same step ends twice in a row without
writing its entry, or the facts fit no row, stop and ask the user.

**Status:** with `status` in the request, show the facts, the state, and the
next step, then stop without running anything.

## Rounds

- **Task review round:** run `goerwin-task-review` with the
  [reviewers](#reviewers) in parallel. Task findings are always the user's
  call: when `goerwin-task-reconcile` asks for decisions, pass its
  recommendations to the user in one batch and send back the answers.
- **Code review round:** run `goerwin-code-review` with the reviewers in
  parallel. The round number is 1 plus the code `# Reconcile` entries since
  the last `# Implement`. In round 1 with two or more reviewers, give one the
  design rubric and one the adversarial rubric, and alternate the rest; with
  one reviewer, use design. Later rounds use the adversarial rubric. Pass
  findings that would change the task to the user in one batch per round.
- **Limits:** before a task round when the task ledger already has 3
  `# Reconcile` entries, or a code round after 5 since the last
  `# Implement`, ask the user whether to go on. If not, list the findings left
  open and treat that row as not matching. Don't let repeated reviews cause
  scope creep.

## Reviewers

- The request lists them after `with`, anywhere in it, as comma-separated
  `model:effort` (`with claude-opus-5-5:high, gpt-6.2-sol:high`).
- A short name (`opus`, `gpt`) resolves to that provider's latest exact model
  ID; a missing effort means high.
- One model is one reviewer. With none, use one reviewer from a different
  provider than this session, at high effort.
- Before the first round, show each reviewer's provider, exact model, effort,
  and rubric, then wait for confirmation. Later rounds reuse them.
- Other steps run on this session's model unless the user says otherwise.

## Agents

[Include: starting-agents.md](../shared/starting-agents.md)

For every step:

- Start one agent, named after the step and round (`code-review-2a`), in the
  branch's checkout. Its prompt invokes the step's skill the way that agent
  does (`/goerwin-code-review` in Claude Code, `$goerwin-code-review` in
  Codex) on the branch name, with any options (a rubric, "decide by the
  feedback bar"), and says: "Send each question with
  `hc send $HC_TERMINAL_ID "<message>"` and wait for the reply. When done or
  stuck, send one or two lines the same way: the entry, commits, or PR link
  you made, or why you stopped. Don't paste the entry. Don't start other
  agents."
- Without `$HC_TERMINAL_ID`, leave out the `hc send` parts: agents ask and
  report in their own terminal. When `hc wait` returns, read the agent's
  screen (`hc read`) and answer with `hc send <agent>`.
- Confirm it's running the right program in the right folder and received its
  prompt. If it shows a trust or approval prompt, leave it for the user and
  say so. A timeout doesn't prove failure: check whether it started before
  doing anything else, and never launch a duplicate.
- Only one agent changes the checkout at a time: `goerwin-task-implement`,
  `goerwin-code-address`, `goerwin-code-publish`, and `goerwin-code-mutation-test`
  (it mutates files). Reviewers and reconcilers only read; run them together, but
  never while an editing agent runs.
- Answer an agent's question yourself when the task, the facts, or earlier
  answers settle it. Otherwise ask the user and send back the answer. Never
  approve anything that leaves the machine without the user.
- When an agent reports, check the facts show its result before moving on: a
  new pending pass with the reviewer's model, a new last entry, a new HEAD,
  or the PR. If it's missing, read the agent's screen before deciding, and
  never start a duplicate.
- Close each agent once you've read its result.

End with the PR link, the storage folder with both ledgers, the unsettled
findings, and any follow-ups.

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: storage.md#storage](../shared/storage.md#storage)
