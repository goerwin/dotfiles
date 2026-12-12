---
name: goerwin-address
description: Apply a branch's accepted review findings and its PR threads, run the checks, and post replies after confirmation. Never reviews or edits the task. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Address

[Address](#address) the branch's decided findings. Work in the branch's local
worktree: a PR link only identifies the branch, so resolve it as in
[Target](#target) but always take the local work, without asking. Only use
this on a branch you can push to.

End with what was applied, pushed back, and left waiting, plus the checks you
ran.

<!-- include: github.md -->

<!-- include: target.md -->

<!-- include: task.md#Task -->

<!-- include: address.md -->

<!-- include: outcomes.md -->

<!-- include: ../../AGENTS.md#Code -->

<!-- include: criteria.md -->

<!-- include: reports.md#Storage -->
