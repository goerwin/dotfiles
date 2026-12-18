---
name: goerwin-implement
description: Build what this worktree has waiting, the task's unbuilt acceptance criteria, the accepted entries in its triage file, failing PR checks, and conflicts with the base, with tests, then run the checks and commit. Never pushes or posts. Use only on your own branch, when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Implement

Build what's waiting on this branch, following the [code rules](#code). Never
push, open a PR, or post anything, and never change a decision.

1. Read the [task](#task). Stop on someone else's PR: its accepted findings
   are posted, not fixed.
2. Find what's waiting:
   - Each acceptance criterion, compared with the branch since its
     [base](#base): done (code and test exist and pass), partly done, or not
     started.
   - The `accepted` entries with no progress line in the
     [triage file](#triage-file), from its [listing](#listing). Read what
     each one is about: its finding in the review file, the PR comment at its
     URL, or, for the user's notes, the `fix` line alone. A `fix` line
     replaces the fix a finding or comment suggests.
   - With a PR whose head is HEAD, its failing checks (`gh pr checks`). Read
     each failure's log (`gh run view RUN --log-failed`).
   - Conflicts with the base
     (`git merge-tree --write-tree --quiet origin/BASE HEAD` fails).

   Say what you found, never redo finished work, and stop when nothing is
   waiting.
3. When there are uncommitted changes that you didn't make,
   ask whether they belong to the task before touching them. Never drop them.
4. Build the missing criteria and fix the entries at their root cause. Every
   acceptance criterion gets a test that fails without the change, or a named
   manual check when it can't be automated.
   Fix a failing check at its cause in the code. When it fails for a reason
   outside this branch (a flaky test, the CI setup, an outage), say so
   instead of working around it.

   Resolve conflicts by merging the base (`git merge origin/BASE`), never by
   rebasing. Keep what both sides meant; when a conflict forces a choice
   between their behaviors, ask the user.
5. When an entry can't be done, or needs a bigger change or a change of the
   task, ask the user. Without an answer, add a `deferred` line saying why,
   so triage decides it again.
6. Run the project's type checks, linters, and tests, and fix what fails.
7. Commit as often as the work needs, following the [git rules](#git), then
   add a `fixed` line with the commit to each fixed entry.

End with each acceptance criterion and the test or check that covers it, each
entry fixed or deferred, the checks you ran, and anything left. Suggest the
[next step](#next-step): review the code.

[Include: triage-file.md](../shared/triage-file.md)

[Include: read-task.md](../shared/read-task.md)

[Include: task-folder.md](../shared/task-folder.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)

[Include: outgoing.md#git](../shared/outgoing.md#git)

[Include: next-step.md](../shared/next-step.md)
