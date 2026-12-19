# Scripts

## ai-budget

`~/.local/bin/ai-budget gocode|cursor` prints the current spend and
budget as JSON. GoCode shows the key's spend and `max_budget` when the key has
a budget. Otherwise it reads the key owner's spend and budget. Grok Build uses
the individual team usage limit. GoCode uses the existing local `GOCODE_API_KEY`
and `GOCODE_BASE_URL`. A provider without credentials exits with code 78, and
every place that shows budgets hides it, so a machine with neither shows none.

Set up Grok Build in your local `~/.zshenv` using the usage dashboard in Chrome:

```zsh
# CURSOR_TEAM_ID: copy teamId from the usage-summary request in DevTools > Network.
export CURSOR_TEAM_ID='…'
# CURSOR_SESSION: copy WorkosCursorSessionToken from DevTools > Application > Cookies > cursor.com.
export CURSOR_SESSION='…'
```

Codex, Claude Code and [Herdr](../../.config/herdr-app/README.md#ai-usage)
each run it on their own, at most once a minute. Codex and Claude Code show
`GoCode $366.49:46% • Grok Build $201:40%`; Herdr shows one row per provider in
its sidebar:

- **Codex:** `make install` enables the experimental **Custom status line** on
  Codex CLI installs that have Python 3.11 or later. Restart Codex to see the
  budgets below the current thread details.
- **Claude Code:** the status line shows the budgets on their own row. It
  refreshes them in the background and caches the result in
  `~/.cache/claude-statusline`.
