---
name: goerwin-review
description: Review a branch, PR, uncommitted work, or plan, by this session or by several models from different providers, and save a findings report. Reviews only; never fixes. Use only when explicitly invoked.
argument-hint: "[PR URL | branch | plan] [models…] [adversarial | design]"
disable-model-invocation: true
---

# Goerwin Review

Review without editing anything. This session reviews by default; when the
user asks for more reviewers or names models, run the
[reviewers](#reviewers) and merge their findings into one report. A PR URL
must belong to this checkout's repository; never clone.

<!-- include: base.md -->

## Review

For a PR, read its description and comments (`gh pr view URL --comments`) and
don't repeat existing findings. Read callers and surrounding code to establish
behavior, and run focused checks when they establish a finding. For a plan or
design, judge it against the goal and cite its sections instead of file
paths.

<!-- include: reviewers.md -->

<!-- include: criteria.md -->

<!-- include: probes.md -->

<!-- include: rubrics.md -->

<!-- include: reports.md -->

<!-- include: agentdesk.md -->

When the prompt gives an Agentdesk review run, you are one of its reviewers:
record each finding with the `agentdesk review finding add` and
`agentdesk review done` commands it gives, instead of a findings file.

When you review a PR yourself, also record the merged findings there, so the
user can turn them into review comments:

```sh
agentdesk review new --space SPACE --repo OWNER/REPO --pr N [--rubric design|adversarial] \
  --reviewer "MODEL A" --reviewer "MODEL B"
agentdesk review finding add --run RUN --reviewer "MODEL A" --path FILE --line N \
  [--end-line N] [--side RIGHT|LEFT] --severity SEVERITY --title TITLE --body-file F
agentdesk review done --run RUN --reviewer "MODEL A" --score N
```

- Record each merged finding once, under the reviewer that found it. Leave out
  `--path` and the line options for a general finding.
- `--severity` is `blocking`, `suggestion`, `critical`, `high`, `medium`, or
  `low`. `review new` prints the run ID and its Agentdesk link.
- The Markdown report is still saved either way.
