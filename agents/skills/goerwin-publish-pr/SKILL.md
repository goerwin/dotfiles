---
name: goerwin-publish-pr
description: Publish this branch after one confirmation: push it, and open a draft PR or update the open PR's title and description. Never changes code or posts comments. Use only on your own branch, when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Publish PR

Push this branch and open or update its PR, in one confirmation. Never
change the code or the task, or post comments; publish-feedback does that.

## Gather

1. Read the [task](#task). Stop when there are uncommitted changes outside
   `.task/`, or no commits since the [base](#base).
2. Look up the PR (`gh pr view --json number,url,author,title,body`). Stop
   when its author isn't you (`gh api user --jq .login`).
3. Collect what's waiting:
   - Commits not on the remote branch, or the whole branch when it was never
     pushed.
   - No PR: a new draft PR.
   - With a PR: a title or description that no longer matches the final
     diff.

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

1. Show the push and the new PR or the description change in one list, and
   ask once.
2. Run `git push -u origin HEAD`.
3. No PR: `gh pr create --draft --base BASE --title TITLE --body-file FILE`.
   With a changed description: `gh pr edit N --title TITLE --body-file FILE`.
   Write the body to a temp file outside the repository.

Never mark the PR ready for review unless the user asks.

End with the PR link and what was sent. Suggest the next step as an action:
publish the feedback when `.task/replies.md` has `drafted` replies.

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)
