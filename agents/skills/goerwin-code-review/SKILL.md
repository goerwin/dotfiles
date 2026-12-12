---
name: goerwin-code-review
description: Review the code of a branch, PR, or uncommitted work in one blind pass and add it to the branch's ledger. Reviews only; never fixes or posts. Use only when explicitly invoked.
argument-hint: "[PR URL | branch] [adversarial | design]"
disable-model-invocation: true
---

# Goerwin Code Review

Review the code against its task. Don't change the repository, `task.md`, or
GitHub; the only write is your pass in the ledger. This session is the only
reviewer; never start other agents.

Review blind: don't read the ledger, PR comments, or other reviewers' output.
`goerwin-reconcile` merges passes and drops repeats later.

<!-- include: target.md -->

<!-- include: task.md#Task -->

<!-- include: diff-base.md -->

## Review

Read the repository's `AGENTS.md`, `.github/copilot-instructions.md`,
`.github/instructions/*`, and any docs or skills they reference. When that
guidance contradicts the code's established patterns, follow the code and
note the conflict. Read callers and surrounding code to establish behavior,
and run focused checks when they establish a finding. Then append your pass
to the ledger as in [Writing](#writing).

<!-- include: ../../AGENTS.md#Code -->

<!-- include: criteria.md -->

<!-- include: findings.md -->

<!-- include: probes.md -->

<!-- include: rubrics.md -->

<!-- include: reports.md -->
