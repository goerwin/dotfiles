---
name: goerwin-work
description: Lead a branch's work from any point as a state machine; work out the current state from the task, its recorded work, git, and PR, hand each step to a separate agent running its goerwin skill, and talk to the user until there's a ready draft PR. "status" only shows the state. Never edits code itself. Use only when explicitly invoked.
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
  read code or reviews, or edit files: read `status` and agents' reports,
  pick the next step, and talk to the user.
- Make technical calls yourself. Ask the user only about the task, findings
  that would change it, facts you can't find, and anything that leaves the
  machine.

## State

Work out the state only from `status`, never from memory, guesses, or
reading code. Before every step, run
`node scripts/work.mjs status [--branch NAME|PR]` (see [Storage](#storage)).
It reads the [task](#task), the branch's work, git, and the PR, and prints
the fields the rows below check. Don't run these checks yourself. If it
fails, or its output contradicts what an agent reported, stop and show the
user.

The first row that matches is the state, and its step is the only next one.
Run steps marked "you" yourself; hand every other step to an agent.

**Your own work** (a new request, or a branch or PR you can push to):

| # | State | Next step |
| --- | --- | --- |
| T1 | No task (`task` is null) | `goerwin-task-create` (you) |
| T2 | No finished task pass (`task_work.passes` is 0) | Task review round |
| T3 | `task_work.untriaged` or `task_work.accepted` isn't empty | `goerwin-task-address` (you) |
| T4 | `task_work.fixed_since_newest_pass` isn't empty | Task review round |
| C0 | No checkout (`checkout` is null) | Create it as in [Agents](#agents) |
| C1 | `code_work.implemented` is false, `git.uncommitted` isn't 0, `git.head_changed` is true, or `code_work.task_changed_since_implemented` is true | `goerwin-task-implement` |
| C2 | No finished code pass since the build (`code_work.passes` is 0) | Code review round |
| C3 | `code_work.untriaged` or `code_work.accepted` isn't empty, or `pr.unimported_comments` isn't 0 | `goerwin-code-address` |
| C4 | `code_work.fixed_since_newest_pass` isn't empty | Code review round |
| C5 | The user asked for a mutation test, `git.test_files` isn't empty, and `code_work.mutation_pass_since_implemented` is false | `goerwin-code-mutation-test`, once the user confirms |
| C6 | No PR, or `git.unpushed` isn't 0 | `goerwin-code-publish` |
| - | None of the above | Done: the work is pushed to a draft PR with nothing left to triage |

When the user said "no task review", skip T2 to T4. Mutation tests take a
long time: run one only when the user asked for it, and confirm before each
run. If the user declines, treat C5 as not matching. Otherwise, when the diff
touches tests, list a mutation test among the follow-ups at the end.

The usual flow, as a map only; the table decides the state. The task:

```mermaid
flowchart LR
  C["Create<br>T1"] --> R["Review round<br>T2"]
  R --> A["Address<br>T3"]
  A -->|high or medium fixed, T4| R
  A -->|nothing else| D(["Code"])
```

The code:

```mermaid
flowchart LR
  I["Implement<br>C0-C1"] --> R["Review round<br>C2"]
  R --> A["Address<br>C3"]
  A -->|high or medium fixed, C4| R
  A -->|nothing else| M["Mutation test<br>C5, only if asked"]
  M -. its pass .-> A
  M --> P["Publish<br>C6"]
  P -. PR comments, C3 .-> A
  P --> D(["Done"])
```

A changed task, or code changed outside the steps, goes back to implement.

**Someone else's PR** (`pr.yours` is false):

| # | State | Next step |
| --- | --- | --- |
| O1 | No finished code pass at the PR's head (`code_work.pass_at_pr_head` is false) | Code review round |
| O2 | `code_work.untriaged` isn't empty | `goerwin-triage`, with the user deciding (it posts the accepted findings) |
| - | None of the above | Done |

Never implement, address, or publish on someone else's PR.

Say the state and the fields that decided it, then run its step. After each
step, run `status` again. If the same step ends twice in a row without
recording anything, or the status fits no row, stop and ask the user. An
unfinished pass means a reviewer stopped partway: check its agent before
starting another.

**Status:** with `status` in the request, show the status, the state, and the
next step, then stop without running anything.

## Rounds

A round is the passes started before their reports were triaged; `rounds`
in `status` counts them (for the code, since the build).

- **Task review round:** run `goerwin-task-review` with the
  [reviewers](#reviewers) in parallel. Task findings are always the user's
  call: `goerwin-task-address` asks them.
- **Code review round:** run `goerwin-code-review` with the reviewers in
  parallel. In the first round since the build (`code_work.rounds` is 0)
  with two or more reviewers, give one the design rubric and one the
  adversarial rubric, and alternate the rest; with one reviewer, use design.
  Later rounds use the adversarial rubric. Pass findings that would change
  the task to the user in one batch per round.
- **Limits:** before a task round when `task_work.rounds` is already 3, or a
  code round when `code_work.rounds` is 5, ask the user whether to go on. If
  not, list the findings left open and treat that row as not matching. Don't
  let repeated reviews cause scope creep.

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
  stuck, send one or two lines the same way: the pass, findings, commits, or PR link
  you made, or why you stopped. Don't start other agents."
- Without `$HC_TERMINAL_ID`, leave out the `hc send` parts: agents ask and
  report in their own terminal. When `hc wait` returns, read the agent's
  screen (`hc read`) and answer with `hc send <agent>`.
- Confirm it's running the right program in the right folder and received its
  prompt. If it shows a trust or approval prompt, leave it for the user and
  say so. A timeout doesn't prove failure: check whether it started before
  doing anything else, and never launch a duplicate.
- Only one agent changes the checkout at a time: `goerwin-task-implement`,
  `goerwin-code-address`, `goerwin-code-publish`, and `goerwin-code-mutation-test`
  (it mutates files). Reviewers and `goerwin-triage` only read; run them
  together, but never while an editing agent runs.
- Answer an agent's question yourself when the task, `status`, or earlier
  answers settle it. Otherwise ask the user and send back the answer. Never
  approve anything that leaves the machine without the user.
- When an agent reports, check `status` shows its result before moving on: a
  new finished pass, fewer untriaged reports or accepted findings, a new
  HEAD, or the PR. If it's missing, read the agent's screen before deciding, and
  never start a duplicate.
- Close each agent once you've read its result.

End with the PR link, the storage folder, the open and accepted findings,
and any follow-ups.

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: storage.md#storage](../shared/storage.md#storage)
