---
name: goerwin-task
description: Define or refine a branch's task.md with the user (goal, requirements, acceptance criteria, approach) until it's clear enough to build, including accepted task findings. Never writes code. Use only when explicitly invoked.
argument-hint: "[task | branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task

[Define the task](#defining-a-task) and save it as the branch's `task.md`
(see [Storage](#storage)). Don't write code or start agents, and don't create
the branch for new work.

- **New work:** propose a branch name; the task's folder uses it before the
  branch exists.
- **An existing branch or PR:** resolve it as in [Target](#target) and refine
  its task. On a PR, the description is the task: draft its changes and ask
  before editing it, and keep `task.md` cut down as in
  [Defining a task](#defining-a-task).
- **Accepted task findings** in the ledger's newest `# Reconcile` entry: apply
  them, then confirm the result with the user.

End with the path to `task.md` and how to start the work, e.g.
`$goerwin-babysit BRANCH`.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md](../shared/task.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: storage.md#storage](../shared/storage.md#storage)
