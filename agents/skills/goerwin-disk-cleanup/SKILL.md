---
name: goerwin-disk-cleanup
description: Find what's using disk space on this Mac (macOS only) and delete only what the user approves. Use only when the user asks to free up or check disk space, by name or in plain words.
---

# Goerwin Disk Cleanup

Free up disk space on a Mac. This skill is macOS only: on any other system,
say so and stop. Never delete anything the user hasn't approved. Give sizes
in GB, and say what each deletion costs later: re-downloading, rebuilding, or
losing data.

## Scan

Check free space first with `df -h /System/Volumes/Data`. Then size the home
folder and drill into whatever is big with
`du -sh DIR/* DIR/.[!.]* 2>/dev/null | sort -hr | head -20`, until each big
folder is explained. `du` over a large home can take minutes, so give it a
long timeout. Measure through symlinks or shared stores only once, so nothing
is counted twice.

Places space often goes:

- **Caches:** `~/Library/Caches`, `~/.cache`, and package manager caches and
  stores (Homebrew, npm, pnpm, yarn, bun, pip, uv, cargo, gradle, maven).
- **Build output:** Xcode `DerivedData`, `iOS DeviceSupport` and simulators,
  and `node_modules`, `target`, `.venv`, `dist` and `build` in project folders.
- **Containers and VMs:** Docker's disk, other VM images.
- **Local AI models:** Hugging Face, Ollama, LM Studio, and apps that
  download their own models into `~/Library/Application Support`.
- **App data:** big folders in `~/Library/Application Support`,
  `~/Library/Containers` and `~/Library/Group Containers`.
- **User files:** Downloads, the Trash, old installers, videos.

## Ask

Group the findings by risk, with sizes, and ask what to clean in one
multiple-choice question that allows several answers:

- **Rebuilds on its own:** caches and build output.
- **Needs a reinstall or download:** dependencies, models, images.
- **Can lose data:** container disks, app data, user files. Show what's
  inside before asking.

Before offering models or app data, check whether an installed app still
uses them, for example by grepping its settings for the name, and recommend
keeping those. Offer only the parts the user might want gone, such as one
model out of several.

## Clean

- Prefer the tool's own cleanup command over `rm` when it has one
  (`brew cleanup`, `npm cache clean --force`, `docker system prune`,
  `ollama rm`, the Hugging Face CLI's cache commands). They know which files
  are shared and still in use.
- Check that an app is closed before deleting its data or disk image.
- Keep what sits next to a cache but isn't one, like a package manager's
  global binaries.
- When unsure, move things to the Trash instead of deleting them.

## Report

Check free space again. Say how many GB came back from each item, and what
the user has to do later: reinstall dependencies, rebuild, or download
models and images again.
