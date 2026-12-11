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

<!-- include: diff-base.md -->

## Review

For a PR, read its description and comments (`gh pr view URL --comments`) and
don't repeat existing findings. Read callers and surrounding code to establish
behavior, and run focused checks when they establish a finding. For a plan or
design, judge it against the goal and cite its sections instead of file
paths.

<!-- include: reviewers.md -->

<!-- include: agents.md -->

<!-- include: ../../AGENTS.md#Code -->

<!-- include: criteria.md -->

<!-- include: probes.md -->

<!-- include: rubrics.md -->

<!-- include: reports.md -->

<!-- include: agentdesk.md -->

Follow `agentdesk guide --section review-a-pr` to record a review there:

- When the prompt gives an Agentdesk review run, you are one of its reviewers:
  record your findings in that run instead of a findings file.
- When you review a PR yourself, create one run with every reviewer's name
  and record each merged finding once, under the reviewer that found it, so
  the user can turn them into review comments. Mark each reviewer done.
- The Markdown report is still saved either way.
