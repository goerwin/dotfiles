## Git

- Commit with Conventional Commits subjects in 1 or 2 short lines
  (`fix: keep cursors stable across pages`). No body unless strictly needed,
  and never add co-authors.
- Stage files by path. Never stage, commit, stash, or clean anything in
  `.task/`; that's the user's.
- Never squash or rewrite history, and never stash, reset, or discard work you
  didn't make.

## Outgoing

Anything that leaves the machine (pushes, PRs, review comments, replies)
needs one confirmation from the user first.

- Show everything in one list, then ask once. The list shows exactly what
  will be sent: each item's header line holds a tag and a link that stay in
  the list, and the quoted text goes out word for word.

  ~~~text
  Posting as @goerwin on PR #42 (after pushing 2 commits):

  1. Reply · src/menu.tsx:95 · applied
     https://github.com/acme/app/pull/42#discussion_r1234567
     > Fixed, the playground had the same issue so it switches rows too.
  ~~~

- Name the account (`gh api user --jq .login`). Push only to the current
  branch, never to the default branch or someone else's PR.
- Never leak what isn't public: no links except to this GitHub repository, no
  ticket keys or links (unless the user wrote one into the text), chat
  threads, people's or team names, internal hostnames, customer data, or
  secrets. This covers commit messages, branch names, PR titles and
  descriptions, comments, and replies. `.task/` is private and can hold
  anything; what you write from it can't.
- GitHub text sounds like a person wrote it: casual, direct, brief, no
  hedging, no em dashes. No praise openers ("Good catch"), restating the
  comment, "I've updated X to Y" narration, or lists and headers in short
  replies. When the fix speaks for itself, "Fixed" is the whole reply.
- When sending stops partway, say what went out and retry only the rest.
