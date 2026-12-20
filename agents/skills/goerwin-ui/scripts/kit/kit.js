// goerwin-ui kit: adds the widgets' behavior, collects every named field,
// sends the answers, and follows the session to its next round. Pages don't
// call anything; see SKILL.md for the markup.

(() => {
  const ui = window.__UI ?? { round: 0, mode: 'wait', answered: false };
  const KIT = 'data-ui-kit';
  let sent = ui.answered;
  let bar;
  let pill;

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
    range.after(value);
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
      make('div', { class: 'ui-bar-inner' }, [
        make('div', {
          class: 'ui-bar-message',
          text: '✓ Sent. The agent has your answers; this page updates by itself when it shows the next one.',
        }),
      ]),
    );
  }

  function buildBar() {
    const comment = make('textarea', {
      placeholder: 'Anything else? (optional)',
      rows: '1',
      [KIT]: '',
    });
    const message = make('div', { class: 'ui-bar-error' });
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
            round: ui.round,
            fields: collect(),
            comment: comment.value.trim(),
          }),
        });
        if (response.ok) return showSent();
        const { error } = await response.json().catch(() => ({}));
        message.textContent = error ?? `Error ${response.status}`;
        if (response.status === 409) setTimeout(() => location.reload(), 1500);
      } catch {
        message.textContent = "Couldn't reach the agent's server.";
      }
      button.disabled = false;
      button.textContent = 'Send answers';
    };
    button.addEventListener('click', submit);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit();
    });
    bar = make('div', { class: 'ui-bar', [KIT]: '' }, [
      make('div', { class: 'ui-bar-inner' }, [comment, button]),
      message,
    ]);
    document.body.append(bar);
  }

  // Following the session

  async function poll() {
    try {
      const response = await fetch('api/state', { cache: 'no-store' });
      const state = await response.json();
      if (state.round !== ui.round) return location.reload();
      if (state.answered && !sent && ui.mode === 'ask') showSent();
      pill.classList.remove('ui-offline');
      pill.textContent = ui.round ? `Live · round ${ui.round}` : 'Live';
    } catch {
      pill.classList.add('ui-offline');
      pill.textContent = 'Disconnected';
    }
    setTimeout(poll, 1500);
  }

  for (const question of document.querySelectorAll('.ui-q[data-other]')) {
    addOther(question);
  }
  for (const list of document.querySelectorAll('.ui-rank')) addRankMoves(list);
  for (const range of document.querySelectorAll('input[type=range]')) {
    if (!isKit(range)) addRangeValue(range);
  }
  pill = make('div', { class: 'ui-pill', [KIT]: '', text: 'Live' });
  document.body.append(pill);
  if (ui.mode === 'ask') {
    buildBar();
    if (sent) showSent();
  }
  poll();
})();
