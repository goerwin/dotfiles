---
name: goerwin-status
description: Say where this worktree's work stands and the next skill to run, from a quick look at its task, git, reviews, triage, and PR. Read-only. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Status

Say where the work in this worktree stands and which skill runs next. Look,
don't dig: the next skill checks the details. Don't change anything, run
tests, or post. Work only from what you read now, never from memory.

Look at:

- **Task:** whether `TASK/task.md` exists, and whether it holds only a PR
  link.
- **Git:** commits since the [base](#base), uncommitted changes, unpushed
  commits, and conflicts with the base
  (`git merge-tree --write-tree --quiet origin/BASE HEAD` fails).
- **Review:** the newest file in `TASK/reviews/` and its `commit`. Don't read
  its findings.
- **Triage:** the [triage file](#triage-file)'s [listings](#listing).
- **PR:** `gh pr view --json url,state,isDraft,author,headRefOid,reviews,comments`,
  failing or pending checks (`gh pr checks`), and feedback from others newer
  than the newest triage section: review summaries, top-level comments, and
  comments in unresolved threads (`gh api graphql`, `reviewThreads` with
  `isResolved` and each comment's `author` and `createdAt`).

Pick the next action: the first one that applies. Name it as in
[next step](#next-step), and never start it yourself.

On your own work:

1. PR merged or closed: nothing left; clean up the worktree.
2. No task: define the task.
3. No commits since the base, or `accepted` entries with no progress:
   implement.
4. Uncommitted changes: finish or commit them.
5. Conflicts with the base, or failing checks while HEAD is the PR's head:
   implement.
6. No review at HEAD: review. When every commit since the newest review has a
   `fixed` line, it's a fixes review (`/goerwin-review fixes`).
7. Untriaged findings, `deferred` entries, or new PR feedback: triage.
8. No PR, unpushed commits, or feedback entries not yet sent: publish.
9. Checks still running: wait for them.
10. Otherwise: nothing left; the PR waits on its reviewers. A draft PR counts
    too: marking it ready is the user's call, not a next step.

On someone else's PR (`task.md` holds only the link, and the author isn't
you):

1. PR merged or closed: nothing left; clean up the worktree.
2. HEAD differs from the PR's head: pull.
3. No review of the PR's head: review.
4. Untriaged findings, or `posted` entries with no triage section at the PR's
   head: triage.
5. `accepted` entries not yet posted: publish.
6. Otherwise: nothing left; the PR waits on its author.

Show it compactly:

~~~text
Task:    feat/calendar (full task)
Git:     5 commits since origin/main, clean, 2 unpushed
Review:  review-02 @ 3f2a1c9, 1 commit behind HEAD (fixes only)
Triage:  1 untriaged, 1 accepted to fix, 1 reply to send
PR:      #42, draft, open; checks: 1 pending; new feedback: 1 thread
Next:    /goerwin-review fixes
~~~

[Include: task-folder.md](../shared/task-folder.md)

[Include: base.md](../shared/base.md)

[Include: triage-file.md](../shared/triage-file.md)

[Include: next-step.md](../shared/next-step.md)
