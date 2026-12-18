---
name: goerwin-review
description: Review this worktree's branch or PR against its task in one blind pass and save the findings in its task folder. Never fixes, decides, posts, or reads other reviews. Use only when explicitly invoked.
argument-hint: "[fixes | commit range | paths]"
disable-model-invocation: true
---

# Goerwin Review

Review the change in this worktree in one blind pass. The worktree sets the
scope: someone else's PR, or your branch since its [base](#base). An argument
narrows it to a commit range or paths. `fixes` narrows it to the commits since
the newest review: read only that review file's `commit` line, never its
findings, and review those commits with the code around them.

1. Read the [task](#task). Stop when there's none. On someone else's PR (the
   task holds only its link), also stop and flag it when the description
   doesn't say what the PR does and why.
2. Stop when there are uncommitted changes (`git status --porcelain`): a
   review must match a commit.
3. With a PR, compare HEAD with its head (`gh pr view --json headRefOid`).
   On someone else's PR, run `git pull --ff-only` when they differ, and stop
   when that fails. On yours, warn and review the local code, since that's
   what you'll publish.
4. [Review](#review).

End with the review file's path, a one-line assessment, and the findings
counted by severity. Suggest the [next step](#next-step): triage the findings.

[Include: review.md](../shared/review.md)

[Include: review-file.md](../shared/review-file.md)

[Include: read-task.md](../shared/read-task.md)

[Include: task-folder.md](../shared/task-folder.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)

[Include: next-step.md](../shared/next-step.md)
