---
name: goerwin-task-review
description: Review a branch's task.md (goal, requirements, acceptance criteria, approach) in one blind pass and add it to the branch's task ledger. Reviews only; never edits the task. Use only when explicitly invoked.
argument-hint: "[branch | PR URL] [adversarial | design]"
disable-model-invocation: true
---

# Goerwin Task Review

Review the branch's task before it's built. Don't change the repository,
`task.md`, or GitHub; the only write is your pass in `task-ledger.md`. This
session is the only reviewer; never start other agents.

Review blind: don't read the ledgers or other reviewers' output.
`goerwin-task-reconcile` merges passes and drops repeats later.

Resolve the branch as in [Target](#target). A task can exist before its git
branch does; then read the code from the default branch. A thin or
incomplete task is what you report, not a reason to stop; stop only when
there's no task at all.

[Include: lead.md](../shared/lead.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

## Issues

Judge the task against the request and the code it touches. Verify every
claim it makes about current code. Report what would make the work fail,
wander, or be built twice, by area:

- **Goal:** unclear, or more than one problem, or not what the request asks.
- **Requirements:** missing, ambiguous, or contradictory; states, flows, and
  edge cases the goal implies but the task misses.
- **Scope:** "out of scope" excludes something the goal needs, or scope a
  reader would assume is left unsaid.
- **Acceptance criteria:** a requirement without one, a criterion nobody can
  run or observe, or one the approach doesn't say how to test.
- **Approach:** breaks the [code rules](#code) or the repository's
  `AGENTS.md`; reimplements what the codebase, platform, or a library already
  has; a simpler design that removes work; risks it doesn't name.
- **Assets:** a linked asset that's missing or contradicts the text.

Skip wording and style. Severity: high (the work would fail or be redone),
medium (it would wander or need a later fix), or low. Findings cite the
task's sections (`task.md#Requirements`) instead of file paths. Then append
your pass to `task-ledger.md` as in [Writing](#writing), with
`scope: task.md` and `merge_base: null`. End with the next step:
`goerwin-task-reconcile`.

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: findings.md](../shared/findings.md)

[Include: rubrics.md](../shared/rubrics.md)

[Include: storage.md](../shared/storage.md)
