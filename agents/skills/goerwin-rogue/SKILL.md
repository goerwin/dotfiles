---
name: goerwin-rogue
description: Try to break a project as a user, through its code and under load, and report the bugs.
argument-hint: "[user | code | performance] [scope] [and fix them]"
disable-model-invocation: true
---

# Goerwin Rogue

Try to break the project and prove what you break. Be creative, and hunt first
for silent damage: lost data, or wrong answers that look right.

## Modes

Run the modes the user names, or all that apply:

- **User:** use the real app or installed package like a careless or hostile
  person: odd input, quitting halfway, going offline, huge amounts of data.
- **Code:** read the code for bugs a user would rarely hit, then trigger them.
  Comparing random input against a trusted source finds what reading misses.
- **Performance:** measure what gets slow as the data grows. Report only
  slowness backed by numbers.

The scope is the whole project unless the user limits it, for example to what's
new since the last round.

## Rules

- Use only made-up data and local or test services, never the user's real
  accounts, data or devices.
- Work in a temporary worktree or copy, including uncommitted work that's in
  scope. Delete what you created when you finish.
- Reproduce every bug, and suspect your own setup first: was "offline" really
  offline?
- For several modes on a project that isn't small, start one agent per mode, all
  from the same code, each with its own worktree, simulator, ports and data.
  Measure performance after the others finish, since they distort the numbers.
  Then reproduce their bugs yourself and merge them into one report.

## Report

List the bugs, worst first, each with the shortest steps to reproduce it. Keep
suspicions you couldn't trigger and product decisions apart from the bugs, and
say what you didn't test. Suggest at most three improvements. End by asking
which bugs to fix.

## Fix

Fix only what the user chooses, or everything if they said so up front, but
always ask before changing saved data or how the product is meant to work. Make
all the fixes in one worktree, then go rogue on them too, until no fix brings a
new bug.
