// goerwin-ui kit: adds the widgets' behavior, collects every named field,
// and sends the answers. Pages don't call anything; see SKILL.md for the
// markup.

(() => {
  const ui = window.__UI ?? { view: true, answered: false };
  const KIT = 'data-ui-kit';
  let sent = ui.answered;
  let bar;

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
    const text = make('input', {
      type: 'text',
      class: 'ui-other-text',
      placeholder: 'Type your own answer…',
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

  // Adds an "Open ↗" link to a screenshot or mockup, so the user can see it
  // full size in its own tab. data-open on the figure picks the URL.
  function addOpenLink(shot) {
    const media = shot.querySelector('img[src], iframe[src], video[src]');
    const href = shot.dataset.open ?? media?.src;
    if (!href || href.startsWith('data:')) return;
    shot.append(
      make('a', {
        class: 'ui-shot-open',
        href,
        target: '_blank',
        rel: 'noopener',
        text: 'Open ↗',
        [KIT]: '',
      }),
    );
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

  function collect() {
    const groups = new Map();
    for (const node of namedFields()) {
      groups.set(node.name, [...(groups.get(node.name) ?? []), node]);
    }
    const fields = {};
    for (const [name, nodes] of groups) fields[name] = fieldValue(nodes);
    for (const list of document.querySelectorAll('.ui-rank[data-name]')) {
      fields[list.dataset.name] = [...list.children].map(
        (item) =>
          item.dataset.value ??
          item.querySelector('.ui-rank-label')?.textContent.trim() ??
          '',
      );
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
    const comment = make('textarea', {
      placeholder: 'Anything else? (optional)',
      rows: '1',
      'aria-label': 'Comment',
      [KIT]: '',
    });
    const count = make('span', { class: 'ui-bar-count' });
    const show = make('button', {
      type: 'button',
      class: 'ui-bar-show',
      text: 'Show all',
      // mousedown keeps the focus from leaving the comment first.
      onmousedown: (event) => {
        event.preventDefault();
        comment.focus();
      },
      onclick: () => comment.focus(),
    });
    // Grows with the text up to its CSS max-height, then scrolls.
    const grow = () => {
      comment.style.height = 'auto';
      comment.style.height = `${comment.scrollHeight}px`;
      const words = comment.value.match(/\S+/g)?.length ?? 0;
      count.textContent = words > 1 ? `${words} words` : '';
    };
    const markScrolled = () =>
      comment.classList.toggle('ui-scrolled', comment.scrollTop > 2);
    // Out of focus, a comment longer than two lines folds; focus opens it.
    const fold = () => {
      const lines =
        (comment.scrollHeight - 16) /
        parseFloat(getComputedStyle(comment).lineHeight);
      const folded = document.activeElement !== comment && lines > 2.5;
      composer.classList.toggle('ui-folded', folded);
      if (folded) comment.scrollTop = 0;
      markScrolled();
    };
    comment.addEventListener('input', grow);
    comment.addEventListener('scroll', markScrolled);
    comment.addEventListener('focus', () => {
      composer.classList.remove('ui-folded');
      grow();
    });
    comment.addEventListener('blur', fold);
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
      if (sent || button.disabled || !validate()) return;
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
    grow();
  }

  for (const question of document.querySelectorAll('.ui-q[data-other]')) {
    addOther(question);
  }
  for (const list of document.querySelectorAll('.ui-rank')) addRankMoves(list);
  for (const shot of document.querySelectorAll('.ui-shot')) addOpenLink(shot);
  for (const range of document.querySelectorAll('input[type=range]')) {
    if (!isKit(range)) addRangeValue(range);
  }
  if (!ui.view) {
    buildBar();
    if (sent) showSent();
  }
})();
