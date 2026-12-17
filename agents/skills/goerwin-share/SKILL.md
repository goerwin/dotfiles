---
name: goerwin-share
description: Share something visual from this machine (image, video, HTML page, local web app) with the user's other devices over the tailnet. Use only when explicitly invoked.
disable-model-invocation: true
---

# Goerwin Share

The user is on another device (phone, another computer) and wants to see
something this machine renders. Share it with `tailnet-share`; run
`tailnet-share --help` first for usage.

- **File or folder:** run `tailnet-share <path>` in the background, give the
  user the printed URL, and stop it when they're done.
- **Local web app:** start the dev server bound to `0.0.0.0` (e.g.
  `--host 0.0.0.0`), then run `tailnet-share <port>` and give the user the URL.
- **Plain web URL:** don't use `tailnet-share`; give the link as is.
