---
name: goerwin-code-reconcile
description: Merge a branch's code review passes into one decided list, record it in the code ledger, and post accepted findings to the PR. Never reviews or fixes. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Code Reconcile

[Reconcile](#reconcile) the branch's `code-ledger.md`. The user decides every
finding, unless the request says to decide by the
[feedback bar](#feedback-bar): then decide yourself and ask only about
findings that would change the task. Recommend outcomes by the feedback bar
either way. Don't change the repository; in `task.md`, change only the
Decisions section, as in [Rules](#rules). Start with the [target](#target),
so findings are verified in the branch the passes reviewed.

If there are no pending passes, say so; still check the current state
against the code and GitHub threads when the user asks.

End with the reconcile entry and what was posted. When findings were
accepted on your own branch, the next step is `goerwin-code-address`;
otherwise `goerwin-work status` shows it.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: reconcile.md](../shared/reconcile.md)

## Post

Post accepted findings that aren't on GitHub yet, only on a PR someone else
opened; on your own PR, post only when asked. Draft one comment per finding,
following the [GitHub text rules](#git-and-github). Show them with the
signed-in account and ask once. Post them as one review so the
author gets one notification:

```sh
gh api repos/OWNER/REPO/pulls/N/reviews --input review.json
```

```json
{
  "commit_id": "HEAD_SHA",
  "event": "COMMENT",
  "body": "",
  "comments": [{ "path": "src/a.ts", "line": 42, "side": "RIGHT", "body": "…" }]
}
```

A finding on lines outside the diff goes in the review's `body`. Get the
comment URLs with
`gh api repos/OWNER/REPO/pulls/N/reviews/ID/comments --jq '.[].html_url'`
(and the review's own URL for findings in its body), and record each on its
finding's `GitHub:` line.

[Include: outcomes.md](../shared/outcomes.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: standards.md](../shared/standards.md)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
