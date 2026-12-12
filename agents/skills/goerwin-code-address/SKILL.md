---
name: goerwin-code-address
description: Apply a branch's accepted code review findings and its PR threads, run the checks, commit, and reply to threads after confirmation. Never reviews or edits the task. Use only when explicitly invoked.
argument-hint: "[PR URL | branch]"
disable-model-invocation: true
---

# Goerwin Code Address

Apply the branch's decided code findings and answer its PR threads. Work in
the branch's local checkout: a PR link only identifies the branch, so resolve
it as in [Target](#target) but always take the local work, without asking.
Only use this on a branch you can push to. Never run reviews or edit the task.

## Sources

- **Ledger:** findings marked accepted in the newest `# Reconcile` entry of
  `code-ledger.md`. Verify each still holds; skip ones already fixed. If
  there are pending passes (`# Pass` entries that no `# Reconcile` entry
  lists under `covers`), list them and point to `goerwin-code-reconcile`;
  don't apply them.
- **PR threads:** list the [open threads](#open-threads). Also read the
  conversation (`gh pr view URL --comments`) and treat only comments that ask
  for a change as findings. Give each an [outcome](#outcomes) by the
  [feedback bar](#feedback-bar).

With no accepted findings and no open threads, say so and stop.

## Fix

Make a focused fix for each accepted finding, sweep its shared contract as in
the [standards](#standards), and preserve unrelated edits. A finding that
needs a bigger change, or a change of the task, is a question, not a fix. Run
the project's type checks, linters, and tests, then commit.

## Replies

Draft one reply per thread. A waiting reply is the question for the reviewer.
Each reply starts with its [outcome](#outcomes), `(applied)` for accepted,
`(pushed back)` for rejected, or `(waiting)`, so reviewers see the position
at a glance:

```text
Posting as @<login>:
1. menu.tsx:62 (applied) Fixed
2. menu.tsx:95 (applied) Done, the playground had the same issue so it switches rows with the mode now too
3. menu.tsx:118 (pushed back) I'd keep this one, splitting it would change the API this PR adds
4. menu.tsx:140 (waiting) Should multiple selection keep the order users clicked?
```

With no threads to answer, don't push; `goerwin-code-publish` does that.
Otherwise show everything that would leave the machine, then ask once. Push
before replying so replies can reference the fix. Reply to a thread, or post a
top-level comment:

```sh
gh api graphql -f thread=THREAD_ID -f body="$BODY" -f query='
mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) {
    comment { url } } }'
gh pr comment URL --body "$BODY"
```

Confirm the posted URLs. If posting stops partway, list what was already
posted and retry only the rest.

Once your fixes are committed (and pushed, when you replied), append an
`# Address` entry to `code-ledger.md` as in [Step entries](#step-entries).

End with what was applied, pushed back, and left waiting, and the checks you
ran. `goerwin-work status` shows the next step.

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: outcomes.md](../shared/outcomes.md)

[Include: code.md](../shared/code.md)

[Include: standards.md](../shared/standards.md)

## Open threads

A PR's open threads are its unresolved review threads, except one where the
signed-in account (`gh api user --jq .login`) replied after someone else's
last comment; threads it started stay open:

```sh
gh api graphql -f owner=OWNER -f repo=REPO -F number=N -f query='
query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    reviewThreads(first: 100) { nodes { id isResolved isOutdated path line
      comments(first: 50) { nodes { author { login } body url } } } } } } }'
```

[Include: storage.md#storage](../shared/storage.md#storage)

[Include: storage.md#ledger](../shared/storage.md#ledger)
