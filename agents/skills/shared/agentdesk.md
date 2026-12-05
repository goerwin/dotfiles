## Agentdesk

Agentdesk is the user's local dashboard for PRs, drafts, and reviews. Use it
only when `agentdesk` is installed and knows the PR's repository
(`agentdesk instructions --repo OWNER/REPO` succeeds); otherwise skip this
section. A failed call says why: fix the input and retry. If it still fails,
carry on without Agentdesk and say so.

`agentdesk guide` explains how it works, and `agentdesk guide --section NAME`
prints one workflow (`--list` names them); `agentdesk help COMMAND` gives the
exact flags. `agentdesk show URL` prints the full context behind an Agentdesk
link.
