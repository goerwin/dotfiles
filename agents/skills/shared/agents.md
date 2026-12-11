## Starting agents

Start a separate agent the way the user's instructions describe (e.g. their
`AGENTS.md`); if they don't say how, ask. Prefer a launcher that keeps the
agent visible so the user can attach to it.

- Give an agent that edits alongside other work its own checkout (a git
  worktree), and preserve existing changes.
- Launch it through the login shell so PATH and the provider environment are
  available. If startup reports a missing variable, check whether the login
  shell exports it without displaying or copying its value.
- Confirm it's running the right program in the right folder and received its
  prompt. If it shows a trust or approval prompt, leave it for the user and
  say so. A timeout doesn't prove failure: check whether it started before
  doing anything else, and never launch a duplicate.
- Have it report back when done or stuck, or watch it until it finishes.
- Close it once you've read its result, unless it's meant to keep running.
