---
name: goerwin-work-status
description: Report where this worktree's work stands and the next action, from its task, reviews, git, and PR. Read-only. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Work Status

Report where the work in this worktree stands. Don't change anything, run
tests, or post. Work only from what you read now, never from memory.

Gather:

- **Task:** whether `.task/task.md` exists, and whether it's a full task or
  only a PR link, as in [Task](#task).
- **Acceptance criteria**, for a full task: each one done (code and test
  exist), partly done, or not started, from the diff against the
  [base](#base).
- **Git:** commits since the base, uncommitted changes outside `.task/`, and
  unpushed commits.
- **Reviews:** each file in `.task/reviews/` with its `commit` and number of
  findings. Flag reviews whose `commit` isn't HEAD as stale.
- **Triage:** from the [triage file](#triage-file)'s [listing](#listing), the
  untriaged findings, and the entries by decision and progress.
- **PR:** `gh pr view --json url,isDraft,author,headRefOid`, the number of
  unresolved review threads, and review summaries or top-level comments you
  haven't commented after.

Pick the next action: the first one that applies.

On your own work:

1. No task: define the task.
2. Acceptance criteria not done, or `accepted` entries with no progress:
   implement.
3. Uncommitted changes: finish or commit them.
4. No review of HEAD: review.
5. Untriaged findings, `deferred` entries, or PR feedback not in the triage
   file: triage.
6. No PR, unpushed commits, or feedback entries not yet sent: publish.
7. Otherwise: nothing left; the PR waits on its reviewers.

On someone else's PR (`task.md` holds only the link, and the author isn't
you):

1. HEAD differs from the PR's head: pull.
2. No review of the PR's head: review.
3. Untriaged findings: triage.
4. `accepted` findings not yet posted: publish.
5. Otherwise: nothing left; the PR waits on its author.

Show it compactly:

~~~text
Task:     feat/calendar (full task)
Criteria: 3 done, 1 partly (AC4 has no test), 0 not started
Git:      5 commits since origin/main, clean, 2 unpushed
Reviews:  review-01 @ 3f2a1c9 (stale): 3 findings
          review-02 @ HEAD: 2 findings
Triage:   1 untriaged; 2 accepted (1 fixed), 1 rejected, 1 pushed back (sent)
PR:       #42, draft, 1 unresolved thread
Next:     triage the new finding and the thread
~~~

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: triage-file.md](../shared/triage-file.md)
