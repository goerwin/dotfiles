# Dotfiles

Personal macOS dotfiles: shell, Homebrew packages, window management, key
remaps, editor settings, and agent skills.

## Install

```sh
make install                                # Dotfiles, editor settings, and agent skills
make install-skills                         # Agent skills only
make install-apps APP=mic-muter             # Local apps; omit APP for all
make install-apps APP=financer PLATFORM=ios # Only that platform (ios or mac)
```

These run `git pull --ff-only` first. Add `NO_UPDATE=1` to install the local
checkout as is (`--no-update` when running a `bin/` script directly).

## Layout

| Folder        | Ends up in                                                     |
| ------------- | -------------------------------------------------------------- |
| `home/`       | `$HOME`, same paths, minus `README.md`, `tests/`, `.gitignore` |
| `generators/` | Generated configs added at install (Karabiner, Key Remapper)   |
| `editors/`    | VS Code and Cursor `User/` folders                             |
| `agents/`     | `AGENTS.md` (linked), skills, and Codex/Claude settings        |
| `launchd/`    | `~/Library/LaunchAgents`                                       |
| `bin/`        | Install scripts, run by `make` or Alfred                       |
| `lib/`        | Shared install code, also used by the app repos                |

Install removes files it copied before that the repo no longer has.

## Homebrew

```sh
make save-brew          # Rewrite home/.Brewfile from installed packages
make install-brew       # Install or upgrade listed packages
make install-brew-force # Same, then remove unlisted packages
```

`home/.Brewfile` installs as `~/.Brewfile`, so `brew bundle --global` works
anywhere. `save-brew` drops custom comments and ordering.

## Development

```sh
make lint         # make fix to apply fixes
make build-skills # Preview built skills in build/skills
```

## Skills

Skills live in `agents/skills/`. A `<!-- include: name.md -->` line pulls in
`agents/skills/shared/name.md`. All skills are explicit-only and ask before
pushing or posting to GitHub. Reports go to `~/goerwin-reviews/`.

- `$goerwin-babysit`: take work to a draft PR (implement, review rounds, CI)
- `$goerwin-review`: review work by this session or several models
- `$goerwin-architecture`: review a codebase or folder for design risks
- `$goerwin-mutation`: mutation-test a change's tests
- `$goerwin-handoff`: hand off to a fresh, visible agent
