## Agentdesk

Agentdesk is the user's local dashboard for PRs, drafts, and reviews. Use it
only when `agentdesk` is installed and knows the PR's repository
(`agentdesk instructions --repo OWNER/REPO` succeeds); otherwise skip this
section. A failed call says why: fix the input and retry. If it still fails,
carry on without Agentdesk and say so.

An Agentdesk link (`http://127.0.0.1:4317/s/SPACE/...`) names the space in its
path; `agentdesk show <url>` prints the full context behind it, including the
repository and PR.
