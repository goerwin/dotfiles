## Storage

Each branch's work lives in `~/.goerwin-work/<project>/<branch>/` (a fork
PR's under `forks/<owner>/<branch>/`).
`node <this skill's folder>/scripts/work.mjs path [branch | PR]`, run in any
checkout of the repository, prints it. Every `scripts/work.mjs` below is
that file.

- The folder holds `task.md`, `.assets/`, and two ledgers: `task-ledger.md`
  for the task's history and `code-ledger.md` for the code's.
- If a ledger's `pr` is merged or closed and the branch now belongs to a
  different PR, move the folder's contents to `.archive/pr-NUMBER/` inside it
  before writing anything.

## Ledger

A ledger is an append-only history. Never edit or remove what's already in
it. It holds one entry per finished step, each under a `# ` heading: passes
by reviewers, reconcile entries with the decisions on them, and the entries
below. `head` is `git rev-parse HEAD` and `task` is the task's fingerprint
(`node scripts/work.mjs fingerprint [branch | PR]`), both when the step
ends, or `null` when they don't apply.

### Step entries

| Entry | Ledger | Written by, and when | Keys |
| --- | --- | --- | --- |
| `# Implement` | code | `goerwin-task-implement`, when every acceptance criterion is built and the checks pass | `head`, `task` |
| `# Address` | code | `goerwin-code-address`, after committing its fixes | `head`, `task`, `applied` (finding IDs), `threads` (replies posted), `pushed` |
| `# Publish` | code | `goerwin-code-publish`, after pushing (and cutting `task.md` down) | `head`, `task`, `pr` |
| `# Address` | task | `goerwin-task-address`, after the user confirms the task | `task`, `applied` |

~~~md
# Implement · claude-opus-5-5

```yaml
head: 3f2a1c9e0b4d6f8a1c3e5b7d9f0a2c4e6b8d1f3a
task: 8c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d
```

One or two lines on what the step did.
~~~

A step that stops before it's done writes no entry.

### Writing

Write the entry to a temporary file, starting with `# <Type> · <this
session's exact model ID>`, then append it:

```sh
node scripts/work.mjs append task|code "$entry" [branch | PR]
```

It checks the entry's format, adds the pass ID and the time to the heading,
starts the ledger with its frontmatter, and appends under a lock. When it
lists problems, nothing was written: fix them and run it again. When another
agent holds the lock for over 10 minutes, it says so: ask the user, and never
remove someone else's lock.

Show the full entry in the reply, with the heading the script printed, then
link the ledger.

## Pass entries

A pass is one review by one model, written in the
[findings format](#findings-format) under this heading and metadata, with
every key in this order and `null` when it doesn't apply:

~~~md
# Pass · claude-opus-5-5

```yaml
skill: goerwin-code-review
head: 0de73f4c9b1e5a2d8f6e3b7a1c4d9e2f5a8b3c6d
task: 8c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d
merge_base: 655dcc2a1b3c5d7e9f0a2b4c6d8e1f3a5b7c9d0e
worktree: /Users/goerwin/Projects/app.feat-calendar
uncommitted: false
scope: .
model: claude-opus-5-5
effort: high
rubric: null
```
~~~

| Key | Value |
| --- | --- |
| `skill` | This skill's name |
| `head` | `git rev-parse HEAD` when the review started |
| `task` | The task's fingerprint when the review started |
| `merge_base` | `git merge-base origin/BASE HEAD` |
| `worktree` | `git rev-parse --show-toplevel` |
| `uncommitted` | `true` when `git status --porcelain` listed changes the review covered |
| `scope` | Reviewed paths relative to `worktree` (`.` for all), or `task.md` |
| `model` | This session's exact model ID, as in the heading |
| `effort` | This session's reasoning effort, or `default` |
| `rubric` | The rubric used, if any |

A reviewer doesn't read the ledger before or while reviewing, and writes
only its own pass.
