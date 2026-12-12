---
name: goerwin-code-review
description: Review the code of a branch, PR, or uncommitted work in one blind pass and add it to the branch's code ledger. Reviews only; never fixes or posts. Use only when explicitly invoked.
argument-hint: "[PR URL | branch] [adversarial | design]"
disable-model-invocation: true
---

# Goerwin Code Review

Review the code against its task. Don't change the repository, `task.md`, or
GitHub; the only write is your pass in `code-ledger.md`. This session is the
only reviewer; never start other agents.

Review blind: don't read the ledgers, PR comments, or other reviewers' output.
`goerwin-code-reconcile` merges passes and drops repeats later.

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: base.md](../shared/base.md)

## Review

Draft your pass as in [Pass entries](#pass-entries) with
`--skill goerwin-code-review --scope .`, or the paths you were asked to
review. Read the repository's `AGENTS.md`, `.github/copilot-instructions.md`,
`.github/instructions/*`, and any docs or skills they reference. When that
guidance contradicts the code's established patterns, follow the code and
note the conflict. Read callers and surrounding code to establish behavior,
and run focused checks when they establish a finding.

Look for the [issues](#issues), run the [probes](#probes), and apply the
[rubric](#rubrics) when one was given. Then append your pass to
`code-ledger.md` as in [Writing](#writing). End with the next step:
`goerwin-code-reconcile`.

[Include: code.md](../shared/code.md)

[Include: standards.md](../shared/standards.md)

[Include: findings.md](../shared/findings.md)

[Include: probes.md](../shared/probes.md)

[Include: rubrics.md](../shared/rubrics.md)

[Include: storage.md](../shared/storage.md)
