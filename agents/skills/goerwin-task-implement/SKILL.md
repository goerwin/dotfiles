---
name: goerwin-task-implement
description: Build a branch's confirmed task, or continue the work already on it, with tests for every acceptance criterion, and commit. Never pushes or reviews. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Task Implement

Turn the branch's confirmed [task](#task) into working, tested code. Commit,
but never push, open a PR, or post to GitHub; `goerwin-code-publish` does that.

## Where to start

1. Resolve the [target](#target), taking the local work. When the branch
   doesn't exist yet, create it from the default branch in a new checkout as
   in [Target](#target).
2. Read the task. Then compare the branch with its [base](#base) and check
   each acceptance criterion: done (code and test exist and pass), partly
   done, or not started. Say what you found.
3. Continue from there. Never redo work that's already done, and never drop
   uncommitted changes you didn't make; ask when they don't fit the task.

## Build

- Follow the [code rules](#code) and [standards](#standards).
- Every acceptance criterion gets a test that fails without the change, or a
  named manual check when it can't be automated.
- Write down every promise the new code's docs and types make, and cover
  their combinations with one or two stress fixtures and invariant assertions
  (no overlap, every control reachable, nothing dangling); extend existing
  tests without duplicate coverage.
- Run the [probes](#probes) against what you built and fix what they find.
- Run the project's type checks, linters, and tests, and commit in small
  steps.

When every acceptance criterion is built and the checks pass, append an
`# Implement` entry to `code-ledger.md` as in [Step entries](#step-entries).
Otherwise write no entry.

End with each acceptance criterion and the test or check that covers it, the
checks you ran, and anything left. When the work is done, the next step is
`goerwin-code-review`.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: base.md](../shared/base.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: standards.md](../shared/standards.md)

[Include: probes.md](../shared/probes.md)

[Include: storage.md#storage](../shared/storage.md#storage)

[Include: storage.md#ledger](../shared/storage.md#ledger)
