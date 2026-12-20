---
name: goerwin-ui
description: Show the user a local web page instead of plain text, and get their answers back from it. Use when a reply reads better as a page (tables, charts, side-by-side options, a long report) or when you need several answers from the user at once (3 or more questions, picking from many options, ranking, sliders), including question rounds like a grilling session. Not for one short question or a yes/no.
---

# Goerwin UI

Show the user an HTML page in their browser, and when it asks something,
wait for their answers. One session is one server and one browser tab. Each
page you put in it is a **round**: the tab switches to the new round by
itself, so later questions go in the same session, not a new one.

Run the script with Node from this skill's folder. Write its full path in
every command (shell variables don't carry between commands):

```sh
node <this skill's folder>/scripts/ui.ts start --title "DB choices"
# {"session": "20261219-143005-a1b2", "url": "http://127.0.0.1:52144/…/"}

node <this skill's folder>/scripts/ui.ts ask 20261219-143005-a1b2 page.html
# Blocks until the user sends the page, then prints the answers.
```

| Command                                  | Does                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `start [--title T] [--tailnet]`          | Starts a session and opens it in the browser. Prints `session`, `url` |
| `ask <session> <page.html\|->`           | Shows the page, waits, prints the answers                             |
| `show <session> <page.html\|->`          | Shows the page; nothing to answer, doesn't wait                       |
| `wait <session>`                         | Waits again for the current round's answers                           |
| `stop <session>` · `list`                | Stops the server (files stay) · lists sessions                        |

Exit codes: 0 done, 1 error (read stderr), 2 no answer yet.
Sessions, pages, answers, and logs are kept in `~/.goerwin/ui/sessions/<id>/`.

## Steps

1. **Start** one session for the conversation and reuse it. Start another
   only if its server stopped (`ask` exits 1 saying so). If the user is on
   another device (a phone, or driving this session remotely), add
   `--tailnet` and give them the printed URL. Otherwise the page opens in
   their browser.
2. **Write the page** to a file in a temp or scratch folder. Write only the
   content, as an HTML fragment: the kit adds the document, styles, the send
   bar, and the answer collection. See [Pages](#pages).
3. **Say in one line** what's on the page, then run `ask`. Give the command
   a timeout of at least 10 minutes (Claude Code: `timeout: 600000`). `ask`
   gives up after 9 minutes and exits 2; then run `wait`. After 6 waits in a
   row, stop and tell the user the page is still open.
4. **Use the answers** like a chat reply from the user. If they answer in
   the chat instead, use that, and the unanswered round is simply replaced
   by your next one.
5. For the next round (follow-up questions, results, the next batch of a
   grilling), go back to step 2 with the same session.
6. When the topic is done, run `stop`. An idle server stops by itself after
   4 hours anyway.

## Answers

```json
{
  "session": "20261219-143005-a1b2",
  "round": 2,
  "submittedAt": "2026-12-19T14:31:02.000Z",
  "fields": { "db": "postgres", "features": ["auth", "search"], "priority": ["speed", "cost"], "budget": 40 },
  "comment": "Free text from the box next to the send button"
}
```

Each named field gives one entry:

- Radio group: the chosen value, or `null`. "Other" gives the typed text.
- Checkbox group: an array of the checked values. A lone checkbox: `true` or `false`.
- Number and range: a number, or `null` when empty.
- Text, textarea, select: the string. Multiple select: an array.
- `.ui-rank` list: its `data-value`s in the user's order.

## Pages

Dark mode only: use the kit's classes and colors, and add `<style>` only for
what they don't cover. No external scripts, fonts, or images: pages must
work offline and on a phone. Draw charts as inline SVG.

A question page:

```html
<h1>Storage for the sync service</h1>
<p>Two decisions block the schema. My recommendation is selected.</p>

<fieldset class="ui-q" data-other>
  <legend>1. Which database?</legend>
  <p class="ui-help">We need joins across users and devices.</p>
  <label class="ui-card" data-recommended>
    <input type="radio" name="db" value="postgres" required checked>
    <b>Postgres</b><span>Managed, joins, JSON columns.</span>
  </label>
  <label class="ui-card">
    <input type="radio" name="db" value="sqlite">
    <b>SQLite</b><span>One file, no server, single writer.</span>
  </label>
</fieldset>

<fieldset class="ui-q">
  <legend>2. Rank what matters most</legend>
  <ol class="ui-rank" data-name="priority">
    <li data-value="speed">Speed</li>
    <li data-value="cost">Cost</li>
    <li data-value="ops">Low maintenance</li>
  </ol>
</fieldset>

<fieldset class="ui-q">
  <legend>3. Monthly budget</legend>
  <input type="range" name="budget" min="0" max="200" step="10" value="40">
</fieldset>
```

- **Questions:** one `fieldset.ui-q` each, with a `legend` and an optional
  `p.ui-help`. Number them when there are several.
- **Options:** `label.ui-card` with a radio or checkbox, a `<b>` title, and a
  `<span>` description. `data-recommended` adds a "Recommended" badge;
  `checked` preselects it.
- **Other:** `data-other` on the `fieldset.ui-q` adds an "Other" option with
  a text box.
- **Ranking:** `ol.ui-rank[data-name]` with `li[data-value]`; the kit adds
  up/down buttons.
- **Free input:** `label.ui-field` holding `<span>Label</span>` and an
  input, textarea, or select. `required` works on every field. A range
  shows its value; `data-unit="%"` adds a unit.
- **Show:** `.ui-grid` of `.ui-stat` (`<b>42</b><span>label</span>`),
  `.ui-cols` for side by side, `.ui-box`, notes `.ui-note` `.ui-good`
  `.ui-warn` `.ui-bad`, `.ui-tag`, tables (`td.num` for numbers),
  `<details>`, and `<pre><code>`. Wrap the page in `<div class="ui-wide">`
  for wide tables.
- **Colors:** `var(--ui-fg)`, `--ui-muted`, `--ui-line`, `--ui-surface`,
  `--ui-accent`, `--ui-good`, `--ui-warn`, `--ui-bad`, and chart series
  `--ui-c1` to `--ui-c6`, in that order.

Group a round's questions on one page, as many as are ready to ask (the
whole frontier of a grilling round). Put your recommendation in the page
(preselected and badged), not only in the chat.
