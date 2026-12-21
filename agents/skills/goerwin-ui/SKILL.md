---
name: goerwin-ui
description: Show the user a local web page instead of plain text, and get their answers back from it. Use when a reply reads better as a page (tables, charts, side-by-side options, a long report) or when you need several answers from the user at once (3 or more questions, picking from many options, ranking, sliders), including question rounds like a grilling session. Not for one short question or a yes/no.
---

# Goerwin UI

Show the user one HTML page in their browser and, when it asks something,
wait for their answers. Each page is on its own: once the user sends it, its
server stops and they come back to you. More questions later mean a new page.

Run the script with Node from this skill's folder, writing its full path in
every command (shell variables don't carry between commands):

```sh
node <this skill's folder>/scripts/ui.ts new
# {"id": "20261219-143005-a1b2", "dir": "/Users/me/.goerwin/ui/20261219-143005-a1b2/page"}

node <this skill's folder>/scripts/ui.ts open 20261219-143005-a1b2 --title "DB choices"
# {"id": "20261219-143005-a1b2", "url": "http://127.0.0.1:52144/…/"}

node <this skill's folder>/scripts/ui.ts wait 20261219-143005-a1b2
# Blocks until the user sends the page, then prints the answers.
```

## Steps

1. **Make a page** with `new`. It prints the page's id and its folder
   (`dir`).
2. **Write the page** to `index.html` in that folder, with any files it
   links (mockups, images, other pages). Write only the content, as an HTML
   fragment: the kit adds the document, styles, the Send bar, and the answer
   collection. See [Pages](#pages).
3. **Open it** with `open <id>`. Add `--view` when there's nothing to answer
   (a report, a chart), and stop there. Add `--tailnet` when the user is on
   another device (a phone, or driving this session remotely); it opens no
   browser, so give them the printed URL.
4. **Say in one line** what's on the page, then run `wait` with a command
   timeout of at least 10 minutes (Claude Code: `timeout: 600000`). It exits
   2 after 9 minutes with no answer: run `wait` again. After 6 waits in a
   row, stop and tell the user the page is still open.
5. **Use the answers** like a chat reply from the user. If they answer in
   the chat instead, use that and stop waiting.

To ask again on a page that was sent (the user forgot something, or you
want to check an answer), edit its `index.html` if needed, then run
`open <id>` again and `wait`. It opens as new; the earlier answers are kept
in `answers-1.json` (`-2`, …). Don't run `new` and rewrite the page.

Exit codes: 0 done, 1 error (read stderr), 2 no answer yet. Each page keeps
its files, answers, and logs in `~/.goerwin/ui/<id>/`; `new` deletes pages
older than 30 days.

## Answers

```json
{
  "id": "20261219-143005-a1b2",
  "submittedAt": "2026-12-19T14:31:02.000Z",
  "fields": { "db": "postgres", "features": ["auth", "search"], "priority": ["speed", "cost"], "interval": 15 },
  "comment": "Free text from the box next to the Send button"
}
```

Each named field gives one entry:

- Radio group: the chosen value, or `null`. "Other" gives the typed text.
- Checkbox group: an array of the checked values. A lone checkbox: `true` or `false`.
- Number and range: a number, or `null` when empty.
- Text, textarea, select: the string. Multiple select: an array.
- `.ui-rank` list: its `data-value`s in the user's order.

## Pages

Before writing a page, read the reference closest to it and start from its
markup:

- [questions.html](references/questions.html): every kind of question and
  input.
- [mockups/](references/mockups/index.html): picking between mockups, one
  mockup shared by a few questions, and links to full-size mockups. Copy the
  whole folder as a start.
- [report.html](references/report.html): a page with nothing to answer
  (`--view`): stats, a chart, notes, a table.

Dark mode only. Start from the kit's classes and colors, then go as far as
the content needs: your own `<style>` and `<script>`, more files, links to
other pages. The kit only needs named fields (or `.ui-rank`) to collect
answers.

- **Keep each question whole.** Everything a question needs (its mockups,
  screenshots, tables, code) goes inside its `fieldset.ui-q`, between the
  legend and the options. Never put the visuals at the top and the
  questions below: the user can't tell which picture belongs to which
  question. Material shared by a few questions goes in a `section.ui-section`
  with them.
- **Ask everything at once.** Put all the questions you can ask now on one
  page (for a grilling round, the whole frontier), numbered when there are
  several.
- **Recommend on the page.** Preselect your recommendation and badge it,
  not only in the chat.

### Components

- `fieldset.ui-q`: one question, with a `legend` and an optional
  `p.ui-help`. `data-other` adds an "Other" option with a text box.
- `label.ui-card`: an option, with a radio or checkbox, a `<b>` title, and a
  `<span>` description. `data-recommended` adds a "Recommended" badge;
  `checked` preselects it.
- `div.ui-choices`: option cards side by side. A preview in a card
  (`figure.ui-shot`, `img`, or `svg`) spans it, above the title.
- `figure.ui-shot`: a framed `img`, inline `svg`, `video`, or `iframe`
  (420px tall; set `style="height: …"`), with an optional `figcaption`. The
  kit adds an "Open ↗" link to see it full size in a new tab; `data-open`
  on the figure sets its URL (needed for inline SVG).
- `section.ui-section`: an `h2`, shared material, and its questions, held
  together by a rail on the left.
- `ol.ui-rank[data-name]` with `li[data-value]`: a ranking; the kit adds
  up/down buttons.
- `label.ui-field`: `<span>Label</span>` and an input, textarea, or select.
  `required` works on every field. A range shows its value; `data-unit`
  adds a unit.
- To show: `.ui-grid` of `.ui-stat` (`<b>42</b><span>label</span>`),
  `.ui-cols` for side by side, `.ui-box`, notes `.ui-note` `.ui-good`
  `.ui-warn` `.ui-bad`, `.ui-tag`, tables (`td.num` for numbers),
  `<details>`, and `<pre><code>`. Wrap the page in `<div class="ui-wide">`
  for wide tables or big mockups.
- Colors: `var(--ui-fg)`, `--ui-muted`, `--ui-line`, `--ui-surface`,
  `--ui-accent`, `--ui-good`, `--ui-warn`, `--ui-bad`, and chart series
  `--ui-c1` to `--ui-c6`, in that order. Draw charts as inline SVG.

### Files and links

Everything in the page's folder is served next to the page, so link files by
relative path: `<img src="shot.png">`, `<iframe src="mockup-a.html">`,
`<a href="mockup-a.html" target="_blank">`. Other HTML files are served as
they are, without the kit, so a mockup can be a full page of its own.
Dotfiles aren't served.

When a page has many or large mockups, keep the questions tight: put each
mockup in its own HTML file and link it from its question (a thumbnail with
"Open ↗", or a link) instead of stacking them all on the page. External
links and images work too but need a network, so prefer local files.
