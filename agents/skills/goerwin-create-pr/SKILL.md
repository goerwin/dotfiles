---
name: goerwin-create-pr
description: Push this branch and open a draft PR with a description written from its task, after confirmation. Stops when a PR already exists. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Create PR

Open a draft PR for the branch in this worktree.

1. Stop when the branch already has a PR (`gh pr view --json url` succeeds),
   and show its link.
2. Read the [task](#task). Stop when there are uncommitted changes outside
   `.task/`, or no commits since the [base](#base).
3. Run the project's type checks, linters, and tests. When any fail, say
   which and stop; never push failing work.
4. Write the PR from the task and the final diff, without copying the task:
   - **Title:** a Conventional Commits subject (`feat: add calendar view`).
   - **Body:** what changes and why, the notable changes, and how it was
     tested. Leave out the task's private notes and everything
     [outgoing](#outgoing) forbids.
   - Check it against the diff: it contradicts nothing in the code, and it
     mentions removed or renamed exports and changed defaults.
5. List the task's assets the user may want to drag into the description;
   `gh` can't upload them.
6. Show the push, the title, and the body in one list and ask once. Then run
   `git push -u origin HEAD` and
   `gh pr create --draft --base BASE --title TITLE --body-file FILE`, with the
   body in a temp file outside the repository.

End with the PR link. Suggest the next step as an action.

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: outgoing.md#outgoing](../shared/outgoing.md#outgoing)
