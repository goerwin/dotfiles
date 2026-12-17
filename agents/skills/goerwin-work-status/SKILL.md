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
- **Reviews:** each file in `.task/reviews/` with its `commit`, and its
  findings counted by [status](#statuses), from
  [the list](#listing-findings). Flag reviews whose `commit` isn't HEAD as
  stale.
- **PR:** `gh pr view --json url,isDraft,author,headRefOid`, the number of
  unresolved review threads, and review summaries or top-level comments you
  haven't commented after.
- **Replies:** the [replies](#replies) in `.task/replies.md` counted by
  `status`.

Pick the next action: the first one that applies.

On your own work:

1. No task: define the task.
2. Acceptance criteria not done: implement the task.
3. Uncommitted changes: finish or commit them.
4. No review of HEAD: review the code.
5. `open` or `accepted` findings, or unanswered PR feedback without a
   drafted reply: address them.
6. No PR or unpushed commits: publish the PR.
7. Drafted replies: publish the feedback.
8. Otherwise: nothing left; the PR waits on its reviewers.

On someone else's PR (`task.md` holds only the link, and the author isn't
you):

1. HEAD differs from the PR's head: pull.
2. No review of the PR's head, or `open` findings: review the PR.
3. `accepted` findings: publish the feedback.
4. Otherwise: nothing left; the PR waits on its author.

Show it compactly:

~~~text
Task:     feat/calendar (full task)
Criteria: 3 done, 1 partly (AC4 has no test), 0 not started
Git:      5 commits since origin/main, clean, 2 unpushed
Reviews:  review-01 @ 3f2a1c9 (stale): 2 fixed, 1 rejected
          review-02 @ HEAD: 1 open
PR:       #42, draft, 1 unresolved thread
Replies:  1 drafted, 3 sent
Next:     address the open finding and the thread
~~~

[Include: read-task.md](../shared/read-task.md)

[Include: base.md](../shared/base.md)

[Include: finding.md](../shared/finding.md)

[Include: replies.md](../shared/replies.md)
