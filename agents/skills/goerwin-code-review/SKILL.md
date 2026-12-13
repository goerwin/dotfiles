---
name: goerwin-code-review
description: Review this worktree's branch against its task in one blind pass and save the findings in .task/reviews/. Never fixes, posts, or reads other reviews. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Code Review

Review the whole branch in this worktree in one blind pass.

1. Read the [task](#task). Stop when there's none.
2. Stop when there are uncommitted changes outside `.task/`
   (`git status --porcelain -- . ':(exclude).task'`): a review must match a
   commit.
3. With a PR, warn when HEAD differs from the PR's head
   (`gh pr view --json headRefOid`), then continue with the local code.
4. [Review](#review).

End with the review file's path, a one-line assessment, and the findings
counted by severity. Suggest the next step: address the findings.

[Include: review.md](../shared/review.md)

[Include: finding.md](../shared/finding.md)

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)
