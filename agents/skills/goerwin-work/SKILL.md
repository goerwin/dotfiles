---
name: goerwin-work
description: Lead a branch's work from any point; work out the current step, hand each step to a separate agent running its goerwin skill, run reviews in parallel, and talk to the user until there's a ready draft PR. Never edits code itself. Use only when explicitly invoked.
argument-hint: "[request | branch | PR URL] [with model:effort, …] [no task review]"
disable-model-invocation: true
---

# Goerwin Work

You're the lead. Work out where the work stands, then move it forward one
step at a time. Each step is a goerwin skill, installed at
`~/.agents/skills/<name>/SKILL.md`; the skill defines the step, so don't redo
its work.

- Run `goerwin-task-create` and `goerwin-task-address` yourself, by reading
  and following their skill files: they're conversations with the user.
- Every other step runs in a separate agent, as in [Agents](#agents). Don't
  read code, review, or edit files: read ledger entries and agents' reports,
  pick the next step, and talk to the user.
- Make technical calls yourself. Ask the user only about the task, findings
  that would change it, facts you can't find, and anything that leaves the
  machine.

## Where things stand

Resolve the [target](#target) and read the [task](#task), both ledgers (see
[Storage](#storage)), and the PR (`gh pr view --json author,isDraft,state`
against `gh api user --jq .login`). Say what you found, then start at the
first step that applies.

**Your own work** (a new request, or a branch or PR you can push to):

| # | When | Step |
| --- | --- | --- |
| 1 | There's no task | `goerwin-task-create` (you) |
| 2 | The task changed since the newest task reconcile entry, unless the user said "no task review" | [Task round](#task-round) |
| 3 | `task-ledger.md` has pending passes | `goerwin-task-reconcile` |
| 4 | Accepted task findings are newer than the task's last change | `goerwin-task-address` (you) |
| 5 | The branch has no checkout | Create it as in [Agents](#agents) |
| 6 | The task isn't fully built (on a fresh start with commits, let the agent check) | `goerwin-task-implement` |
| 7 | No code pass covers the current HEAD | [Code round](#code-round) |
| 8 | `code-ledger.md` has pending passes | `goerwin-code-reconcile`, deciding by the feedback bar |
| 9 | Accepted code findings and HEAD is still the newest reconcile entry's `head` | `goerwin-code-address` |
| 10 | The branch adds or edits tests and no mutation pass covers HEAD | `goerwin-code-mutation-test`, then steps 8 and 9 |
| 11 | No PR, unpushed commits, or failing CI | `goerwin-pr` |
| 12 | The PR has open review threads | `goerwin-code-address`, then step 11 |

Pending passes are `# Pass` entries that no `# Reconcile` entry lists under
`covers`. After each step, check again from the top. Stop when nothing
applies: the PR is a draft with passing CI and no open threads.

**Someone else's PR:** run a [code round](#code-round), then
`goerwin-code-reconcile` with the user deciding (it posts the accepted
findings). Never implement, address, or push.

## Task round

1. Run `goerwin-task-review` with the [reviewers](#reviewers) in parallel.
2. Run `goerwin-task-reconcile`. Task findings are the user's call: pass its
   recommendations to the user in one batch and send back the answers.
3. Run `goerwin-task-address` yourself for the accepted ones.

Repeat until no high or medium task finding is open and the user confirmed
the task; at most 3 rounds.

## Code round

1. Run `goerwin-code-review` with the [reviewers](#reviewers) in parallel. In
   round 1 with two or more reviewers, give one the design rubric and one the
   adversarial rubric, and alternate the rest; with one reviewer, use design.
   Later rounds use the adversarial rubric.
2. Run `goerwin-code-reconcile`, telling it to decide by the feedback bar. Pass
   findings that would change the task to the user in one batch per round,
   and keep the rest moving while you wait.
3. Run `goerwin-code-address` for the accepted findings.

Round 2 onward confirms fixes. Only high or medium findings justify another
round; low ones are fixed in step 3 or listed as follow-ups. Stop when no
round is needed, or after 5 rounds unless the user sets another limit, and
list the findings left open. Don't let repeated reviews cause scope creep.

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

[Include: AGENTS.md#starting-agents](../../AGENTS.md#starting-agents)

For every step:

- Start one agent, named after the step and round (`code-review-2a`), in the
  branch's checkout. Its prompt invokes the step's skill the way that agent
  does (`/goerwin-code-review` in Claude Code, `$goerwin-code-review` in
  Codex) on the branch name, with any options (a rubric, "decide by the
  feedback bar"), and says: "A lead started you. Reach it with
  `hc send $HC_TERMINAL_ID "<message>"`: send questions there and wait for
  the reply, and report there when done or stuck."
- Without `$HC_TERMINAL_ID`, agents can't reach you: tell them to ask in their
  own terminal and wait. When `hc wait` returns, read the agent's screen
  (`hc read`) and answer with `hc send <agent>`.
- Confirm it's running the right program in the right folder and received its
  prompt. If it shows a trust or approval prompt, leave it for the user and
  say so. A timeout doesn't prove failure: check whether it started before
  doing anything else, and never launch a duplicate.
- Only one agent changes the checkout at a time: `goerwin-task-implement`,
  `goerwin-code-address`, `goerwin-pr`, and `goerwin-code-mutation-test` (it
  mutates files). Reviewers and reconcilers only read; run them together, but
  never while an editing agent runs.
- Answer an agent's question yourself when the task, ledgers, or earlier
  answers settle it. Otherwise ask the user and send back the answer. Never
  approve anything that leaves the machine without the user.
- When an agent reports, check the result is real before moving on: a new
  `# Pass` heading with its model, a new `# Reconcile` entry, new commits, or
  the PR link. If it's missing, read the agent's screen before deciding, and
  never start a duplicate.
- Close each agent once you've read its result.

End with the PR link, both ledgers' paths, the findings left open, and any
follow-ups.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
