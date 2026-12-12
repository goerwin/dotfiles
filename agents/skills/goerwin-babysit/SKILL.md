---
name: goerwin-babysit
description: Take your own work from a task to a ready draft PR in one run; settle the task, review it, implement, loop code reviews by models from different providers with fixes, wait for CI, and finish with a draft PR or pushed replies. Use only when explicitly invoked.
argument-hint: "[task | branch | PR URL] [with model:effort, …] [no task review]"
disable-model-invocation: true
---

# Goerwin Babysit

Take your own work to a ready state in one run. This session implements;
the reviewers are separate agents (see [Parallel reviews](#parallel-reviews)),
and it never reviews its own work. Make the technical decisions yourself; ask
the user only about the task and facts you can't find. Never use this on
someone else's PR, since it pushes; point to `goerwin-code-review-multiple`
and `goerwin-reconcile` instead.

[Include: github.md](../shared/github.md)

## Starting point

Use what the user gave; with nothing given, use the current branch and its PR.

- **A task on the default branch:** [define it](#defining-a-task) here, with
  the branch name. Then fetch, create the worktree with
  `wt switch --create --base DEFAULT BRANCH`, and start a babysit agent in it
  as in [Starting agents](#starting-agents), with a prompt that invokes this
  skill on the branch, passes the models and options, and says the task is
  confirmed. Confirm it started, then end your turn.
- **A branch or PR:** resolve it as in [Target](#target), taking the local
  work, and read its [task](#task); define it when it's missing.
- **A plan or design without code:** run the task loop, then stop with the
  confirmed task and the ledger.

## Task loop

Skip it when the user says "no task review" or the task is already confirmed
and unchanged since its last task review.

1. Run [parallel reviews](#parallel-reviews) of the task with
   `goerwin-task-review`.
2. [Reconcile](#reconcile) them. Task findings are the user's call: show your
   recommendations and ask in one batch.
3. Apply the accepted ones as in [Defining a task](#defining-a-task), and get
   the user's confirmation.
4. Repeat until nothing blocking is open, no critical, high, or medium task
   finding is left, and the user confirmed; at most 3 rounds.

## Implement

Implement the task following the [code rules](#code) and
[standards](#standards), and run the project's checks. List every promise in
the new code's docs and types. Cover combinations with one or two stress
fixtures and invariant assertions (no overlap, every control reachable,
nothing dangling); extend existing tests without duplicate coverage. Run the
[probes](#probes) against the implementation.

## Review loop

1. Run [parallel reviews](#parallel-reviews) of the code with
   `goerwin-code-review`. In round 1 with two or more reviewers, give one the
   design rubric and one the adversarial rubric, and alternate the rest; with
   one reviewer, use design. Later rounds use the adversarial rubric.
2. [Reconcile](#reconcile) them yourself by the feedback bar, with
   `decided_by: goerwin-babysit`. Ask the user only what changes the task, in
   one batch per round, and keep fixing unrelated findings while you wait.
3. Fix the accepted findings as in [Fix](#fix), without pushing yet.
4. Round 2 onward confirms fixes. Only critical, high, or medium findings
   justify another full round; fix and verify low ones locally or propose
   follow-ups. Blocking counts as high; suggestion as low. Stop when no full
   round is needed, or after 5 rounds unless the user sets another limit.
   List findings left at the limit. Don't let repeated reviews cause scope
   creep.
5. If the branch adds or edits tests, run the
   [mutation check](#mutation-check) on them, and fix survivors and bloat
   that meet the feedback bar.

## Finish

1. The project's type checks, linters, and tests pass.
2. With a PR, [address](#address) its threads.
3. Compare the PR description (or the draft generated from `task.md`),
   changeset, and docs against the final code. Show everything that would
   leave the machine, then ask once:
   - **No PR:** push and open a draft PR (`gh pr create --draft`) with the
     description generated from `task.md`: what changed and why. Then cut
     `task.md` down as in [Defining a task](#defining-a-task).
   - **A PR:** push, post the drafted replies (all or some), and update the
     description if the change made it wrong. Push before replying so replies
     can reference the fix.
4. Wait for CI (`gh pr checks --watch`). Fix failures the branch causes and
   push the fixes to the same branch; the approved push covers them. Report
   failures the branch didn't cause instead of working around them.

End with the ledger's link and the findings left open.

[Include: target.md](../shared/target.md)

[Include: task.md](../shared/task.md)

[Include: diff-base.md](../shared/diff-base.md)

[Include: parallel-reviews.md](../shared/parallel-reviews.md)

[Include: agents.md](../shared/agents.md)

[Include: reconcile.md](../shared/reconcile.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: address.md](../shared/address.md)

[Include: mutation.md](../shared/mutation.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: criteria.md](../shared/criteria.md)

[Include: findings.md](../shared/findings.md)

[Include: probes.md](../shared/probes.md)

[Include: rubrics.md](../shared/rubrics.md)

[Include: reports.md](../shared/reports.md)
