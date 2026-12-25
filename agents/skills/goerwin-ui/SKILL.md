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

**Changing an open page:** edit its files. The open tab reloads by itself
and keeps what the user already filled in, so don't run `open` again. Use
this when the user asks for a change in the chat while the page is open,
then run `wait` again.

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
- Ranking: its `data-value`s in the user's order.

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

Write plain HTML and say what each thing is; the kit decides how it looks
and where it goes. It puts options side by side and adapts to the window and
to phones. **Don't write layout**: no grids, columns, widths, or heights for
the components below.

- **Keep each question whole.** Everything a question needs (its mockups,
  screenshots, tables, code) goes inside its `fieldset`. Never put the
  visuals at the top and the questions below: the user can't tell which
  picture belongs to which question. Material shared by a few questions goes
  in a `section` with them.
- **Ask everything at once.** Put all the questions you can ask now on one
  page (for a grilling round, the whole frontier), numbered when there are
  several.
- **Recommend on the page.** Preselect your recommendation and badge it,
  not only in the chat.
- **Keep options short**, a line or two each, so they're easy to compare.
  When they differ in more than 3 ways, add a table.

### Components

To ask:

- `<fieldset>`: one question. A `<legend>`, then an optional `<p>` that
  explains it. `data-other` adds an "Other" row with a text box.
- `<label>` with a radio or checkbox: an option. `<b>` is its title and
  `<span>` its description; a `<figure>` or `<pre>` in it is its preview. For
  an HTML mockup, use a link: `<a href="mockup-a.html">Dark header mockup</a>`.
  `data-recommended` adds a badge; `checked` preselects it.
- `<label>` with any other input, a textarea, or a select: a field, with its
  name in a `<span>`. `required` works on every field. A range shows its
  value; `data-unit` adds a unit.
- `<ol data-name="…">` with `<li data-value="…">`: a ranking.
- `<section>`: an `<h2>`, shared material, and the questions about it.

To show:

- `<figure>`: an `img`, `video`, or inline `svg`, never an `iframe`, with an
  optional `<figcaption>`. A click opens it large in a modal.
- `<table>` (`class="num"` on number cells), `<details>`, `<pre><code>`.
- `<div class="ui-stat"><b>42</b><span>label</span></div>`: a number.
- `<div class="ui-box">`: a box of content.
- `<div class="ui-row">`: puts the boxes, stats, or figures in it side by side.
- Notes: `ui-note`, `ui-good`, `ui-warn`, `ui-bad`. A small tag: `ui-tag`.
- Charts: inline SVG, with the series colors `var(--ui-c1)` to `--ui-c6` in
  that order. Other colors: `--ui-fg`, `--ui-muted`, `--ui-line`,
  `--ui-surface`, `--ui-accent`, `--ui-good`, `--ui-warn`, `--ui-bad`. The
  page is always dark.

For something these don't cover, write your own `<style>` and `<script>`.
The kit leaves a tag alone when it has a class of yours, and still collects
its named fields.

### Files and links

Everything in the page's folder is served next to the page, so link files by
relative path: `<img src="shot.png">`, `<a href="mockup-a.html">`. Other HTML
files are served as they are, without the kit, so a mockup can be a full page
of its own. Dotfiles aren't served.

Links to these files open in the modal, and links to other sites in a new
tab. External images need a network, so prefer local files.
