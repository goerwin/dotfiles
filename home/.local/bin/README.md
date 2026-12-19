# Scripts

## ai-budget

`~/.local/bin/ai-budget gocode|cursor` queries one provider and prints its
spend and budget as JSON. GoCode shows the key's spend and `max_budget` when the
key has a budget. Otherwise it reads the key owner's spend and budget. Grok Build
uses the individual team usage limit. GoCode uses the existing local
`GOCODE_API_KEY` and `GOCODE_BASE_URL`. A provider without credentials exits
with code 78.

`ai-budget` alone is what the status lines use. It prints every provider at once
from the cache in `~/.cache/ai-budget`, for example
`{"name":"GoCode","status":"ok","amount":"$366.49","percent":46,…}`, and
refreshes entries older than a minute in the background (30 minutes for a
provider without credentials). `status` is `ok`, `checking`, `unavailable` or
`off`; every place that shows budgets hides `off`, so a machine with no
credentials shows none.

Set up Grok Build in your local `~/.zshenv` using the usage dashboard in Chrome:

```zsh
# CURSOR_TEAM_ID: copy teamId from the usage-summary request in DevTools > Network.
export CURSOR_TEAM_ID='…'
# CURSOR_SESSION: copy WorkosCursorSessionToken from DevTools > Application > Cookies > cursor.com.
export CURSOR_SESSION='…'
```

Codex, Claude Code and [Herdr](../../.config/herdr-app/README.md#ai-usage)
all read `ai-budget`, so they share one cache and query each provider at most
once a minute. Codex and Claude Code show
`GoCode $366.49:46% • Grok Build $201:40%`; Herdr shows one row per provider in
its sidebar:

- **Codex:** `make install` enables the experimental **Custom status line**
  ([`config.toml`](../../.codex/config.toml)). Restart Codex to see the
  budgets below the current thread details.
- **Claude Code:** the status line shows the budgets on their own row.
