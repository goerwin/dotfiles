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
below. `head` is the branch's HEAD and `task` is the task's fingerprint
(`node scripts/work.mjs fingerprint [branch | PR]`).

### Step entries

| Entry | Ledger | Written by, and when | You fill in |
| --- | --- | --- | --- |
| `# Implement` | code | `goerwin-task-implement`, when every acceptance criterion is built and the checks pass | |
| `# Address` | code | `goerwin-code-address`, after committing its fixes (and pushing, when it replied) | `applied` (finding IDs), `threads` (reply URLs) |
| `# Publish` | code | `goerwin-code-publish`, after pushing (and cutting `task.md` down) | |
| `# Address` | task | `goerwin-task-address`, after the user confirms the task | `applied` (finding IDs) |

Draft and append the entry as in [Writing](#writing) when the step ends. A
step that stops before it's done writes no entry.

### Writing

Start every entry from a draft. It fills in every key the script can work
out (`head`, `task`, and more for some types), marks the rest
`<fill: what goes there>`, and prints on stderr what's left and the append
command:

```sh
node scripts/work.mjs draft <Type> task|code [--skill NAME] [--scope PATHS] [branch | PR] > "$entry"
```

Replace every placeholder, including your exact model ID in the heading and
the one-line summary, then append it:

```sh
node scripts/work.mjs append task|code "$entry" [branch | PR]
```

It refuses an entry with a placeholder left, checks the format, adds the pass
ID and the time to the heading, starts the ledger with its frontmatter, and
appends under a lock. When it lists problems, nothing was written: fix them
and run it again. When another agent holds the lock for over 10 minutes, it
says so: ask the user, and never remove someone else's lock.

Show the full entry in the reply, with the heading the script printed, then
link the ledger.

## Pass entries

A pass is one review by one model, written in the
[findings format](#findings-format). Draft it as in [Writing](#writing)
before reviewing, with `--skill` and `--scope`, so `head` and `task` are
what you review; write the review into the draft. The draft fills in `head`,
`task`, `merge_base` (`git merge-base origin/BASE HEAD`), `worktree`, and
`uncommitted` (whether the checkout had uncommitted changes) from the
branch's checkout. You fill in:

| Key | Value |
| --- | --- |
| `skill` | This skill's name, or pass `--skill` |
| `scope` | Reviewed paths relative to `worktree` (`.` for all), or pass `--scope`; task passes default to `task.md` |
| `model` | This session's exact model ID, as in the heading |
| `effort` | This session's reasoning effort, or `default` |
| `rubric` | The rubric used, or `null` |

A reviewer doesn't read the ledger before or while reviewing, and writes
only its own pass.
