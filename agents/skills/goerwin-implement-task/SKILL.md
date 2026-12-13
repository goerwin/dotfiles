---
name: goerwin-implement-task
description: Build this worktree's task with tests, run the project's checks, and commit. Never pushes or posts. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Implement Task

Build the [task](#task) following the [code rules](#code). Never push, open a
PR, or post anything.

1. Read the task. Compare the branch with its [base](#base) and check each
   acceptance criterion: done (code and test exist and pass), partly done, or
   not started. Say what you found, and never redo finished work.
2. When there are uncommitted changes outside `.task/` that you didn't make,
   ask whether they belong to the task before touching them. Never drop them.
3. Build what's missing. Every acceptance criterion gets a test that fails
   without the change, or a named manual check when it can't be automated.
4. Run the project's type checks, linters, and tests, and fix what fails.
5. Commit the work once, following the [git rules](#git).

End with each acceptance criterion and the test or check that covers it, the
checks you ran, and anything left. Suggest the next step: review the code.

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)

[Include: outgoing.md#git](../shared/outgoing.md#git)
