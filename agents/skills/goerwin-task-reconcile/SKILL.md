---
name: goerwin-task-reconcile
description: Merge a branch's task review passes into one list of findings the user decides, and record it in the task ledger. Never reviews or edits the task beyond its Decisions. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task Reconcile

[Reconcile](#reconcile) the branch's `task-ledger.md`. The user decides every
finding: recommend accepting the ones that would make the work fail, wander,
or be built twice, and rejecting the rest. Don't change the repository or
GitHub; in `task.md`, change only the Decisions section, as in
[Rules](#rules). Start with the [target](#target) and verify findings against
the current [task](#task).

If there are no pending passes, say so; still check the current state against
the task when the user asks.

End with the reconcile entry and the next step: `goerwin-task-address` when
findings were accepted, or `goerwin-task-implement` when the task is ready.

[Include: lead.md](../shared/lead.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: reconcile.md](../shared/reconcile.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
