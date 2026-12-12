---
name: goerwin-code-publish
description: Push a branch's unpushed work, opening its draft PR from task.md when there's none or updating the existing PR's description. Never changes code. Use only when explicitly invoked.
argument-hint: "[branch | PR URL]"
disable-model-invocation: true
---

# Goerwin Code Publish

Publish the branch's work: run it whenever the branch has commits that
aren't pushed. Work in the branch's local checkout: resolve it as in
[Target](#target), taking the local work, without asking. Only use this on
your own branch; never push to someone else's PR.

1. Read the [task](#task). If there are uncommitted changes, stop and say so.
   Run the project's type checks, linters, and tests. If any fail, report
   which and stop; never push failing work.
2. Compare the PR description (or the one you'd generate from `task.md`:
   what changed and why), changeset, and docs against the final code.
3. Show everything that would leave the machine, then ask once:
   - **No PR:** push and open a draft PR (`gh pr create --draft`) with the
     description generated from `task.md`. Then cut `task.md` down as in
     [Task on a PR](#task-on-a-pr).
   - **A PR:** push, and update the description if the change made it wrong.
     Leave its draft or ready state as it is.

After pushing, append a `# Publish` entry to `code-ledger.md` as in
[Step entries](#step-entries). End with the PR link and anything left.

[Include: lead.md](../shared/lead.md)

[Include: github.md](../shared/github.md)

[Include: target.md](../shared/target.md)

[Include: task.md#task](../shared/task.md#task)

[Include: task.md#task-on-a-pr](../shared/task.md#task-on-a-pr)

[Include: storage.md#storage](../shared/storage.md#storage)

[Include: storage.md#ledger](../shared/storage.md#ledger)
