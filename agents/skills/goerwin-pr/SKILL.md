---
name: goerwin-pr
description: Push a branch, open its draft PR from task.md or update the existing one, then watch CI and fix failures the branch causes. Never reviews or implements the task. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin PR

Publish the branch's work. Work in the branch's local checkout: resolve it as
in [Target](#target), taking the local work, without asking. Only use this on
your own branch; never push to someone else's PR.

1. Read the [task](#task). Run the project's type checks, linters, and tests.
   Fix failures the branch causes; when that takes more than a small fix,
   stop and point to `goerwin-task-implement`.
2. Compare the PR description (or the one you'd generate from `task.md`:
   what changed and why), changeset, and docs against the final code.
3. Show everything that would leave the machine, then ask once:
   - **No PR:** push and open a draft PR (`gh pr create --draft`) with the
     description generated from `task.md`. Then cut `task.md` down as in
     [Task on a PR](#task-on-a-pr).
   - **A PR:** push, and update the description if the change made it wrong.
     Leave its draft or ready state as it is.
4. Wait for CI (`gh pr checks --watch`). Fix failures the branch causes and
   push the fixes to the same branch; the approved push covers them. Report
   failures the branch didn't cause instead of working around them.

End with the PR link, the CI result, and anything left.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: task.md#task-on-a-pr](../shared/task.md#task-on-a-pr)

[Include: base.md](../shared/base.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: standards.md](../shared/standards.md)

[Include: storage.md#storage](../shared/storage.md#storage)
