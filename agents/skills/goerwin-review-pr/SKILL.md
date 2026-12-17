---
name: goerwin-review-pr
description: Review someone else's PR in one blind pass, and triage the findings with the user. Never changes code or posts. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Review PR

Review the PR this worktree checks out, decide the findings with the user,
and leave the accepted ones for publish-feedback to post. Never change the
code or the task, or post anything.

## Prepare

1. Read the [task](#task): `task.md` holds the PR link. Stop and flag it when
   the PR's description doesn't say what it does and why.
2. `gh pr view LINK --json number,url,headRefOid,baseRefName`. When HEAD
   differs from `headRefOid`, run `git pull --ff-only`. Stop when that fails
   or there are changes outside `.task/`.

## Pass

Do one pass as in [Review](#review), before reading anything in
`.task/reviews/` or on the PR.

## Decide

1. Read everything already on the PR: inline comments
   (`gh api repos/OWNER/REPO/pulls/N/comments`), review summaries, and
   top-level comments (`gh pr view N --json reviews,comments`). Use them as
   context, since the author may have explained a choice there. A finding
   that repeats one is a `duplicate` with that comment's URL, so nothing is
   raised twice.
2. [Triage](#triage) with the user. The user decides every finding.

End with the findings counted by status. Suggest the next step as an action:
publish the feedback when findings are `accepted`.

[Include: review.md](../shared/review.md)

[Include: triage.md](../shared/triage.md)

[Include: finding.md](../shared/finding.md)

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)
