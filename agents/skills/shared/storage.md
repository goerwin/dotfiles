## Storage

Each branch's work lives in `~/.goerwin-work/<project>/<branch>/` (a fork
PR's under `forks/<owner>/<branch>/`): `task.md`, `.assets/`, and
`work.json`. Only `node <this skill's folder>/scripts/work.mjs` writes
`work.json`; never edit it or read it directly. Every `scripts/work.mjs`
below is that file. Run it in the branch's checkout, or add
`--branch NAME|PR` from any checkout of the repository.

| Command | What it does |
| --- | --- |
| `path` | Prints the branch's folder |
| `status` | Prints what `goerwin-work`'s states check |
| `show [task\|code]` | Prints the findings with their history, the untriaged reports, and the passes |
| `implemented` | Records that the build is done and its checks pass |

Reviews record passes with `pass start` and `pass finish`; triage records
findings with `triage`, `decide`, `fix`, `import-github`, `reply`, and
`post`. Each skill says which it uses. The script keeps the work
of an earlier PR on the same branch in `.archive/pr-NUMBER/`. When it lists
problems, nothing was recorded: fix them and run it again. When another
agent holds the lock for over 10 minutes, it says so: ask the user, and never
remove someone else's lock.

## Passes

A pass is one review by one model. Start it before reading what you review,
so it records the HEAD and task you saw:

```sh
node scripts/work.mjs pass start task|code --skill NAME --model ID [--scope PATHS] [--effort LEVEL] [--rubric NAME]
```

`--skill` is this skill's name, `--model` your exact model ID, `--effort`
your reasoning effort, and `--scope` the reviewed paths relative to the
checkout (`.` by default, `task.md` for a task pass). Write the review to a
file in the [findings format](#findings-format), then:

```sh
node scripts/work.mjs pass finish PASS FILE
```

Each finding becomes a report (`PASS/1`, `PASS/2`, …) for triage. Show the
review in the reply. A reviewer never runs `show` or reads earlier reviews,
so its pass stays independent.
