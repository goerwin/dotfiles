# Dotfiles

My macOS setup: shell, packages, window management, key remaps, editor settings
and agent skills. My other projects also use its shared scripts and workflows.

## Install

On a new Mac, clone the repo to `~/Projects/dotfiles` and run `make install`. It
sets up Homebrew, the Brewfile and Node first. Then open the editors once and run
it again, since their settings need the folders they create.

```sh
make install          # Everything below except apps
make install-skills   # Only the agent skills and AGENTS.md
make install-apps     # My own apps; APP=<name> for one, PLATFORM=ios|mac, FORCE=1
make install-brew     # Match the Brewfile: install, upgrade, ask to remove the rest
make backup-brewfile  # Rewrite the Brewfile from what's installed
```

`make install` and `make install-skills` pull first, and also install uncommitted
changes. Each script says at the top, or with `--help`, what else it does.

macOS only lets a terminal with Full Disk Access (Privacy & Security) change the
menu bar order.

On Windows, this installs [my apps](windows/install-apps.ps1):

```powershell
irm https://raw.githubusercontent.com/goerwin/dotfiles/main/windows/install-apps.ps1 | iex
```

Then, in a new terminal and a clone, this [sets up](windows/setup.ps1) zsh, `make`,
my Windows settings and the agent skills:

```powershell
powershell -ExecutionPolicy Bypass -File windows/setup.ps1
```

## Layout

| Folder        | What it has                                                   |
| ------------- | ------------------------------------------------------------- |
| `home/`       | Files copied to the same path in `$HOME`                      |
| `generators/` | Code that writes configs during the install                   |
| `editors/`    | Settings for the VS Code based editors                        |
| `extensions/` | My editor extensions                                          |
| `agents/`     | `AGENTS.md` and skills for coding agents                      |
| `bin/`        | Commands, run with `make` or Alfred; `bin/lib/` is their code |
| `lib/`        | Scripts my other projects run                                 |
| `windows/`    | The Windows app installer and setup                           |

Other projects also import `home/.local/lib/diff-count/` and call the
`shared-*.yml` [workflows](.github/workflows) at `@main`. Moving any of these, or
anything in `lib/`, breaks them.

## How files are installed

- A file replaces the installed copy, and one deleted here is deleted there too.
- Apps save their own settings in some files. Those are listed in `mergedConfigs`
  ([`bin/install.zsh`](bin/install.zsh)) and
  [merged](bin/lib/merge-config.ts): what changed on the Mac is kept, and the
  rest follows the repo, which needs only the keys it cares about. Deleting one
  here leaves the installed copy.
- An app opened before the first install has already saved its defaults, which
  then count as changes made on the Mac. If they win over the repo's, quit the
  app, delete its file and install again.
- `{{HOME}}` becomes the home folder and `{{NODE}}` the path of Node, for apps
  that don't expand `~` or find Node.
- READMEs, tests and `.gitignore` files aren't installed.

## Mac releases

My Mac apps release through
[`shared-mac-release.yml`](.github/workflows/shared-mac-release.yml):

1. `make release-patch` (or `-minor`, `-major`) in the app previews the notes and
   pushes the next version tag.
2. The tag builds, signs and checks the app, then publishes it on GitHub with the
   update feed its installed copies read.

Running the app's **Release** workflow by hand only tests the build. To repeat a
release, re-run its jobs.

Each app's repository needs these secrets:

| Secret                                  | Value                                                     |
| --------------------------------------- | --------------------------------------------------------- |
| `MAC_BUILD_CERTIFICATE_BASE64`          | The Apple Development certificate (`.p12`), base64        |
| `MAC_BUILD_CERTIFICATE_BASE64_PASSWORD` | Its password                                              |
| `MAC_APP_CERTIFICATE`                   | Its name, like `Apple Development: Name (TEAMID)`         |
| `SPARKLE_PRIVATE_KEY`                   | The EdDSA key for `SUPublicEDKey`, shared by all the apps |

[`set-secrets.zsh`](lib/mac-release/set-secrets.zsh) sets them from this Mac. Run
it again for every app after renewing the certificate. Releases warn 30 days
before it expires.

## Development

`make ci` runs the checks and tests, as CI does. `make fix` fixes formatting.
