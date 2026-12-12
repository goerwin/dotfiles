---
name: goerwin-task-create
description: Define or refine a branch's task.md with the user (goal, requirements, acceptance criteria, approach) until it's clear enough to build. Never writes code. Use only when explicitly invoked.
argument-hint: "[request | branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task Create

[Define the task](#defining-a-task) with the user and save it as the branch's
`task.md` (see [Storage](#storage)). Don't write code, start agents, or create
the branch.

- **New work:** propose a conventional branch name (`feat/calendar`). The
  task's folder uses it before the branch exists.
- **An existing branch or PR:** resolve it as in [Target](#target), read its
  current task, and refine it. On a PR, follow
  [Task on a PR](#task-on-a-pr).

To apply accepted findings from task reviews, use `goerwin-task-address`
instead.

End with the path to `task.md` and the next step: `goerwin-task-review` to
review it, or `goerwin-task-implement` to build it.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#defining-a-task](../shared/task.md#defining-a-task)

[Include: task.md#task-on-a-pr](../shared/task.md#task-on-a-pr)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: storage.md#storage](../shared/storage.md#storage)
