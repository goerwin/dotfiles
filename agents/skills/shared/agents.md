## Starting agents

Start separate agents in Herdr so the user can see and attach to them. If `hc`
isn't installed, ask the user how to start one. Run `hc --skill` for the
Herdr Core guide and `herdr-app --skill` for the desktop guide, and check
`hc templates` before launching.

- **Checkout:** use WorkTrunk (`wt`) for worktrees, never `git worktree`.
  Reuse one from `wt -C "$repo" list`, open an existing branch with
  `wt -C "$repo" switch "$branch"`, or start one with
  `wt -C "$repo" switch --create --base "$base" "$branch"`.
- **Launch** through the login shell so PATH and the provider environment are
  available. For a Codex agent with Zsh:

  ```sh
  hc run --bg --name "$name" --cwd "$worktree" --label herdr.space="$space_id" -- /bin/zsh -lic 'exec "$@"' herdr-agent codex --no-daemon "$task"
  ```

  Codex agents need `--no-daemon`, or their commands run outside hc. Use the
  same shell wrapper for a visible launch that takes `--argv`. An agent that
  must keep running after this session ends needs `--outlive-parent`.
- **Space:** Herdr hides a terminal without a `herdr.space` label. Use the ID
  (from `herdr-app ls`) of the space whose folder matches the worktree, or
  create it with
  `herdr-app do space.new --name "$name" --folder "$worktree" --focus false`.
- **Environment:** if startup reports a missing variable, check whether the
  login shell exports it without displaying or copying its value.
- **Reports:** when `$HC_TERMINAL_ID` is set, you are in a Herdr terminal; tell
  the agent to report with `hc send $HC_TERMINAL_ID` when done or stuck, and
  its report arrives as your next input. Otherwise, watch it from a background
  shell that repeats `hc wait <agent>` until the reason isn't `timeout`. Detect
  Herdr only by `$HC_TERMINAL_ID`; a Herdr terminal can inherit `CURSOR_*`
  variables and report another `TERM_PROGRAM`.
- **Cleanup:** once you've read an agent's result, close it with
  `hc kill <agent>`, then `hc rm <agent>`, unless it's meant to keep running.
