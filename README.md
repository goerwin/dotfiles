# Dotfiles

Personal macOS dotfiles: shell, Homebrew packages, window management,
key remaps, VS Code / Cursor settings, and agent skills.

## Install

```sh
make install                    # Dotfiles, editor settings, and agent skills
make install-skills             # Agent skills
make install-apps APP=mic-muter             # Local apps; omit APP for all
make install-apps APP=financer PLATFORM=ios # ios or mac installs only that platform
```

These `git pull --ff-only` first. Add `NO_UPDATE=1` to install the local
checkout as is, uncommitted changes included (`--no-update` when running a
`bin/` script directly).

## Layout

| Folder        | Ends up in                                                         |
| ------------- | ------------------------------------------------------------------ |
| `home/`       | `$HOME`, same paths. Skips `README.md`, `tests/` and `.gitignore`. |
| `generators/` | Generated files added to `home/` at install (`LOCAL_PW` from `.env`) |
| `editors/`    | VS Code and Cursor `User/` folders                                 |
| `agents/`     | `AGENTS.md` (linked), skills, and Codex/Claude settings (merged)   |
| `launchd/`    | `~/Library/LaunchAgents`                                           |
| `bin/`        | Install scripts, run by `make` or Alfred                           |
| `lib/`        | Shared install code, also used by the app repos                    |

Install removes files it copied before that the repo no longer has.

## GoDaddy AI usage

`~/.local/bin/godaddy-ai-budget gocode|cursor` prints the current spend and
budget as JSON. GoCode shows the key's spend and `max_budget` when the key has
a budget. Otherwise it reads the key owner's spend and budget. Cursor uses the
individual team usage limit. GoCode uses the existing local `GOCODE_API_KEY`
and `GOCODE_BASE_URL`.

Set up Cursor in your local `~/.zshenv` using the usage dashboard in Chrome:

```zsh
# CURSOR_TEAM_ID: copy teamId from the usage-summary request in DevTools > Network.
export CURSOR_TEAM_ID='…'
# CURSOR_SESSION: copy WorkosCursorSessionToken from DevTools > Application > Cookies > cursor.com.
export CURSOR_SESSION='…'
```

Codex, Claude Code and [Herdr](home/.config/herdr-app/README.md#godaddy-ai-usage)
each run it on their own, at most once a minute, and show
`GoCode $366.49:46% • Cursor $201:40%`:

- **Codex:** `make install` enables the experimental **Custom status line** on
  Codex CLI installs that have Python 3.11 or later. Restart Codex to see the
  budgets below the current thread details.
- **Claude Code:** the status line shows the budgets on their own row. It
  refreshes them in the background and caches the result in
  `~/.cache/claude-statusline`.

## Homebrew

```sh
make save-brew          # Rewrite home/.Brewfile from installed packages
make install-brew       # Install or upgrade listed packages; keep extras
make install-brew-force # Same, then remove unlisted packages
```

Homebrew must be on your PATH (follow its `brew shellenv` instructions on a new
Mac). Backup drops custom comments and ordering; commit `home/.Brewfile` after
it. It installs as `~/.Brewfile`, so `brew bundle --global` works anywhere.

## Development

```sh
make lint         # make fix to apply fixes
make build-skills # Preview built skills in build/skills
```

## Skills

Skills live in `agents/skills/`. A `<!-- include: name.md -->` line pulls
in `agents/skills/shared/name.md`, and installing builds each skill into
one self-contained file.

- `$goerwin-babysit`: take work to a ready state, from implementing and
  addressing PR feedback through multi-model review rounds and CI to a draft PR
- `$goerwin-review`: review work by this session or several models, without
  fixing
- `$goerwin-architecture`: review a codebase or folder for design risks
- `$goerwin-mutation`: mutation-test a change's tests
- `$goerwin-handoff`: launch a fresh visible agent

Reports are saved to `~/goerwin-reviews/`. All skills are explicit-only and
ask before pushing or posting to GitHub. Worktrees and agent sessions are left
to the agent orchestrator's own instructions.
