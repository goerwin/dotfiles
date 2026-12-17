---
name: goerwin-publish-pr
description: Publish this branch after one confirmation: push it, open a draft PR or update the open PR's description, and send the drafted replies to PR feedback. Never changes code. Use only on your own branch, when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Publish PR

Send what this branch has waiting for GitHub, in one confirmation. Never
change the code or the task.

## Gather

1. Read the [task](#task). Stop when there are uncommitted changes outside
   `.task/`, or no commits since the [base](#base).
2. Look up the PR (`gh pr view --json number,url,author,title,body`). Stop
   when its author isn't you (`gh api user --jq .login`).
3. Collect what's waiting:
   - Commits not on the remote branch, or the whole branch when it was never
     pushed.
   - No PR: a new draft PR.
   - With a PR: a description that no longer matches the final diff.
   - [Replies](#replies) with `status: drafted`. Mark one `dropped`, with a
     note, when its thread is resolved or already has your answer.

   With nothing waiting, say so and stop.
4. With commits to push, run the project's type checks, linters, and tests.
   When any fail, say which and stop; never push failing work.

## Describe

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
the user added by hand.

For a new PR, list the task's assets the user may want to drag into the
description; `gh` can't upload them.

## Send

Follow [outgoing](#outgoing):

1. Show the push, the new PR or the description change, and each reply in
   one list, and ask once. Replies to review summaries and top-level comments
   go out as one PR comment that quotes a short line of each one it answers.
2. Send in this order, so replies can point at the pushed fix:
   1. `git push -u origin HEAD`.
   2. No PR: `gh pr create --draft --base BASE --title TITLE --body-file FILE`.
      With a changed description: `gh pr edit N --title TITLE --body-file FILE`.
      Write the body to a temp file outside the repository.
   3. Reply on each thread:

      ~~~sh
      gh api graphql -F id=THREAD_ID -F body=TEXT -f query='
        mutation($id: ID!, $body: String!) {
          addPullRequestReviewThreadReply(
            input: { pullRequestReviewThreadId: $id, body: $body }
          ) { comment { url } }
        }'
      ~~~

      Then post the PR comment: `gh pr comment N --body-file FILE`.
3. Mark each sent reply `sent` with its `url`.

Never resolve threads; that's the reviewer's call. Never mark the PR ready
for review unless the user asks.

End with the PR link and what was sent. Suggest the next step as an action.

[Include: replies.md](../shared/replies.md)

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)
