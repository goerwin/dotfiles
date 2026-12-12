---
name: goerwin-reconcile
description: Merge a branch's review passes into one decided list with the user, record it in the ledger, and post accepted code findings to the PR. Never reviews or fixes. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Reconcile

[Reconcile](#reconcile) the branch's ledger with the user deciding every
finding. Don't change the repository; in `task.md`, change only the
Decisions section, as in [Rules](#rules). Start with the
[target](#target), so findings are verified against the code that was
reviewed.

If there are no pending passes, say so; still check the current state
against the code and GitHub threads when the user asks.

## Post

Post only on a PR, and only accepted code findings that aren't on GitHub yet.
Task findings stay local. Post before appending the reconcile entry, so it
records the comment URLs.

Draft one comment per finding, following the GitHub text rules. Show them
with the signed-in account and ask once. Post them as one review so the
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

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: reconcile.md](../shared/reconcile.md)

[Include: outcomes.md](../shared/outcomes.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: criteria.md](../shared/criteria.md)

[Include: findings.md](../shared/findings.md)

[Include: reports.md](../shared/reports.md)
