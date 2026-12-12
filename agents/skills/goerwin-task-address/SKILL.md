---
name: goerwin-task-address
description: Triage a branch's task review reports with the user, apply the accepted findings to task.md (or the PR description), and confirm the result. Never reviews or writes code. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task Address

Decide the branch's task findings with the user, then apply the accepted
ones. Start with the [target](#target) and read the current [task](#task).
Don't change the repository or start agents.

1. [Triage](#triage) the task reports. The user decides every finding:
   recommend accepting the ones that would make the work fail, wander, or be
   built twice, and rejecting the rest.
2. With nothing accepted, say so and stop.
3. Revise the task as in [Defining a task](#defining-a-task): an accepted
   finding can raise new questions, so ask them before writing.
4. Show what changed and save it once the user confirms. On a PR, follow
   [Task on a PR](#task-on-a-pr).
5. Record what you applied with `node scripts/work.mjs fix FINDING...`.

End with what was applied. `goerwin-work status` shows the next step.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md](../shared/task.md)

[Include: triage.md](../shared/triage.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: storage.md#storage](../shared/storage.md#storage)
