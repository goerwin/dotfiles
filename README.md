# Dotfiles

Personal macOS dotfiles: shell, Homebrew packages, window management, key
remaps, editor settings, and agent skills.

## Install

```sh
make install                                # Dotfiles, editor settings, and agent skills
make install-skills                         # Agent skills and AGENTS.md only
make install-apps APP=mic-muter             # Local apps; omit APP for all
make install-apps APP=financer PLATFORM=ios # Only that platform (ios or mac)
make install-apps PHOTOS=1                  # Photos Backup instead of Financer on the iPhone
```

These run `git pull --ff-only` first and stop if it fails. Uncommitted changes
are installed too.

On a new Mac, clone the repo to `~/Projects/dotfiles` and run `make install`. If
fnm has no default Node, it first installs Homebrew, everything in the Brewfile,
and the Node version in `.nvmrc` with fnm. Then open Grok Build and VS Code once
and run it again, since their settings need the apps' own folders.

Each install sets the [menu bar order and Dock apps](bin/lib/menu-bar-and-dock.zsh),
which needs macOS 27. It restarts the menu bar, and the Dock if its apps changed.
Other apps in the Dock stay after the listed ones. macOS keeps Control Center next
to the clock. Install places one BadgeBar slot between Tailscale and
Amphetamine. Choose and order apps in BadgeBar. If macOS blocks the menu bar
change, allow your terminal access to other apps' data in Privacy & Security →
Files & Folders and rerun `zsh bin/lib/menu-bar-and-dock.zsh`.

`install-apps` skips an app when its clean repo is still on the commit it was
last installed from, and the iOS app's profile isn't near expiry. Add
`FORCE=1` (`--force`) to reinstall anyway, e.g. after deleting an app by hand.
A free Apple account allows 3 apps on an iPhone, so Photos Backup and Financer
share a place: `PHOTOS=1` (`--photos`) removes Financer and installs Photos
Backup, and the next run without it does the opposite. Financer's data is online,
so only what it hadn't synced yet is lost, and its last wallet and list choice.
The new app takes the old one's position on the Home Screen
(`bin/lib/ios-icon-position.py`); blank gaps between icons may close. The Mac app of
the one that's off the iPhone is only listed when it has an update.
Apps install 3 at a time; set `INSTALL_APPS_JOBS=1` to install one by one.

## Layout

| Folder        | Ends up in                                                     |
| ------------- | -------------------------------------------------------------- |
| `home/`       | `$HOME`, same paths, minus `README.md`, `tests/`, `.gitignore` |
| `generators/` | Generated configs added at install (Karabiner, Key Remapper)   |
| `editors/`    | VS Code and Grok Build `User/` folders                         |
| `extensions/` | Our own editor extensions, installed in VS Code and Grok Build |
| `agents/`     | `AGENTS.md` and skills (built, then copied)                    |
| `launchd/`    | `~/Library/LaunchAgents`                                       |
| `bin/`        | Executables, run by `make` or Alfred                           |
| `bin/lib/`    | Code only this repo's scripts use                              |
| `lib/`        | Code my other projects use too; moving a file breaks them      |

Code that installed tools share, like the status lines, is in `home/.local/lib/`.

Install removes files it copied before that the repo no longer has, except
merged configs (below), where apps keep their own settings.

Files in `home/` and `editors/` replace the installed copy, unless they're in
`mergedConfigs` (`bin/install.zsh`). Those are merged instead: values changed
on the machine since the last install are kept
([`bin/lib/merge-config.ts`](bin/lib/merge-config.ts)). That's how the Claude Code,
Codex and Grok Build CLI settings are installed: the repo has only some of
their keys, and the apps keep the rest (login, model, caches) in the same file.

T3 Code's settings (`home/.t3/userdata/`) work the same way: the repo has only
the preferences I chose and the shortcuts I changed. A changed command has all
its Mac shortcuts there, because T3 Code only adds the defaults of commands the
file doesn't have. On a new Mac, install before opening T3 Code for the first
time, or its defaults count as local changes and win. If it was already opened,
quit it, delete `keybindings.json` and `client-settings.json` from
`~/.t3/userdata/`, and install again.

`home/Projects/captain/` has the rules for the captain: a pinned T3 Code thread
that sends each request to a thread in the right project and does no project work
itself. The rest of `~/Projects` isn't touched.

In any installed file, `{{HOME}}` becomes the home folder and `{{NODE}}` the
absolute path of fnm's default Node, for apps that don't expand `~` or don't
have Node on their PATH.

## Shared CI and websites

My other repos call these from their own workflows, at `@main`:

- [`shared-ci.yml`](.github/workflows/shared-ci.yml) runs `run`
  (like `make ci`) on `runner`, for up to 10 minutes unless `timeout-minutes`
  says otherwise. It sets up Node when there's an `.nvmrc`, pnpm when there's a
  `pnpm-lock.yaml`, and Bun when there's a `bun.lock`.
- [`shared-pages.yml`](.github/workflows/shared-pages.yml) publishes the
  repo's `site/` folder, or `path`, to GitHub Pages. For a site that needs
  building, `build` is the command, with Node and pnpm set up as above.

## App icons

[`lib/make-icons.swift`](lib/make-icons.swift) renders a square SVG to the
outputs you name. It needs only Xcode:

```sh
swift lib/make-icons.swift AppIcon.svg \
  --ios ios/Assets.xcassets/AppIcon.appiconset \
  --mac Resources/Assets.xcassets/AppIcon.appiconset \
  --icns AppIcon.icns \
  --png 256:readme-icon.png
```

Draw the art to the edges of the square, so one SVG works everywhere: iOS rounds
the corners itself, and Mac icons get their margins, rounded corners and faint
border here. An SVG that's already shaped for the Mac is drawn as it is, but
can't make an iOS icon. `--png` always draws the SVG as it is. SVGs with a
`<filter>`, such as a blurred shadow, are rejected because macOS can't draw it.

## Mac releases

Mac apps that call the reusable workflow
[`shared-mac-release.yml`](.github/workflows/shared-mac-release.yml) all release
the same way, with `lib/mac-release/`:

1. `make release-patch` (or `-minor`, `-major`) in the app runs `tag.zsh`: from
   a clean `main` that matches `origin`, it previews the notes and pushes the
   next `vMAJOR.MINOR.PATCH` tag.
   With `--needs <workflow file>` it refuses to tag a commit unless that
   workflow's latest full run on it passed (for slow checks started by hand).
2. The tag starts the app's `release.yml`, which calls
   `shared-mac-release.yml`. With `required-workflow: <workflow file>` it makes
   the same check first (`check-run.sh`), so a tag pushed by hand can't skip it.
   Then it runs the app's `checks` (`make ci`) and its `build` (`make release`),
   which builds the signed app and packages it with `dmg.zsh`.
3. It adds the checksum and the Sparkle `appcast.xml` (`appcast.zsh`), and
   checks the app's signature and version and the feed (`check-dmg.zsh`).
4. It publishes the GitHub release with notes from `changelogithub`, then
   downloads it to check it's what was built and that apps are offered it
   (`check-release.sh`). Apps read the feed at
   `releases/latest/download/appcast.xml` (`SUFeedURL`).

Running **Release** from an app's Actions tab is a test: it builds the current
commit as 0.0.0 and never publishes it. To repeat a release, re-run its jobs.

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
make backup-brewfile # Rewrite home/.Brewfile from installed packages
make install-brew    # Install listed packages, upgrade everything, ask to remove unlisted ones
```

`home/.Brewfile` installs as `~/.Brewfile`, so `brew bundle --global` works
anywhere. `backup-brewfile` keeps the listed App Store apps and rewrites the
rest from installed packages.

## Development

```sh
make lint             # make fix to apply fixes
make test             # Script and mod tests, and a skills build
make ci               # Both of the above, as CI does
make build-skills     # Preview built skills and AGENTS.md in build/
make verify-herdr     # Check the installed Herdr App mods
```

## Skills

[`agents/skills/`](agents/skills) holds the `goerwin-*` skills for day-to-day
work. Agents run them when asked, by name or in plain words. They also pick
`goerwin-ui` on their own to show pages and collect answers. It keeps its
pages in `~/.goerwin/ui/`. A skill's `tests/` run with `make test` and aren't
installed.

A `[Include: name.md](../shared/name.md)` line pulls in
`agents/skills/shared/name.md`, and `name.md#heading` pulls in only that
section. The lines stay clickable links on GitHub. `AGENTS.md` can include
shared files the same way. After editing it or a shared file, run
`make install-skills`. Only files used by two or more skills, or by a skill
and `AGENTS.md`, go in `shared/`.
