## Parallel reviews

Run several reviewers at once, each a separate, blind agent.

### Models

- The request lists them after `with`, anywhere in it, as comma-separated
  `model:effort` (`with claude-opus-5-5:high, gpt-6.2-sol:high`).
- A short name (`opus`, `gpt`) resolves to that provider's latest exact model
  ID; a missing effort means high.
- One model is one reviewer. With none, use one reviewer from a different
  provider than this session, at high effort.
- Show each reviewer's provider, exact model, effort, rubric, and where it
  runs, then wait for confirmation.

### Start

1. Resolve the [target](#target) and prepare its worktree once; reviewers
   share it read-only. Settle the [task](#task) with the user first, since
   reviewers can't ask.
2. Start one agent per reviewer in that worktree, as in
   [Starting agents](#starting-agents), with the model and effort, and a
   prompt that invokes the review skill on the branch name (so it reviews the
   worktree you prepared), names the rubric if any, and says: "You're
   unattended: never ask; if you're blocked, stop and report why."
3. Wait without sleeping; a timeout is a check-in, not a failure. Don't edit
   the worktree while reviewers run.
4. When an agent stops, check that a new `# Pass` heading with its model is in
   the ledger (`grep '^# Pass ' ledger.md`). If it isn't, read the agent's
   output before deciding anything, and never start a duplicate.
5. Close each agent once its pass is in, and list the passes it added.
