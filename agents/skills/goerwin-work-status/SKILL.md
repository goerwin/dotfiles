---
name: goerwin-work-status
description: Report where this worktree's work stands and the next action, from its task, reviews, git, and PR. Read-only. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Work Status

Report where the work in this worktree stands. Don't change anything, run
tests, or post. Work only from what you read now, never from memory.

Gather:

- **Task:** whether `TASK/task.md` exists, and whether it's a full task or
  only a PR link, as in [Task](#task).
- **Acceptance criteria**, for a full task: each one done (code and test
  exist), partly done, or not started, from the diff against the
  [base](#base).
- **Git:** commits since the base, uncommitted changes,
  unpushed commits, and conflicts with the base
  (`git merge-tree --write-tree --quiet origin/BASE HEAD` fails).
- **Reviews:** each file in `TASK/reviews/` with its `commit` and number of
  findings. Flag reviews whose `commit` isn't HEAD as stale, and say whether
  the commits since the newest one only fix triaged entries.
- **Triage:** from the [triage file](#triage-file)'s [listing](#listing), the
  untriaged findings, and the entries by decision and progress.
- **PR:** `gh pr view --json url,state,isDraft,author,headRefOid`, its
  checks (`gh pr checks`) by failing, pending, and passing, the number of
  unresolved review threads, and review summaries or top-level comments you
  haven't commented after.

Pick the next action: the first one that applies. Name it as in
[next step](#next-step), and never start it yourself.

On your own work:

1. PR merged or closed: nothing left; clean up the worktree.
2. No task: define the task.
3. Acceptance criteria not done, or `accepted` entries with no progress:
   implement.
4. Uncommitted changes: finish or commit them.
5. Conflicts with the base, or failing checks while HEAD is the PR's head:
   implement.
6. No review of HEAD: review. When the commits since the newest review only
   fix triaged entries, it's a fixes review (`/goerwin-review fixes`), but
   it's still needed.
7. Untriaged findings, `deferred` entries, or PR feedback not in the triage
   file: triage.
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
Task:     feat/calendar (full task)
Criteria: 4 done, 0 partly, 0 not started
Git:      5 commits since origin/main, clean, 2 unpushed
Reviews:  review-01 @ 3f2a1c9 (stale): 3 findings
          review-02 @ HEAD: 2 findings
Triage:   1 untriaged; 2 accepted (1 fixed), 1 rejected, 1 pushed back (sent)
PR:       #42, draft, open, 1 unresolved thread
Checks:   5 passing
Next:     triage the new finding and the thread
~~~

[Include: read-task.md](../shared/read-task.md)

[Include: task-folder.md](../shared/task-folder.md)

[Include: base.md](../shared/base.md)

[Include: triage-file.md](../shared/triage-file.md)

[Include: next-step.md](../shared/next-step.md)
