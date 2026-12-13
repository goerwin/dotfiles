---
name: goerwin-review-pr
description: Review someone else's PR in one blind pass, triage the findings with the user, and post the accepted ones as one pending GitHub review after confirmation. Never changes code. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Review PR

Review the PR this worktree checks out, decide the findings with the user,
and post the accepted ones. Never change the code or the task.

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

## Post

Follow [outgoing](#outgoing). Draft one comment per `accepted` finding,
without finding IDs or severity.

1. Show the comments in one list and ask once. Each header is
   `Pending review · path:line · severity`, with a link to that line in the
   PR's diff: `PR_URL/files#diff-HASHRLINE`, where `HASH` is
   `printf '%s' PATH | shasum -a 256`.
2. Post them as one pending review, so the author sees nothing until the user
   submits it. Write the payload to a temp file outside the repository and
   run `gh api repos/OWNER/REPO/pulls/N/reviews --input FILE`:
   - `commit_id` is the PR's head. Leave out `event`, which keeps the review
     pending.
   - A comment goes inline (`path`, `line`, `side: RIGHT`, plus `start_line`
     for ranges) when its lines are in the diff. Otherwise it goes in the
     review's `body` as `` `path:line`: text ``.
   - GitHub allows one pending review per user on a PR. When one exists, stop
     and say so.
3. Mark each posted finding `posted`.

End with the PR link, what's pending, and what's still open. Remind the user
to submit the review on GitHub.

[Include: review.md](../shared/review.md)

[Include: triage.md](../shared/triage.md)

[Include: finding.md](../shared/finding.md)

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: code.md](../shared/code.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)
