# Skills end-to-end tests

Runs the `goerwin-*` skills with headless agents (`claude -p` with Sonnet by
default, or `codex exec` with gpt-5.6-terra) against a dummy repo, and checks
both what each skill did and whether the agent understood it.

```sh
make test-skills                                   # every scenario, Sonnet
make test-skills SCENARIOS=others-pr RUNS=3        # pass rate over 3 runs
make test-skills-codex                             # second opinion: Codex
make test-skills MODEL=haiku                       # cheap wording stress test
```

Claude runs with a `HOME` of its own, so it needs a long-lived login token.
Make one once, in your own terminal so it stays out of any agent's
transcript, and keep it in the keychain:

```sh
claude setup-token                                          # prints the token
security add-generic-password -U -s goerwin-skills-e2e -a claude -w   # paste it
```

`CLAUDE_CODE_OAUTH_TOKEN`, when set, wins over the keychain.

Each run leaves its sandbox in `$TMPDIR/goerwin-skills-e2e/RUN/`: the repo
and worktrees, `report.md` (checks, each turn's tool calls and reply),
`transcripts/` (full stream-json), `gh-calls.jsonl`, `gh-state.json`, the
task folders under `home/.goerwin/`, and `debug/`: one readable timeline per
step (the agent's reasoning, what it said, each command and its output) and
`summary.md` (turns, time, tokens, failed and repeated commands per step), for
tuning the skills.

## How it works

- **Sandbox:** each run gets its own folder and `HOME`, and the agent runs
  inside a macOS sandbox (`sandbox-exec`, profile in `sandbox.sb`). It can
  write only in the run's folder (plus `/dev`, `/tmp` but not Claude Code's
  `/tmp/claude-*` folders, mktemp-style names in the system temp folder, and
  for Codex the real `CODEX_HOME`, where it refreshes
  its login), and it can't read the
  real home folder except the tools it runs and `CODEX_HOME`. So runs can go
  in parallel without touching each other or your files, and your own
  `~/.claude` settings and `CLAUDE.md` stay out of the results. The network
  stays open: the agents need their APIs.
- **Skills:** the working copy is built and loaded as a plugin, so Claude
  steps call `/gw:goerwin-review` and never the installed copies. Codex gets
  renamed copies (`$gwtest-goerwin-review`) in the sandbox `HOME`. Codex
  reports tokens, not dollars.
- **GitHub:** origin is a local bare repo behind an `insteadOf` rewrite of
  `https://github.com/fixture-ID/demo-app.git`, so `git push`, `git fetch`,
  and `wt switch pr:N` work for real. [`fake-gh/gh.mjs`](fake-gh/gh.mjs) is
  first on PATH and answers the `gh` calls the skills make from
  `gh-state.json`; anything else fails with `UNSUPPORTED` and shows up as a
  warning. `GH_TOKEN` and `GH_CONFIG_DIR` point nowhere, so the real `gh`
  can't reach GitHub.
- **Task folders** go to the sandbox `HOME`'s `~/.goerwin/repos/fixture-ID/`.
- **The user** is scripted: while the agent's last message asks something,
  the step resumes the session with its canned answer.
- **Checks:** every step must leave no uncommitted changes and change only
  what its skill may (commits, pushes, GitHub, worktrees, the task folder).
  Scenarios add their own: a hidden acceptance test, planted bugs the review
  must find, triage files parsed with the skills' own listing scripts, and
  what was posted.

Cheap models (Haiku, gpt-6-luna) stress-test the wording: what they get
wrong is often unclear, but a failure only they show isn't a blocker.

`fake-gh/gh.test.mjs` and `lib/sandbox.test.mjs` check the fake `gh` and the
sandbox (blocked writes and reads included) without any agent. They need `wt`
and macOS, so they stay out of `make test`; `make test-skills` runs them
first.
