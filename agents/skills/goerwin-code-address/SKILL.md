---
name: goerwin-code-address
description: Triage a branch's code review reports and PR comments by the feedback bar, apply the accepted findings, run the checks, commit, and reply on GitHub after confirmation. Never reviews or edits the task. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Code Address

Decide the branch's code findings, fix the accepted ones, and answer its PR
comments. Work in the branch's local checkout: a PR link only identifies the
branch, so resolve it as in [Target](#target) but always take the local work,
without asking. Only use this on a branch you can push to; on someone else's
PR, use `goerwin-triage`. Never run reviews or edit the task beyond its
Decisions, as in [Rules](#rules).

## Triage

1. With an open PR, run `node scripts/work.mjs import-github`: every new
   comment becomes a report, and a new comment on a known finding reopens it.
2. [Triage](#triage) the code reports, deciding each finding yourself by the
   [feedback bar](#feedback-bar). Ask the user, in one batch, only about
   findings that would change the task or need facts only they have.

With nothing accepted and no GitHub finding to answer, say so and stop.

## Fix

Make a focused fix for each accepted finding, sweep its shared contract as in
the [standards](#standards), and preserve unrelated edits. A finding that
needs a bigger change, or a change of the task, is a question, not a fix. Run
the project's type checks, linters, and tests, commit, then record the fixes
with `node scripts/work.mjs fix FINDING...`.

## Replies

Draft one reply for each finding from GitHub you decided or fixed. An open
finding's reply is the question for the reviewer. Each reply starts with its
outcome, `(applied)` for fixed, `(pushed back)` for rejected, or
`(question)` for open, so reviewers see the position at a glance:

```text
Posting as @<login>:
1. C3 menu.tsx:62 (applied) Fixed
2. C4 menu.tsx:95 (applied) Done, the playground had the same issue so it switches rows with the mode now too
3. C5 menu.tsx:118 (pushed back) I'd keep this one, splitting it would change the API this PR adds
4. C6 menu.tsx:140 (question) Should multiple selection keep the order users clicked?
```

With no replies, don't push; `goerwin-code-publish` does that. Otherwise show
everything that would leave the machine, then ask once. Push before replying
so replies can reference the fix, then send each with
`node scripts/work.mjs reply FINDING TEXT`, which answers on the finding's
thread. If it stops partway, retry only the findings it didn't print.

End with what was applied, pushed back, and left open, and the checks you
ran. `goerwin-work status` shows the next step.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: triage.md](../shared/triage.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: code.md](../shared/code.md)

[Include: standards.md](../shared/standards.md)

[Include: storage.md#storage](../shared/storage.md#storage)
