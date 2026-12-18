---
name: goerwin-publish
description: Send what this worktree has waiting for GitHub after one confirmation. On your branch, push, open or update the PR, and reply to triaged feedback; on someone else's PR, post the accepted findings as one pending review. Never changes code. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Publish

Send everything waiting for GitHub in one confirmation, following
[outgoing](#outgoing). Never change the code, the task, or a decision.

Read the [task](#task) and look up the PR
(`gh pr view --json number,url,author,title,body,headRefOid`). On your own
branch (no PR, or its author is `gh api user --jq .login`), follow
[Your branch](#your-branch); otherwise follow
[Someone else's PR](#someone-elses-pr). With nothing waiting, say so and
stop.

End with the PR link, what was sent, and what still waits. Suggest the
[next step](#next-step).

## Your branch

### Gather

1. Stop when there are uncommitted changes, or no commits
   since the [base](#base).
2. Collect what's waiting:
   - Commits not on the remote branch, or the whole branch when it was never
     pushed.
   - No PR: a new draft PR. With a PR: a title or description that no longer
     matches the final diff.
   - Feedback entries in the [triage file](#triage-file) with no `sent` or
     `dropped` line, from its [listing](#listing): `pushed back`,
     `question`, and `accepted` once it has its `fixed` line. Mention
     accepted ones still waiting on implement. Add a `dropped` line when a
     thread was resolved or answered meanwhile.
3. With commits to push, run the project's type checks, linters, and tests.
   When any fail, say which and stop; never push failing work.

### Describe

Write the PR's title and body from the task and the final diff, without
copying the task:

- **Title:** a Conventional Commits subject (`feat: add calendar view`).
- **Body:** what changes and why, the notable changes, and how it was tested.
  Leave out the task's private notes and everything [outgoing](#outgoing)
  forbids.
- Check it against the diff: it contradicts nothing in the code, and it
  mentions removed or renamed exports and changed defaults.

With a PR, keep its title and body when they still hold. Otherwise change
only what's wrong or missing, and keep the rest as written, including what
the user added by hand. For a new PR, list the task's assets the user may
want to drag into the description; `gh` can't upload them.

Write each reply from its entry: what the fix did for `accepted` ("Fixed" is
often enough), the reason for `pushed back`, and the question for
`question`. Replies to review summaries and top-level comments go out as one
PR comment that quotes a short line of each one it answers.

### Send

1. Show the push, the new PR or the description change, and each reply in
   one list, and ask once.
2. Push first, so replies can point at the fix: `git push -u origin HEAD`.
3. No PR: `gh pr create --draft --base BASE --title TITLE --body-file FILE`.
   With a changed description: `gh pr edit N --title TITLE --body-file FILE`.
4. Reply on each thread, then post the PR comment
   (`gh pr comment N --body-file FILE`):

   ~~~sh
   gh api graphql -F id=THREAD_ID -F body=TEXT -f query='
     mutation($id: ID!, $body: String!) {
       addPullRequestReviewThreadReply(
         input: { pullRequestReviewThreadId: $id, body: $body }
       ) { comment { url } }
     }'
   ~~~

5. Add a `sent` line with its URL to each answered entry.

Write bodies to temp files outside the repository. Keep each command's whole
output, never cut by `tail` or `head`: the URL it returns is the `sent` line.
Never post a test or a probe; to check what went out, read the PR back. Never
edit or delete what's already posted: say what went wrong and leave it to the
user. Never resolve threads; that's the reviewer's call. Never mark the PR
ready for review unless the user asks.

## Someone else's PR

1. Collect the `accepted` entries with no `posted` line, from the triage
   file's [listing](#listing): findings and the user's notes.
2. Stop when HEAD differs from the PR's `headRefOid`: the entries point at
   lines of HEAD. Suggest pulling and reviewing again.
3. Draft one comment per entry, from its `fix` line when it has one,
   without IDs or severity. A user's note keeps their meaning and wording as
   closely as [outgoing](#outgoing) allows. Show them in one list and ask once. Each
   header is `Pending review · path:line · severity` (no severity for
   notes), with a link to that
   line in the PR's diff: `PR_URL/files#diff-HASHRLINE`, where `HASH` is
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
5. Add a `posted` line to each posted entry, and remind the user to submit
   the review on GitHub.

[Include: triage-file.md](../shared/triage-file.md)

[Include: read-task.md](../shared/read-task.md)

[Include: task-folder.md](../shared/task-folder.md)

[Include: base.md](../shared/base.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)

[Include: next-step.md](../shared/next-step.md)
