---
name: goerwin-task-address
description: Apply a branch's accepted task review findings to task.md (or the PR description) and confirm the result with the user. Never reviews or writes code. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task Address

Apply the findings marked accepted in the newest `# Reconcile` entry of the
branch's `task-ledger.md`. Start with the [target](#target) and read the
current [task](#task). Don't change the repository or start agents.

1. Verify each accepted finding still holds; skip ones the task already
   fixed.
2. If there are pending passes (`# Pass` entries that no `# Reconcile` entry
   lists under `covers`), list them and point to `goerwin-task-reconcile`;
   don't apply them.
3. Revise the task as in [Defining a task](#defining-a-task): an accepted
   finding can raise new questions, so ask them before writing.
4. Show what changed and save it once the user confirms. On a PR, follow
   [Task on a PR](#task-on-a-pr).
5. Append an `# Address` entry to `task-ledger.md` as in
   [Step entries](#step-entries).

End with what was applied. `goerwin-work status` shows the next step.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md](../shared/task.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: storage.md#storage](../shared/storage.md#storage)

[Include: storage.md#ledger](../shared/storage.md#ledger)
