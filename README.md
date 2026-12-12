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
| `lib/`        | Shared install and release code, also used by the app repos    |

Install removes files it copied before that the repo no longer has.

## Mac releases

Chatter, Flyder, Mic Muter and Key Remapper release the same way, with
`lib/mac-release/` and the reusable workflow
[`mac-release.yml`](.github/workflows/mac-release.yml):

1. `make release-patch` (or `-minor`, `-major`) in the app runs `tag.zsh`: from
   a clean `main` that matches `origin`, it previews the notes and pushes the
   next `vMAJOR.MINOR.PATCH` tag.
2. The tag starts the app's `release.yml`, which calls `mac-release.yml`. It
   runs the app's checks, then `make release VERSION=… CODE_SIGNING_IDENTITY=…`,
   which builds the signed app and packages it with `dmg.zsh`.
3. `publish.zsh` adds the checksum, the notes (from Conventional Commits) and
   the Sparkle `appcast.xml`, and publishes the GitHub release. Apps read the
   feed at `releases/latest/download/appcast.xml` (`SUFeedURL`).

Running **Release** from an app's Actions tab builds a tag without publishing
it, unless **Publish** is checked.

Each app repository needs these secrets:

| Secret                                  | Value                                                     |
| --------------------------------------- | --------------------------------------------------------- |
| `MAC_BUILD_CERTIFICATE_BASE64`          | The Apple Development certificate (`.p12`), base64        |
| `MAC_BUILD_CERTIFICATE_BASE64_PASSWORD` | Its password                                              |
| `MAC_APP_CERTIFICATE`                   | Its name, like `Apple Development: Name (TEAMID)`         |
| `SPARKLE_PRIVATE_KEY`                   | The EdDSA key for `SUPublicEDKey`, shared by all the apps |

`lib/mac-release/set-secrets.zsh [--sparkle-key <file>] <owner/repo>...` sets
them from this Mac: the newest valid certificate in the login keychain, checked
with Apple, and the Sparkle key from the file (`generate_keys -x` exports it) or
the keychain.

To renew the certificate, create a new one in Xcode > Settings > Accounts >
Manage Certificates > + > Apple Development, then run `set-secrets.zsh` with
every app repository. Releases warn 30 days before it expires and stop with an
error when it's expired or revoked.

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

Skills live in `agents/skills/`. A `[Include: name.md](../shared/name.md)`
line pulls in `agents/skills/shared/name.md`, and `name.md#heading` pulls in
only that section (skills use `../../AGENTS.md#code` to share the code rules).
The lines stay clickable links on GitHub. All skills are explicit-only and ask
before pushing or posting to GitHub. Each branch's task, assets, and review
ledgers (`task-ledger.md`, `code-ledger.md`) live in
`~/.goerwin-work/<project>/<branch>/`.

Each skill is one step and works on its own, from any point:

- `$goerwin-task-create`: define or refine a branch's task with you
- `$goerwin-task-review`: review the task in one blind pass
- `$goerwin-task-reconcile`: decide on task review passes with you
- `$goerwin-task-address`: apply accepted task findings
- `$goerwin-task-implement`: build the task, or continue it, with tests
- `$goerwin-code-review`: review the code in one blind pass
- `$goerwin-code-architecture`: review a codebase or folder for design risks
- `$goerwin-code-mutation-test`: mutation-test a change, folder, or the whole repo
- `$goerwin-code-reconcile`: decide on code review passes and post them to the PR
- `$goerwin-code-address`: apply accepted code findings and PR threads
- `$goerwin-publish`: push unpushed work, and open or update the draft PR

Every step logs an entry in its ledger. `$goerwin-work` reads those entries,
git, and the PR to work out the current state, then hands each step to an
agent in Herdr; it's the only skill that starts agents. `$goerwin-work status`
only shows the state and the next step.
