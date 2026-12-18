## Triage file

`TASK/triage.md` holds every decision on review findings and PR feedback,
and what came of it. Each triage pass adds one section. Nobody edits or
deletes an entry, except to add its progress line.

~~~md
## Triage 2 · 2026-12-18T10:00:00-05:00 · @ 3f2a1c9

### review-03#F2: Menu crashes on empty list

`src/menu.tsx:42-48` · high · accepted
fix: Guard in the route instead, and add a route test.
fixed: 9c1e2ab

### https://github.com/acme/app/pull/42#discussion_r1234567: Rename the prop

`src/menu.tsx:95` · pushed back
thread: PRRT_kwDOAbc123
why: The prop name matches the design token; renaming it breaks theming.
sent: https://github.com/acme/app/pull/42#discussion_r7654321
~~~

- The section heading holds the date, from `date -Iseconds`, never a guess,
  and the commit triaged.
- An entry's heading is the item's ID and a short title in your own words:
  the finding's ID, the URL of the PR comment it answers, or `you-N#M` for the
  user's own note M in section N.
- The next line is the location (`path:line`, `path:start-end`, or
  `general`), the severity for findings, and the decision.
- `thread` is the review thread's ID, for feedback in a thread.
- `why` gives the reason. It's required for every decision but `accepted`,
  and a regression's is `regression of review-02#F4`.
- `fix` is the fix the user picked when it differs from the finding's. It
  replaces the finding's fix; the finding stays as the evidence. A user's
  note has only its `fix` line: the request in their words.
- An ID's last entry wins. Changing a decision means a new entry in a later
  section, never an edit.

| Decision | Meaning |
| --- | --- |
| `accepted` | Act on it: implement fixes it on your branch, and publish posts it on someone else's PR. |
| `rejected` | A finding not worth acting on. |
| `pushed back` | Feedback you disagree with; the reply says why. |
| `question` | Feedback that needs facts only the reviewer has; `why` holds the question. |
| `duplicate` | Same as another entry or a comment already on the PR; `why` names it. |
| `gone` | Already fixed, or its subject no longer exists. |

Progress lines:

- `fixed: SHA`: implement fixed an `accepted` entry.
- `deferred: REASON`: implement couldn't fix it; triage decides it again.
- `posted`: publish posted an `accepted` finding on someone else's PR.
- `sent: URL`: publish sent the reply to a piece of feedback.
- `dropped: REASON`: publish skipped a reply whose thread was resolved or
  answered meanwhile.

### Listing

Findings no triage has decided yet:

~~~sh
comm -23 \
  <(grep -H '^### F[0-9]*:' TASK/reviews/*.md |
    sed -E 's|^.*/(review-[0-9]+)\.md:### (F[0-9]+):.*|\1#\2|' | sort -u) \
  <(grep -o '^### review-[0-9]*#F[0-9]*' TASK/triage.md 2>/dev/null |
    cut -c5- | sort -u)
~~~

Every entry's current state, as `ID, decision, progress, location, title`,
with `-` for no progress yet. Filter the columns, such as
`| awk -F '\t' '$2 == "accepted" && $3 == "-"'` for what's left to fix:

~~~sh
awk -F ' · ' '
  /^### / {
    id = substr($0, 5); sub(/: .*/, "", id); title = substr($0, length(id) + 7)
    if (!(id in seen)) { seen[id] = 1; order[++n] = id }
    item[id] = title; progress[id] = "-"; decision[id] = ""; loc[id] = ""; next
  }
  id != "" && /^`/ && decision[id] == "" { loc[id] = $1; decision[id] = $NF }
  id != "" && /^(fixed|deferred|sent|posted|dropped)(:|$)/ { progress[id] = $0 }
  END {
    for (i = 1; i <= n; i++) {
      k = order[i]
      printf "%s\t%s\t%s\t%s\t%s\n", k, decision[k], progress[k], loc[k], item[k]
    }
  }' TASK/triage.md
~~~
