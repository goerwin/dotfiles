# Scripts

## ai-budget

`~/.local/bin/ai-budget gocode|cursor` queries one provider and prints its
spend and budget as JSON. GoCode shows the key's spend and `max_budget` when the
key has a budget. Otherwise it reads the key owner's spend and budget. Grok Build
uses the individual team usage limit. GoCode uses the existing local
`GOCODE_API_KEY` and `GOCODE_BASE_URL`. A provider without credentials exits
with code 78.

`ai-budget` is a small launcher for [`ai-budget.ts`](../lib/ai-budget.ts), which it
runs with fnm's default Node, since GUI apps don't have Node on their PATH.
Credentials missing from the environment are read from an interactive zsh, for
apps opened from the Dock. Its tests are in [`tests/`](../lib/tests) (`make test`).

`ai-budget` alone is what the status lines use. It prints every provider at once
from the cache in `~/.cache/ai-budget`, for example
`{"name":"GoCode","status":"ok","amount":"$366.49","percent":46,…}`, and
refreshes entries older than a minute in the background (30 minutes for a
provider without credentials). `status` is `ok`, `checking`, `unavailable` or
`off`; every place that shows budgets hides `off`, so a machine with no
credentials shows none. `text` is what to show after the name. An unavailable
provider shows only its error code, like `GoCode E401` for an HTTP error or
`GoCode ENOTFOUND` offline, and Herdr shows what happened on hover (`detail`).

Set up Grok Build in your local `~/.zshenv` using the usage dashboard in Chrome:

```zsh
# CURSOR_TEAM_ID: copy teamId from the usage-summary request in DevTools > Network.
export CURSOR_TEAM_ID='…'
# CURSOR_SESSION: copy WorkosCursorSessionToken from DevTools > Application > Cookies > cursor.com.
export CURSOR_SESSION='…'
```

[Herdr](../../.config/herdr-app/mods/ai-budget/main.js) runs `ai-budget`, and the
Claude Code and Codex status lines import `ai-budget.ts`, so they share one
cache and query each provider at most once a minute. Codex and Claude Code show
`GoCode $366.49:46% • Grok Build $201:40%`, drawn by the same code
([`~/.local/lib/usage.ts`](../lib/usage.ts)), along with the plan limits; Herdr
shows one row per provider in its sidebar:

- **Codex:** `make install` enables the experimental **Custom status line**
  ([`config.toml`](../../.codex/config.toml)). Restart Codex to see the
  budgets below the current thread details.
- **Claude Code:** the status line shows the budgets on their own row.

## clean-worktree-builds

T3 Code runs [`clean-worktree-builds`](clean-worktree-builds) when a thread
settles, in every project, to delete the ignored `.build` folders of its
worktree. Without it, T3 Code never removes worktrees of Swift apps, because
their downloaded packages are Git repos. It's a global action
(`defaultProjectScripts` in [`settings.json`](../../.t3/userdata/settings.json)).
A project with its own actions uses only those, so keep this one in its list.
