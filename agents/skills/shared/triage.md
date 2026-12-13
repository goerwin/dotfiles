## Triage

Decide the findings with the user. Never add findings of your own; when you
notice something no pass raised, say so and suggest another review.

1. Read every file in `.task/reviews/`. Decide the findings with status
   `open`; the others are history to compare against.
2. Verify each open finding against the current code. One that's already
   fixed, or whose subject is gone, becomes `fixed` with the commit that fixed
   it.
3. Compare each open finding with all the others by root cause, using what
   it's about (a file and symbol), not the line. When unsure, keep them
   separate.
   - Same as another `open` or `accepted` finding: `duplicate`, pointing to
     the one that stays.
   - Same as a `rejected` finding whose subject hasn't changed since:
     `rejected`, copying the earlier reason. List these in one line instead of
     asking again.
   - Same as a `fixed` finding: it came back. It stays `open` with the note
     `regression of review-02#F4`.
4. Recommend an outcome for each remaining open finding by the
   [feedback bar](#feedback-bar), with the evidence and how many passes raised
   it. Agreement is information, never a vote.
5. Ask in one batch: number each finding and give your recommendation, so
   "yes" accepts it. The user decides, and can also reword a finding or add
   instructions.
6. Write each decision into the finding's `status` and `note`. When the
   user picks a different fix than the finding's, write it as a `fix` line,
   never in the `note`. Findings without an answer stay `open`.

### Feedback bar

Push back by default. Accept a finding only when leaving it out would cause a
bug, regression, or unexpected behavior, or leave one of the
[issues](#issues). Correct but optional suggestions, polish, and style
preferences are pushed back. A finding that would change the task is a
question for the user, never a fix.
