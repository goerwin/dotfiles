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
node <this skill's folder>/scripts/ui.ts open page.html --title "DB choices"
# {"id": "20261219-143005-a1b2", "url": "http://127.0.0.1:52144/…/"}

node <this skill's folder>/scripts/ui.ts wait 20261219-143005-a1b2
# Blocks until the user sends the page, then prints the answers.
```

## Steps

1. **Write the page** to a new folder of its own in a temp or scratch
   folder, with any files it links (mockups, images). Write only the
   content, as an HTML fragment: the kit adds the document, styles, the
   Send bar, and the answer collection. See [Pages](#pages).
2. **Open it** with `open`. Add `--view` when there's nothing to answer
   (a report, a chart), and stop there. Add `--tailnet` when the user is on
   another device (a phone, or driving this session remotely); it opens no
   browser, so give them the printed URL.
3. **Say in one line** what's on the page, then run `wait` with a command
   timeout of at least 10 minutes (Claude Code: `timeout: 600000`). It exits
   2 after 9 minutes with no answer: run `wait` again. After 6 waits in a
   row, stop and tell the user the page is still open.
4. **Use the answers** like a chat reply from the user. If they answer in
   the chat instead, use that and stop waiting.

Exit codes: 0 done, 1 error (read stderr), 2 no answer yet. Pages, answers,
and logs are kept in `~/.goerwin/ui/<id>/`.

## Answers

```json
{
  "id": "20261219-143005-a1b2",
  "submittedAt": "2026-12-19T14:31:02.000Z",
  "fields": { "db": "postgres", "features": ["auth", "search"], "priority": ["speed", "cost"], "budget": 40 },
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

Dark mode only. Start from the kit's classes and colors below, then go as
far as the content needs: your own `<style>` and `<script>`, other files,
links to other pages. The kit only needs named fields (or `.ui-rank`) to
collect answers.

**Keep each question whole.** Everything a question needs (its mockups,
screenshots, tables, code) goes inside its `fieldset.ui-q`, between the
legend and the options. Never put the visuals at the top and the questions
below: the user can't tell which picture belongs to which question.
Material shared by a few questions goes in a `section.ui-section` with them.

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
  <legend>2. Which settings layout?</legend>
  <div class="ui-choices">
    <label class="ui-card" data-recommended>
      <input type="radio" name="layout" value="tabs" required checked>
      <figure class="ui-shot"><img src="layout-tabs.png" alt="Tabs"></figure>
      <b>Tabs</b><span>One page per group.</span>
    </label>
    <label class="ui-card">
      <input type="radio" name="layout" value="list">
      <figure class="ui-shot"><img src="layout-list.png" alt="List"></figure>
      <b>One long list</b><span>Search on top.</span>
    </label>
  </div>
</fieldset>

<fieldset class="ui-q">
  <legend>3. Rank what matters most</legend>
  <ol class="ui-rank" data-name="priority">
    <li data-value="speed">Speed</li>
    <li data-value="cost">Cost</li>
    <li data-value="ops">Low maintenance</li>
  </ol>
</fieldset>
```

- **Questions:** one `fieldset.ui-q` each, with a `legend` and an optional
  `p.ui-help`. Number them when there are several.
- **Options:** `label.ui-card` with a radio or checkbox, a `<b>` title, and a
  `<span>` description. `data-recommended` adds a "Recommended" badge;
  `checked` preselects it.
- **Visual options:** wrap the cards in `div.ui-choices` to put them side by
  side, and give each card a preview (`figure.ui-shot`, `img`, or `svg`); it
  spans the card above the title.
- **Screenshots and mockups:** `figure.ui-shot` holding an `img`, inline
  `svg`, `video`, or `iframe` (420px tall; set `style="height:…"` to
  change), with an optional `figcaption`. The kit adds an "Open ↗" link that
  opens it full size in a new tab; `data-open="url"` on the figure picks
  another target (needed for inline SVG).
- **Other:** `data-other` on the `fieldset.ui-q` adds an "Other" option with
  a text box.
- **Ranking:** `ol.ui-rank[data-name]` with `li[data-value]`; the kit adds
  up/down buttons.
- **Free input:** `label.ui-field` holding `<span>Label</span>` and an
  input, textarea, or select. `required` works on every field. A range
  shows its value; `data-unit="%"` adds a unit.
- **Sections:** `section.ui-section` with an `h2`, the shared material, and
  its questions; a rail on the left holds them together.
- **Show:** `.ui-grid` of `.ui-stat` (`<b>42</b><span>label</span>`),
  `.ui-cols` for side by side, `.ui-box`, notes `.ui-note` `.ui-good`
  `.ui-warn` `.ui-bad`, `.ui-tag`, tables (`td.num` for numbers),
  `<details>`, and `<pre><code>`. Wrap the page in `<div class="ui-wide">`
  for wide tables or big mockups.
- **Colors:** `var(--ui-fg)`, `--ui-muted`, `--ui-line`, `--ui-surface`,
  `--ui-accent`, `--ui-good`, `--ui-warn`, `--ui-bad`, and chart series
  `--ui-c1` to `--ui-c6`, in that order. Draw charts as inline SVG.

### Files and links

Files in the page's folder are served next to it, so link them by relative
path: `<img src="shot.png">`, `<iframe src="mockup-a.html">`,
`<a href="mockup-a.html" target="_blank">`. Write the page in its own
folder with its files, and keep them until the user answers. Each HTML file
is served as it is, without the kit, so a mockup can be a full page of its
own. Dotfiles aren't served, and a page read from stdin (`-`) gets no files.

When a page has many or large mockups, keep the questions tight: put each
mockup in its own HTML file and link it from its question (an "Open ↗"
thumbnail or a link), instead of stacking them all on the page. External
links and images work too, but need a network; prefer local files.

Put all the questions you can ask now on one page (for a grilling round,
the whole frontier). Put your recommendation in the page (preselected and
badged), not only in the chat.
