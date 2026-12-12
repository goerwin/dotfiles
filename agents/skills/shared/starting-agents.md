### Starting agents

Start separate agents in Herdr so they're visible and the user can attach to them. Run `hc --skill` for the Herdr Core guide and `herdr-app --skill` for the desktop guide, and check `hc templates` before launching.

- Use WorkTrunk (`wt`) for worktrees, never `git worktree`. Reuse one from `wt -C "$repo" list`, open an existing branch with `wt -C "$repo" switch "$branch"`, or start one with `wt -C "$repo" switch --create --base "$base" "$branch"`.
- Launch through the login shell. For a Codex agent with Zsh: `hc run --bg --name "$name" --cwd "$worktree" --label herdr.space="$space_id" -- /bin/zsh -lic 'exec "$@"' herdr-agent codex --no-daemon "$task"`. Use the same wrapper for a visible launch that takes `--argv`.
- Codex agents need `--no-daemon`, or their commands run outside hc. An agent that must keep running after this session ends needs `--outlive-parent`.
- Herdr hides a terminal without a `herdr.space` label. Use the ID (from `herdr-app ls`) of the space whose folder matches the worktree, or create it with `herdr-app do space.new --name "$name" --folder "$worktree" --focus false`.
- When `$HC_TERMINAL_ID` is set, you're in a Herdr terminal: tell the agent to report with `hc send $HC_TERMINAL_ID` when done or stuck, and its report arrives as your next input. Otherwise, watch it from a background shell that repeats `hc wait <agent>` until the reason isn't `timeout`. Detect Herdr only by `$HC_TERMINAL_ID`; a Herdr terminal can inherit `CURSOR_*` variables and report another `TERM_PROGRAM`.
- Close a finished agent with `hc kill <agent>`, then `hc rm <agent>`.
