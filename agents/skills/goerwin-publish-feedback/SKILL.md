---
name: goerwin-publish-feedback
description: Post this worktree's decided feedback after one confirmation: the accepted findings as one pending review on someone else's PR, or the drafted replies on your own PR. Never changes code. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Publish Feedback

Post the feedback already decided in `.task/`, in one confirmation. Never
review, decide, or change the code or the task.

## Gather

1. Read the [task](#task). Look up the PR
   (`gh pr view --json number,url,author,headRefOid`), and stop when there's
   none.
2. On your own PR (its author is `gh api user --jq .login`), follow
   [Replies](#send-replies). Otherwise follow [Review](#send-a-review).

With nothing to post, say so and stop.

## Send replies

1. Collect the [replies](#replies) with `status: drafted`. Mark one `dropped`,
   with a note, when its thread is resolved or already has your answer.
2. Stop when there are unpushed commits or uncommitted changes outside
   `.task/`: replies describe pushed code. Suggest publishing the PR first.
3. Follow [outgoing](#outgoing). Show the replies in one list and ask once.
   Replies to review summaries and top-level comments go out as one PR comment
   that quotes a short line of each one it answers.
4. Reply on each thread:

   ~~~sh
   gh api graphql -F id=THREAD_ID -F body=TEXT -f query='
     mutation($id: ID!, $body: String!) {
       addPullRequestReviewThreadReply(
         input: { pullRequestReviewThreadId: $id, body: $body }
       ) { comment { url } }
     }'
   ~~~

   Then post the PR comment: `gh pr comment N --body-file FILE`, with the body
   in a temp file outside the repository.
5. Mark each sent reply `sent` with its `url`.

Never resolve threads; that's the reviewer's call.

## Send a review

1. Collect the `accepted` findings, using [the list](#listing-findings).
2. Stop when HEAD differs from the PR's `headRefOid`: the findings point at
   lines of HEAD. Suggest reviewing the PR again, which pulls and rechecks
   them.
3. Follow [outgoing](#outgoing). Draft one comment per finding, from its
   `fix` line when it has one, without finding IDs or severity. Show the
   comments in one list and ask once. Each header is
   `Pending review · path:line · severity`, with a link to that line in the
   PR's diff: `PR_URL/files#diff-HASHRLINE`, where `HASH` is
   `printf '%s' PATH | shasum -a 256`.
4. Post them as one pending review, so the author sees nothing until the user
   submits it. Write the payload to a temp file outside the repository and
   run `gh api repos/OWNER/REPO/pulls/N/reviews --input FILE`:
   - `commit_id` is the PR's head. Leave out `event`, which keeps the review
     pending.
   - A comment goes inline (`path`, `line`, `side: RIGHT`, plus `start_line`
     for ranges) when its lines are in the diff. Otherwise it goes in the
     review's `body` as `` `path:line`: text ``.
   - GitHub allows one pending review per user on a PR. When one exists, stop
     and say so.
5. Mark each posted finding `posted`.

Remind the user to submit the review on GitHub.

End with the PR link, what was posted, and what's still waiting. Suggest the
next step as an action.

[Include: replies.md](../shared/replies.md)

[Include: finding.md#statuses](../shared/finding.md#statuses)

[Include: finding.md#listing-findings](../shared/finding.md#listing-findings)

[Include: read-task.md](../shared/read-task.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)
