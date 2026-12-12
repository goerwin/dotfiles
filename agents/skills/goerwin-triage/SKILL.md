---
name: goerwin-triage
description: Triage the code review reports on someone else's PR with the user, then post the accepted findings it doesn't already have as one review. Never reviews or changes code. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Triage

Decide the findings on someone else's PR and post the new ones. Start with
the [target](#target), so findings are verified in the code the passes
reviewed. Don't change the repository; in `task.md`, change only the
Decisions section, as in [Rules](#rules). On your own branch, use
`goerwin-code-address` instead.

1. Run `node scripts/work.mjs import-github`. Comments already on the PR
   become accepted findings, so a report that repeats one is triaged to it
   and never posted twice.
2. [Triage](#triage) the code reports. The user decides every finding,
   unless the request says to decide by the [feedback bar](#feedback-bar):
   then decide yourself and ask only about findings that would change the
   task. Recommend outcomes by the feedback bar either way.
3. When the author replied on a finding you posted, read the reply, decide
   again when it changes the outcome, and draft an answer when one helps.

## Post

Write one section per accepted finding that isn't on GitHub yet, with the
comment following the [GitHub text rules](#git-and-github):

~~~md
## C3

This drops the cursor when the page changes, so the second page starts over.
~~~

Show the comments and answers with the signed-in account and ask once. Then
`node scripts/work.mjs post FILE` posts the sections as one review, so the
author gets one notification: inline on lines in the diff, in the review's
body otherwise. Send answers with `node scripts/work.mjs reply FINDING TEXT`.

End with what was posted and what's still open.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: triage.md](../shared/triage.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: code.md](../shared/code.md)

[Include: standards.md](../shared/standards.md)

[Include: storage.md#storage](../shared/storage.md#storage)
