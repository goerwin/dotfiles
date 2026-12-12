---
name: goerwin-code-review-multiple
description: Start several code reviewers on different models in parallel, each adding a blind pass to the branch's ledger, and wait for them. Never reconciles, fixes, or posts. Use only when explicitly invoked.
argument-hint: "[PR URL | branch] with model:effort, … [adversarial | design]"
disable-model-invocation: true
---

# Goerwin Code Review Multiple

Start one `goerwin-code-review` agent per model as in
[Parallel reviews](#parallel-reviews), and wait for their passes. Give a
rubric only when the user names one. Don't review, reconcile, fix, or post
yourself, and don't read the passes' findings. When all passes are in, list
them and point to `goerwin-reconcile`.

[Include: parallel-reviews.md](../shared/parallel-reviews.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: agents.md](../shared/agents.md)

[Include: reports.md#storage](../shared/reports.md#storage)
