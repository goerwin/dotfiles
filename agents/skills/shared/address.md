## Address

Apply findings that are already decided. Never run reviews and never edit
`task.md`.

### Sources

- **Ledger:** findings marked accepted in the newest `# Reconcile` entry.
  Verify each still holds; skip ones already fixed. Task findings (those
  citing `task.md`) belong to `goerwin-task`. If there are pending passes
  (`# Pass` entries that no `# Reconcile` entry lists under `covers`), list
  them and point to `goerwin-reconcile`; don't apply them.
- **PR threads:** list unresolved threads. Skip a thread only when the
  signed-in account replied after someone else's last comment; threads it
  started stay open:

  ```sh
  gh api graphql -f owner=OWNER -f repo=REPO -F number=N -f query='
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
      reviewThreads(first: 100) { nodes { id isResolved isOutdated path line
        comments(first: 50) { nodes { author { login } body url } } } } } } }'
  ```

  Also read the conversation (`gh pr view URL --comments`) and treat only
  comments that ask for a change as findings. Give each an
  [outcome](#outcomes) by the [feedback bar](#feedback-bar).

### Fix

Make a focused fix for each accepted finding, sweep its shared contract as in
the [standards](#standards), and preserve unrelated edits. A finding that
needs a bigger change, or a change of the task, is a question, not a fix. Run
the project's type checks, linters, and tests, then commit.

### Replies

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

Show everything that would leave the machine, then ask once. Push before
replying so replies can reference the fix. Reply to a thread, or post a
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
