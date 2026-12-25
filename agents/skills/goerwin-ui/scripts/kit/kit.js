// goerwin-ui kit. Pages are plain HTML with no layout of their own; this
// turns their tags into components, collects every named field, sends the
// answers, and reloads the page when its files change. kit.css does the
// layout. See SKILL.md for the markup.

(() => {
  const ui = window.__UI ?? { view: true, answered: false };
  const KIT = 'data-ui-kit';
  let sent = ui.answered;
  let sending = false;
  let bar;
  // Names of the fields the user changed. A reload restores only these, so
  // an edited page can still change its own defaults.
  const touched = new Set();

  function make(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  }

  function icon(path) {
    const span = make('span', { class: 'ui-icon', 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 16 16"><path d="${path}"/></svg>`;
    return span;
  }

  const newTabIcon = () =>
    icon('M9.5 2.5h4v4M13.5 2.5 8 8M6.5 3.5h-4v10h10v-4');
  const expandIcon = () =>
    icon('M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5l-4 4M2.5 13.5l4-4');
  const closeIcon = () => icon('M3.5 3.5l9 9M12.5 3.5l-9 9');

  // Components

  const MEDIA = 'img, svg, video';

  // Plain tags become components. A tag with a class of the page's own is
  // left alone.
  function nameComponents() {
    const name = (selector, className) => {
      for (const node of document.querySelectorAll(selector)) {
        if (!node.hasAttribute('class')) node.className = className;
      }
    };
    name('fieldset', 'ui-q');
    name('.ui-q > legend + p', 'ui-help');
    name('.ui-q label:has(input[type=radio], input[type=checkbox])', 'ui-card');
    name('.ui-q label:has(input, select, textarea)', 'ui-field');
    name('ol[data-name]', 'ui-rank');
    name('section', 'ui-section');
    for (const card of document.querySelectorAll('.ui-card')) {
      nameText(card, card.querySelector('b') ? 'span' : 'b');
    }
    for (const field of document.querySelectorAll('.ui-field')) {
      nameText(field, 'span');
    }
    const loose = [':is(body, main, div, section, fieldset, label)']
      .map((parent) => `${parent} > :is(img, video):not([class])`)
      .join();
    for (const media of document.querySelectorAll(loose)) {
      const figure = make('figure');
      media.before(figure);
      figure.append(media);
    }
    name(`figure:has(${MEDIA})`, 'ui-shot');
  }

  // Loose text in a label gets a tag, so it can be styled.
  function nameText(label, tag) {
    for (const node of [...label.childNodes]) {
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
      const named = make(tag, { text: node.data.trim() });
      node.replaceWith(named);
    }
  }

  // Modal: shows an image, mockup, video or file over the page.

  let modal;

  const canOpen = (src) => /^(https?|blob):/.test(src ?? '');

  function openButton(src) {
    return make(
      'a',
      {
        class: 'ui-icon-button',
        href: src,
        target: '_blank',
        rel: 'noopener',
        title: 'Open in a new tab',
        'aria-label': 'Open in a new tab',
      },
      [newTabIcon()],
    );
  }

  function mediaFor(src) {
    const path = new URL(src, location.href).pathname;
    if (/\.(png|jpe?g|gif|webp|avif|svg|ico)$/i.test(path)) {
      return make('img', { src, alt: '' });
    }
    if (/\.(mp4|webm)$/i.test(path)) {
      return make('video', { src, controls: '', autoplay: '' });
    }
    const frame = make('iframe', { src });
    // Keys pressed inside the frame don't reach the page.
    frame.addEventListener('load', () => {
      frame.contentDocument?.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') modal?.close();
      });
    });
    return frame;
  }

  // Takes a URL, or a node to show when there's none (an inline SVG).
  function openModal({ src, node, title }) {
    modal?.close();
    const media = node ?? mediaFor(src);
    const dialog = make(
      'dialog',
      { class: 'ui-modal', 'aria-label': title || 'Preview', [KIT]: '' },
      [
        make('div', { class: 'ui-modal-bar' }, [
          make('span', { class: 'ui-modal-title', text: title }),
          ...(canOpen(src) ? [openButton(src)] : []),
          make(
            'button',
            {
              type: 'button',
              class: 'ui-icon-button',
              title: 'Close',
              'aria-label': 'Close',
              onclick: () => dialog.close(),
            },
            [closeIcon()],
          ),
        ]),
        make('div', { class: 'ui-modal-media' }, [media]),
      ],
    );
    // A click around the media closes it too.
    dialog.addEventListener('click', ({ target }) => {
      if (target === dialog || target.matches('.ui-modal-media')) {
        dialog.close();
      }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (modal === dialog) modal = undefined;
    });
    // Kept for hot reload, which opens it again.
    if (src) dialog.shown = { src, title };
    document.body.append(dialog);
    dialog.showModal();
    modal = dialog;
  }

  // Clicking a preview opens it in the modal. Its corner opens a new tab.
  function addZoom(shot) {
    const media = shot.querySelector(MEDIA);
    // An image that links somewhere follows its link.
    if (!media || media.closest('a')) return;
    const src = media.currentSrc || media.src || undefined;
    const title =
      shot.querySelector('figcaption')?.textContent.trim() ||
      shot.closest('.ui-card')?.querySelector('b')?.textContent.trim() ||
      media.alt ||
      media.title ||
      '';
    const open = () =>
      openModal(src ? { src, title } : { node: media.cloneNode(true), title });
    const corner = make('span', { class: 'ui-shot-corner', [KIT]: '' });
    const label = `Open larger${title ? `: ${title}` : ''}`;
    if (media.localName === 'video') {
      // The whole video can't be the button: its controls need the clicks.
      const attributes = { type: 'button', class: 'ui-icon-button' };
      corner.append(
        make(
          'button',
          { ...attributes, title: label, 'aria-label': label, onclick: open },
          [expandIcon()],
        ),
      );
    } else {
      shot.append(
        make('button', {
          type: 'button',
          class: 'ui-shot-zoom',
          'aria-label': label,
          onclick: open,
          [KIT]: '',
        }),
      );
    }
    if (canOpen(src)) corner.append(openButton(src));
    if (corner.childElementCount) shot.append(corner);
  }

  // Links to the page's own files open in the modal, others in a new tab.
  function followLink(event) {
    const link = event.target.closest?.('a[href]');
    if (!link || isKit(link) || link.hasAttribute('download')) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const url = new URL(link.href, location.href);
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.origin !== location.origin) {
      link.target = '_blank';
      link.rel = 'noopener';
    } else if (url.pathname !== location.pathname) {
      event.preventDefault();
      const title =
        link.textContent.trim() || link.querySelector('img')?.alt || '';
      openModal({ src: url.href, title });
    }
  }

  // Widgets

  function addOther(question) {
    const first = question.querySelector(
      'input[type=radio][name], input[type=checkbox][name]',
    );
    if (!first) return;
    const choice = make('input', {
      type: first.type,
      name: first.name,
      value: '',
      'data-other': '',
    });
    const text = make('textarea', {
      rows: '1',
      class: 'ui-other-text',
      placeholder: 'Your own answer, or a change to one of these…',
      [KIT]: '',
      oninput: () => {
        if (text.value.trim()) choice.checked = true;
      },
    });
    question.append(
      make('label', { class: 'ui-card ui-other' }, [
        choice,
        make('b', { text: 'Other' }),
        text,
      ]),
    );
  }

  function addRankMoves(list) {
    for (const item of list.children) {
      const label = make('span', { class: 'ui-rank-label' }, [
        ...item.childNodes,
      ]);
      const move = (up) => () => {
        const sibling = up
          ? item.previousElementSibling
          : item.nextElementSibling;
        if (!sibling) return;
        sibling[up ? 'before' : 'after'](item);
        touched.add(list.dataset.name);
        for (const other of list.children) other.classList.remove('ui-moved');
        item.classList.add('ui-moved');
      };
      item.append(
        label,
        make('span', { class: 'ui-rank-moves', [KIT]: '' }, [
          make('button', {
            type: 'button',
            text: '↑',
            'aria-label': 'Move up',
            onclick: move(true),
          }),
          make('button', {
            type: 'button',
            text: '↓',
            'aria-label': 'Move down',
            onclick: move(false),
          }),
        ]),
      );
    }
  }

  function addRangeValue(range) {
    const value = make('span', { class: 'ui-range-value', [KIT]: '' });
    const update = () => {
      value.textContent = range.value + (range.dataset.unit ?? '');
    };
    range.addEventListener('input', update);
    // A flex row keeps the value beside the slider at any width. Not marked
    // as kit: the range inside must still count as an answer.
    const row = make('span', { class: 'ui-range' });
    range.before(row);
    row.append(range, value);
    update();
  }

  // Answers

  const isKit = (node) => node.closest(`[${KIT}]`) !== null;

  function namedFields() {
    return [
      ...document.querySelectorAll('input[name], select[name], textarea[name]'),
    ].filter((node) => !isKit(node));
  }

  function otherText(choice) {
    return (
      choice.closest('.ui-card')?.querySelector('.ui-other-text')?.value ?? ''
    ).trim();
  }

  const choiceValue = (choice) =>
    choice.hasAttribute('data-other') ? otherText(choice) : choice.value;

  function fieldValue(nodes) {
    const [first] = nodes;
    if (first.type === 'radio') {
      const checked = nodes.find((node) => node.checked);
      return checked ? choiceValue(checked) : null;
    }
    if (first.type === 'checkbox') {
      if (nodes.length === 1) return first.checked;
      return nodes.filter((node) => node.checked).map(choiceValue);
    }
    const values = nodes.map((node) => {
      if (node.tagName === 'SELECT' && node.multiple) {
        return [...node.selectedOptions].map((option) => option.value);
      }
      if (node.type === 'number' || node.type === 'range') {
        return node.value === '' ? null : Number(node.value);
      }
      return node.value;
    });
    return values.length === 1 ? values[0] : values;
  }

  function fieldGroups() {
    const groups = new Map();
    for (const node of namedFields()) {
      groups.set(node.name, [...(groups.get(node.name) ?? []), node]);
    }
    return groups;
  }

  const rankLists = () => document.querySelectorAll('.ui-rank[data-name]');

  const rankValue = (item) =>
    item.dataset.value ??
    item.querySelector('.ui-rank-label')?.textContent.trim() ??
    '';

  function collect() {
    const fields = {};
    for (const [name, nodes] of fieldGroups()) fields[name] = fieldValue(nodes);
    for (const list of rankLists()) {
      fields[list.dataset.name] = [...list.children].map(rankValue);
    }
    return fields;
  }

  function validate() {
    for (const node of document.querySelectorAll('.ui-invalid')) {
      node.classList.remove('ui-invalid');
    }
    const invalid = namedFields().filter(
      (node) =>
        !node.checkValidity() ||
        (node.hasAttribute('data-other') && node.checked && !otherText(node)),
    );
    for (const node of invalid) {
      (node.closest('.ui-q') ?? node).classList.add('ui-invalid');
    }
    const [first] = invalid;
    if (!first) return true;
    (first.closest('.ui-q') ?? first).scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
    if (!first.hasAttribute('data-other')) first.reportValidity();
    else first.closest('.ui-card')?.querySelector('.ui-other-text')?.focus();
    return false;
  }

  // Reloads keep what the user did: the fields they changed, the comment,
  // the scroll position, the focus, and an open modal. The key has the page's token, so a
  // page opened again starts clean.

  const storeKey = `goerwin-ui:${location.pathname}`;
  const isChoice = (node) => node.type === 'radio' || node.type === 'checkbox';
  const typedFields = () =>
    [...document.querySelectorAll('input, textarea, select')].filter(
      (node) => !isChoice(node),
    );
  // The Other box has no name of its own: use its option's.
  const fieldName = (node) =>
    node.classList.contains('ui-other-text')
      ? node.closest('.ui-card').querySelector('[data-other]').name
      : node.name;
  const fieldKey = (node) => `${node.id || node.className}|${fieldName(node)}`;

  function save() {
    if (sent) return sessionStorage.removeItem(storeKey);
    const choices = {};
    const typed = [];
    const ranks = {};
    for (const [name, nodes] of fieldGroups()) {
      if (!touched.has(name) || !isChoice(nodes[0])) continue;
      choices[name] = nodes.map((node) => [node.value, node.checked]);
    }
    for (const node of typedFields()) {
      if (node.type === 'file' || !touched.has(fieldName(node))) continue;
      const value = node.multiple
        ? [...node.selectedOptions].map((option) => option.value)
        : node.value;
      typed.push([fieldKey(node), value]);
    }
    for (const list of rankLists()) {
      const { name } = list.dataset;
      if (touched.has(name)) ranks[name] = [...list.children].map(rankValue);
    }
    const active = document.activeElement;
    const focus = typedFields().includes(active) && {
      key: fieldKey(active),
      start: active.selectionStart,
      end: active.selectionEnd,
    };
    const state = { touched: [...touched], choices, typed, ranks, focus };
    state.modal = modal?.shown;
    sessionStorage.setItem(
      storeKey,
      JSON.stringify({ ...state, scroll: window.scrollY }),
    );
  }

  // Options and fields that the edited page no longer has are skipped.
  function restore() {
    const state = JSON.parse(sessionStorage.getItem(storeKey) ?? 'null');
    if (!state || sent) return;
    for (const name of state.touched) touched.add(name);
    for (const [name, nodes] of fieldGroups()) {
      const saved = new Map(state.choices[name]);
      for (const node of nodes) {
        if (!isChoice(node) || !saved.has(node.value)) continue;
        // Unchecking a radio would clear the default when the option the
        // user picked is gone, so only check them.
        if (node.type === 'checkbox') node.checked = saved.get(node.value);
        else if (saved.get(node.value)) node.checked = true;
      }
    }
    const typed = [...state.typed];
    for (const node of typedFields()) {
      const at = typed.findIndex(([key]) => key === fieldKey(node));
      if (at === -1) continue;
      const [[, value]] = typed.splice(at, 1);
      if (node.tagName === 'SELECT') {
        const wanted = [...node.options].filter((option) =>
          [value].flat().includes(option.value),
        );
        if (!wanted.length && !node.multiple) continue;
        for (const option of node.options) {
          option.selected = wanted.includes(option);
        }
      } else {
        node.value = value;
      }
      // Lets the range value, the word count, and the page's own scripts
      // catch up. The Other box would check its option, so it's left out.
      if (!node.classList.contains('ui-other-text')) {
        node.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    for (const list of rankLists()) {
      const order = state.ranks[list.dataset.name] ?? [];
      const place = (item) => {
        const at = order.indexOf(rankValue(item));
        return at === -1 ? order.length : at;
      };
      if (!order.length) continue;
      list.append(...[...list.children].sort((a, b) => place(a) - place(b)));
    }
    const focused =
      state.focus &&
      typedFields().find((node) => fieldKey(node) === state.focus.key);
    if (focused) {
      focused.focus({ preventScroll: true });
      if (state.focus.start !== null && focused.setSelectionRange) {
        focused.setSelectionRange(state.focus.start, state.focus.end);
      }
    }
    if (state.modal) openModal(state.modal);
    const scroll = () => window.scrollTo(0, state.scroll);
    scroll();
    // Again once images have their height.
    if (document.readyState !== 'complete') {
      window.addEventListener('load', scroll, { once: true });
    }
  }

  function hotReload() {
    const events = new EventSource('_events');
    events.onmessage = ({ data }) => {
      if (sent) events.close();
      else if (data !== ui.version && !sending) location.reload();
    };
  }

  // Answer bar

  function showSent() {
    sent = true;
    document.body.classList.add('ui-sent');
    bar?.replaceChildren(
      make('div', { class: 'ui-bar-inner ui-bar-done' }, [
        make('span', { class: 'ui-bar-check', text: '✓' }),
        make('span', {
          text: 'Sent. Go back to the agent; you can close this tab.',
        }),
      ]),
    );
  }

  function buildBar() {
    // Sizing, folding and fades are all CSS (see .ui-composer in kit.css).
    const comment = make('textarea', {
      id: 'ui-comment',
      name: 'ui-comment',
      placeholder: 'Anything else? (optional)',
      rows: '1',
      'aria-label': 'Comment',
      [KIT]: '',
    });
    const count = make('span', { class: 'ui-bar-count' });
    // A label focuses its textarea on click, which unfolds it.
    const show = make('label', {
      for: 'ui-comment',
      class: 'ui-bar-show',
      text: 'Show all',
    });
    comment.addEventListener('input', () => {
      const words = comment.value.match(/\S+/g)?.length ?? 0;
      count.textContent = words > 1 ? `${words} words` : '';
    });
    const message = make('span', { class: 'ui-bar-error', role: 'alert' });
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const hint = make('span', {
      class: 'ui-bar-hint',
      text: `${mac ? '⌘' : 'Ctrl'} + Enter to send`,
    });
    const button = make('button', {
      type: 'button',
      class: 'ui-primary',
      text: 'Send answers',
    });
    const submit = async () => {
      if (sent || modal || button.disabled || !validate()) return;
      sending = true;
      button.disabled = true;
      button.textContent = 'Sending…';
      message.textContent = '';
      try {
        const response = await fetch('api/answer', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            fields: collect(),
            comment: comment.value.trim(),
          }),
        });
        if (response.ok) return showSent();
        const { error } = await response.json().catch(() => ({}));
        message.textContent = error ?? `Error ${response.status}`;
        if (response.status === 409) return showSent();
      } catch {
        message.textContent = "Couldn't reach the agent's server.";
      }
      sending = false;
      button.disabled = false;
      button.textContent = 'Send answers';
    };
    button.addEventListener('click', submit);
    const composer = make('div', { class: 'ui-composer' }, [
      comment,
      make('div', { class: 'ui-composer-row' }, [
        count,
        show,
        message,
        hint,
        button,
      ]),
    ]);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
    });
    bar = make('div', { class: 'ui-bar', [KIT]: '' }, [
      make('div', { class: 'ui-bar-inner' }, [composer]),
    ]);
    document.body.append(bar);
  }

  nameComponents();
  for (const question of document.querySelectorAll('.ui-q[data-other]')) {
    addOther(question);
  }
  for (const list of document.querySelectorAll('.ui-rank')) addRankMoves(list);
  for (const shot of document.querySelectorAll('.ui-shot')) addZoom(shot);
  for (const range of document.querySelectorAll('input[type=range]')) {
    if (!isKit(range)) addRangeValue(range);
  }
  document.addEventListener('click', followLink);
  if (!ui.view) {
    buildBar();
    if (sent) showSent();
  }
  for (const type of ['input', 'change']) {
    document.addEventListener(type, ({ target }) => {
      const name = fieldName(target);
      if (name) touched.add(name);
    });
  }
  restore();
  window.addEventListener('pagehide', save);
  if (!sent) hotReload();
})();
