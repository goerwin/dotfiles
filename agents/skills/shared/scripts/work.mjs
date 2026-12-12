// Shared by the goerwin skills. Run it in any checkout of the repository:
//
//   node work.mjs path [branch | PR]         the branch's storage folder
//   node work.mjs fingerprint [branch | PR]  the task's fingerprint, or null
//   node work.mjs draft TYPE task|code [--skill NAME] [--scope PATHS] [branch | PR]
//                                            an entry to fill in, then append
//   node work.mjs append task|code FILE [--after HEADING | none] [branch | PR]
//   node work.mjs facts [branch | PR]        what goerwin-work's states check

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const types = ['Pass', 'Reconcile', 'Implement', 'Address', 'Publish'];
const entryHeading = new RegExp(`^# (${types.join('|')})\\b`);
const severities = new Set(['high', 'medium', 'low']);
const statuses = new Set([
  'open',
  'accepted',
  'rejected',
  'waiting',
  'fixed',
  'obsolete',
]);
const unsettled = new Set(['open', 'accepted', 'waiting']);
const sha = /^[0-9a-f]{40}$/;
const keys = {
  Pass: [
    'skill',
    'head',
    'task',
    'merge_base',
    'worktree',
    'uncommitted',
    'scope',
    'model',
    'effort',
    'rubric',
  ],
  Reconcile: ['covers', 'head', 'task', 'decided_by', 'discarded'],
  Implement: ['head', 'task'],
  Publish: ['head', 'task', 'pr'],
  'code Address': ['head', 'task', 'applied', 'threads', 'pushed'],
  'task Address': ['task', 'applied'],
};
const optionalKeys = new Set(['discarded']);
const codeOnly = new Set(['Implement', 'Publish']);
const lockWait = 30_000;
const staleLock = 600;
const testFile =
  /(^|\/)(__tests__|tests?|specs?|\w+Tests)\/|[._-](test|spec)\.\w+$|Tests?\.\w+$/;
const prFields =
  'url,number,state,isDraft,author,headRefName,headRefOid,baseRefName,isCrossRepository,headRepositoryOwner,body';
const threadsQuery = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    reviewThreads(first: 100) { nodes { isResolved
      comments(first: 50) { nodes { author { login } } } } } } } }`;

function run(command, args, { cwd, input, optional = false } = {}) {
  try {
    return execFileSync(command, args, {
      cwd,
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    if (optional) return null;
    const reason = error.stderr?.toString().trim() || error.message;
    throw new Error(`${command} ${args.join(' ')}: ${reason}`);
  }
}

function lines(text) {
  return text ? text.split('\n').filter(Boolean) : [];
}

function short(hash) {
  return hash ? hash.slice(0, 12) : null;
}

function sameSha(a, b) {
  return Boolean(a && b) && (a.startsWith(b) || b.startsWith(a));
}

function ids(list) {
  const items = Array.isArray(list) ? list : list ? [list] : [];
  return items.map((item) => String(item).split(':')[0].trim());
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Returns the fence that's open after `line`, given the one open before it.
function nextFence(line, fence) {
  const marker = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
  if (!marker) return fence;
  if (!fence) return marker[1];
  const closes =
    marker[1][0] === fence[0] &&
    marker[1].length >= fence.length &&
    !marker[2].trim();
  return closes ? null : fence;
}

function parseValue(value) {
  if (value === 'null' || value === '~') return null;
  if (value === 'true' || value === 'false') return value === 'true';
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map(parseValue).filter(Boolean);
  }
  return value.replace(/^["']|["']$/g, '');
}

function parseYaml(yamlLines) {
  const data = {};
  let list = null;
  for (const line of yamlLines) {
    const item = line.match(/^\s+- (.*)$/);
    if (item && list) {
      list.push(item[1].trim());
      continue;
    }
    const pair = line.match(/^(\w+):\s*(.*)$/);
    if (!pair) continue;
    const [, key, value] = pair;
    list = value.trim() ? null : [];
    data[key] = list ?? parseValue(value.trim());
  }
  return data;
}

// Reads a finding's line under its heading: `where` · Area · severity, plus
// the status in reconcile entries.
function parseMeta(finding, line) {
  const parts = line.split(' · ').map((part) => part.trim());
  const status = statuses.has(parts.at(-1)) ? parts.at(-1) : null;
  const rest = status ? parts.slice(0, -1) : parts;
  finding.meta = line;
  finding.located = /^`[^`]+`$/.test(parts[0]);
  finding.severity = severities.has(rest.at(-1)) ? rest.at(-1) : null;
  finding.area = rest.length > 2 ? rest.slice(1, -1).join(' · ') : null;
  finding.status = status;
}

function parseEntry({ heading, type, body }) {
  const [title, time = null, model = null] = heading.split(' · ');
  const entry = {
    heading,
    type,
    id: title.split(' ')[1] ?? null,
    time,
    model,
    hasYaml: false,
    data: {},
    findings: [],
    sections: [],
    areas: [],
    text: body.join('\n'),
  };
  let fence = null;
  let yaml = null;
  let finding = null;
  let inAreas = false;
  for (const line of body) {
    const inside = fence !== null;
    fence = nextFence(line, fence);
    if (inside) {
      if (fence === null && yaml) {
        entry.data = parseYaml(yaml);
        yaml = null;
      } else if (yaml) {
        yaml.push(line);
      }
      continue;
    }
    if (fence !== null) {
      if (!entry.hasYaml && /^\s*`{3,}yaml\s*$/.test(line)) {
        entry.hasYaml = true;
        yaml = [];
      }
      continue;
    }
    const section = line.match(/^(#{2,3}) (.*)$/);
    if (section) {
      entry.sections.push(section[2].trim());
      inAreas = section[2].trim() === 'Areas reviewed';
      const found = section[2].match(/^([FL]\d+):\s*(.*)$/);
      finding = found && {
        level: section[1].length,
        id: found[1],
        title: found[2],
        meta: null,
        severity: null,
        status: null,
        area: null,
      };
      if (finding) entry.findings.push(finding);
      continue;
    }
    if (inAreas) {
      const area = line.match(/^- ([^:]+):\s*(.*)$/);
      if (area) {
        const listed =
          area[2].trim() === 'clean' ? [] : ids(area[2].split(','));
        entry.areas.push({ name: area[1].trim(), ids: listed });
      }
    }
    if (finding && line.trim()) {
      parseMeta(finding, line);
      finding = null;
    }
  }
  return entry;
}

function parseLedger(text) {
  const entries = [];
  let fence = null;
  for (const line of text.split('\n')) {
    const inside = fence !== null;
    fence = nextFence(line, fence);
    const heading = !inside && line.match(entryHeading);
    if (heading) {
      entries.push({
        heading: line.slice(2).trim(),
        type: heading[1],
        body: [],
      });
    } else {
      entries.at(-1)?.body.push(line);
    }
  }
  return entries.map(parseEntry);
}

function readLedger(file) {
  return existsSync(file) ? parseLedger(readFileSync(file, 'utf8')) : [];
}

function resolveTarget(input) {
  const repoJson = run(
    'gh',
    ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'],
    { optional: true },
  );
  const repo = repoJson ? JSON.parse(repoJson) : null;
  const viewPr = (ref, optional) => {
    const json = run('gh', ['pr', 'view', ref, '--json', prFields], {
      optional,
    });
    return json ? JSON.parse(json) : null;
  };
  const isPr = Boolean(input && /^(\d+|https?:\/\/\S+)$/.test(input));
  let pr = isPr ? viewPr(input) : null;
  const branch =
    pr?.headRefName ?? input ?? run('git', ['branch', '--show-current']);
  if (!branch) throw new Error('No branch: pass a branch name or PR URL');
  if (!isPr && repo) pr = viewPr(branch, true);
  if (pr && !pr.url.startsWith(`https://github.com/${repo?.nameWithOwner}/`)) {
    throw new Error(`${pr.url} isn't a PR of this checkout's repository`);
  }
  const commonDir = run('git', [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  const project = basename(dirname(commonDir));
  const folder = pr?.isCrossRepository
    ? join('forks', pr.headRepositoryOwner.login, branch)
    : branch;
  const openPr = pr?.state === 'OPEN' ? pr : null;
  const defaultBranch =
    repo?.defaultBranchRef.name ??
    run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
      optional: true,
    })?.replace(/^origin\//, '') ??
    null;
  return {
    repository: repo?.nameWithOwner ?? null,
    project,
    branch,
    pr,
    openPr,
    base: openPr?.baseRefName ?? defaultBranch,
    storage: join(homedir(), '.goerwin-work', project, folder),
  };
}

function fingerprint(target) {
  const taskFile = join(target.storage, 'task.md');
  if (target.openPr) {
    return run('git', ['hash-object', '--stdin'], {
      input: `${target.openPr.body}\n`,
    });
  }
  return existsSync(taskFile) ? run('git', ['hash-object', taskFile]) : null;
}

function tilde(path) {
  return path.replace(homedir(), '~');
}

// Checks an entry against the ledger it joins; returns what to fix.
function problems(kind, entry, ledger, after) {
  const found = [];
  const add = (problem) => found.push(problem);
  if (codeOnly.has(entry.type) && kind !== 'code') {
    add(`a ${entry.type} entry belongs in the code ledger`);
  }
  const expected = keys[entry.type] ?? keys[`${kind} ${entry.type}`];
  if (!entry.hasYaml) add('add the ```yaml block right after the heading');
  const actual = Object.keys(entry.data);
  const missing = expected.filter(
    (key) => !actual.includes(key) && !optionalKeys.has(key),
  );
  const unknown = actual.filter((key) => !expected.includes(key));
  if (missing.length) add(`add the yaml keys: ${missing.join(', ')}`);
  if (unknown.length)
    add(`remove the unknown yaml keys: ${unknown.join(', ')}`);
  if (
    entry.type === 'Pass' &&
    !missing.length &&
    !unknown.length &&
    actual.join() !== expected.join()
  ) {
    add(`order the yaml keys as: ${expected.join(', ')}`);
  }
  for (const key of ['head', 'task', 'merge_base']) {
    const value = entry.data[key];
    if (value !== undefined && value !== null && !sha.test(value)) {
      add(`${key} must be a full 40-character hash or null, not "${value}"`);
    }
  }

  const reconciles = ledger.filter((item) => item.type === 'Reconcile');
  const newest = reconciles.at(-1);
  if (entry.type === 'Pass') passProblems(entry, add);
  if (entry.type === 'Reconcile') {
    const passIds = new Set(
      ledger.filter((item) => item.type === 'Pass').map((item) => item.id),
    );
    const covers = ids(entry.data.covers);
    if (!covers.length) add('covers must list the passes this entry decides');
    for (const id of covers.filter((id) => !passIds.has(id))) {
      add(`covers lists ${id}, which isn't a pass in this ledger`);
    }
    if (!['user', 'feedback-bar'].includes(entry.data.decided_by)) {
      add('decided_by must be user or feedback-bar');
    }
    findingProblems(entry, 'L', 2, add);
    for (const finding of entry.findings) {
      if (!finding.status) {
        add(`${finding.id} needs a status (${[...statuses].join(', ')})`);
      }
    }
    const kept = new Set(entry.findings.map((finding) => finding.id));
    for (const finding of newest?.findings ?? []) {
      if (!kept.has(finding.id)) {
        add(`keep ${finding.id}: a reconcile entry lists every finding so far`);
      }
    }
    const read = newest?.heading ?? 'none';
    if (after === undefined) {
      add('pass --after with the newest # Reconcile heading you read, or none');
    } else if (after.replace(/^# /, '') !== read) {
      add(
        `another reconcile was added since you read the ledger (${read}): read it and redo the merge`,
      );
    }
  }
  if (entry.type === 'Address') {
    const known = new Set(newest?.findings.map((finding) => finding.id));
    for (const id of ids(entry.data.applied).filter((id) => !known.has(id))) {
      add(`applied lists ${id}, which the newest reconcile entry doesn't have`);
    }
  }
  return found;
}

function passProblems(entry, add) {
  if (entry.data.model && entry.data.model !== entry.model) {
    add('the heading model and the yaml model must match');
  }
  if (!entry.sections.includes('Areas reviewed')) {
    add('add the "## Areas reviewed" list');
  }
  findingProblems(entry, 'F', 3, add);
  const listed = new Map(
    entry.areas.flatMap((area) => area.ids.map((id) => [id, area.name])),
  );
  for (const finding of entry.findings) {
    if (!listed.has(finding.id)) {
      add(`list ${finding.id} under its area in "## Areas reviewed"`);
    } else if (finding.area && listed.get(finding.id) !== finding.area) {
      add(
        `${finding.id} is a ${finding.area} finding but listed under ${listed.get(finding.id)}`,
      );
    }
  }
  const findingIds = new Set(entry.findings.map((finding) => finding.id));
  for (const id of listed.keys()) {
    if (!findingIds.has(id))
      add(`"## Areas reviewed" lists ${id}, which has no section`);
  }
  if (
    !entry.findings.length &&
    !entry.text.includes('No actionable findings.')
  ) {
    add('with no findings, write "No actionable findings."');
  }
  if (entry.data.skill === 'goerwin-code-mutation-test') {
    for (const table of ['Mutants', 'Tests']) {
      if (!entry.sections.includes(table)) add(`add the "## ${table}" table`);
    }
  }
}

function findingProblems(entry, prefix, level, add) {
  const seen = new Set();
  const heading = `${'#'.repeat(level)} ${prefix}1: Short title`;
  for (const finding of entry.findings) {
    if (finding.id[0] !== prefix || finding.level !== level) {
      add(`${finding.id}: findings here use "${heading}" headings`);
      continue;
    }
    if (seen.has(finding.id)) add(`${finding.id} is used twice`);
    seen.add(finding.id);
    if (!finding.located || !finding.severity || !finding.area) {
      add(
        `${finding.id} needs the line "\`where\` · Area · severity" under its heading`,
      );
    }
  }
}

function withLock(dir, name, action) {
  const lock = join(dir, `${name}.lock`);
  mkdirSync(dir, { recursive: true });
  const deadline = Date.now() + lockWait;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const sinceFile = join(lock, 'since');
      const since = existsSync(sinceFile)
        ? Number(readFileSync(sinceFile, 'utf8'))
        : Date.now() / 1000;
      if (Date.now() / 1000 - since > staleLock) {
        throw new Error(
          `${tilde(lock)} has been held for over 10 minutes. Ask the user; never remove someone else's lock.`,
        );
      }
      if (Date.now() > deadline) {
        throw new Error(
          `${tilde(lock)} is held by another agent; try again shortly.`,
        );
      }
      sleep(200);
    }
  }
  writeFileSync(join(lock, 'since'), String(Math.floor(Date.now() / 1000)));
  try {
    return action();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function append(kind, file, after, target) {
  if (kind !== 'task' && kind !== 'code') {
    throw new Error('append needs task or code, then the entry file');
  }
  const text = readFileSync(file, 'utf8').trim().split('\n');
  const unfilled = text
    .map((line, index) => `- line ${index + 1}: ${line.trim()}`)
    .filter((_, index) => text[index].includes('<fill:'));
  if (unfilled.length) {
    throw new Error(
      `Not appended. Replace every <fill: ...> placeholder:\n${unfilled.join('\n')}`,
    );
  }
  const [first = '', ...body] = text;
  const heading = first.match(
    new RegExp(`^# (${types.join('|')}) · ([^\\s·]+)$`),
  );
  if (!heading) {
    throw new Error(
      `Not appended. Start the entry with "# <${types.join(' | ')}> · <your exact model ID>"; the script adds the ID and time.`,
    );
  }
  const [, type, model] = heading;
  const time = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const id = type === 'Pass' ? ` ${randomBytes(4).toString('hex')}` : '';
  const final = `${type}${id} · ${time} · ${model}`;
  const entry = parseEntry({ heading: final, type, body });
  const name = `${kind}-ledger`;
  const ledgerFile = join(target.storage, `${name}.md`);
  return withLock(target.storage, name, () => {
    const found = problems(kind, entry, readLedger(ledgerFile), after);
    if (found.length) {
      throw new Error(
        `Not appended. Fix the entry and run again:\n${found.map((problem) => `- ${problem}`).join('\n')}`,
      );
    }
    if (!existsSync(ledgerFile)) {
      const frontmatter = {
        project: target.project,
        repository: target.repository,
        branch: target.branch,
        base: target.base,
        pr: target.openPr?.url ?? null,
      };
      writeFileSync(ledgerFile, `---\n${toYaml(frontmatter)}\n---\n`);
    }
    appendFileSync(ledgerFile, `\n# ${final}\n${body.join('\n')}\n`);
    return `Appended "# ${final}" to ${tilde(ledgerFile)}`;
  });
}

function describe(finding) {
  return finding ? `${finding.id} ${finding.severity ?? 'unknown'}` : null;
}

function pendingPasses(entries) {
  const covered = new Set(
    entries
      .filter((entry) => entry.type === 'Reconcile')
      .flatMap((entry) => ids(entry.data.covers)),
  );
  return entries.filter(
    (entry) => entry.type === 'Pass' && !covered.has(entry.id),
  );
}

// Returns each `## L1: Title` section of an entry, as written.
function findingSections(text) {
  const sections = [];
  let fence = null;
  let current = null;
  for (const line of text.split('\n')) {
    const inside = fence !== null;
    fence = nextFence(line, fence);
    if (!inside && /^#{1,2} /.test(line)) {
      current = /^## L\d+:/.test(line) ? [] : null;
      if (current) sections.push(current);
    }
    current?.push(line);
  }
  return sections.map((section) => section.join('\n').trim());
}

function fill(what) {
  return `<fill: ${what}>`;
}

// Prints an entry with every key the script can work out filled in, and on
// stderr what's left. `append` refuses it while a placeholder is left.
function draft(input, kind, target, { skill, scope }) {
  const type = types.find(
    (name) => name.toLowerCase() === input?.toLowerCase(),
  );
  if (!type || (kind !== 'task' && kind !== 'code')) {
    throw new Error(`draft needs ${types.join('|')}, then task or code`);
  }
  if (codeOnly.has(type) && kind !== 'code') {
    throw new Error(`a ${type} entry belongs in the code ledger`);
  }
  const checkout = findCheckout(target.branch);
  if (!checkout && kind === 'code') {
    throw new Error(`No checkout of ${target.branch}: work in one first`);
  }
  const git = (...args) =>
    checkout && run('git', ['-C', checkout, ...args], { optional: true });
  const entries = readLedger(join(target.storage, `${kind}-ledger.md`));
  const newest = entries.findLast((entry) => entry.type === 'Reconcile');
  const known = {
    head: checkout && git('rev-parse', 'HEAD'),
    task: fingerprint(target),
  };
  const notes = [];
  let body = [fill('one or two lines on what the step did')];
  let after = '';

  if (type === 'Pass') {
    if (kind === 'code' && target.base) {
      git('fetch', '--quiet', 'origin', target.base);
    }
    Object.assign(known, {
      skill,
      scope: scope ?? (kind === 'task' ? 'task.md' : undefined),
      merge_base:
        kind === 'code' && target.base
          ? git('merge-base', `origin/${target.base}`, 'HEAD')
          : null,
      worktree: checkout,
      uncommitted: kind === 'code' && Boolean(git('status', '--porcelain')),
    });
    body = [fill('a short assessment, then the findings format')];
    notes.push(
      'Draft a pass before reviewing, so head and task are what you review.',
    );
  }
  if (type === 'Reconcile') {
    const pending = pendingPasses(entries);
    if (!pending.length)
      throw new Error(`No pending passes in ${kind}-ledger.md`);
    known.covers = pending.map((entry) => entry.id);
    const numbers = entries
      .filter((entry) => entry.type === 'Reconcile')
      .flatMap((entry) =>
        entry.findings.map((finding) => Number(finding.id.slice(1))),
      );
    body = newest ? findingSections(newest.text) : [];
    after = ` --after ${newest ? `"# ${newest.heading}"` : 'none'}`;
    notes.push(
      `Covers ${pending.map((entry) => `${entry.id} (${entry.model})`).join(', ')}.`,
      body.length
        ? `Carries every finding of "# ${newest.heading}" as it was: update each one's status, Decision, and GitHub lines.`
        : 'No earlier reconcile entry, so no findings were carried.',
      `New findings start at L${Math.max(0, ...numbers) + 1}; add discarded when a pass is.`,
    );
  }
  if (type === 'Address') {
    const accepted = (newest?.findings ?? []).filter(
      (finding) => finding.status === 'accepted',
    );
    notes.push(
      accepted.length
        ? `Accepted in the newest reconcile: ${accepted.map((finding) => `${describe(finding)}: ${finding.title}`).join('; ')}.`
        : 'The newest reconcile has no accepted findings.',
    );
    if (kind === 'code') {
      known.pushed = git('rev-list', '--count', '@{u}..HEAD') === '0';
    }
  }
  if (type === 'Publish') known.pr = target.openPr?.url;

  const hints = {
    skill: "this skill's name",
    scope: 'the reviewed paths relative to worktree, or . for all',
    model: 'your exact model ID',
    effort: 'your reasoning effort, or default',
    rubric: 'the rubric used, or null',
    decided_by: 'user or feedback-bar',
    applied: 'the IDs of the findings you applied, as a list',
    threads: 'the URLs of the replies you posted, as a list',
    pr: 'the PR URL',
  };
  const expected = keys[type] ?? keys[`${kind} ${type}`];
  const data = Object.fromEntries(
    expected
      .filter((key) => !optionalKeys.has(key))
      .map((key) => [
        key,
        known[key] === undefined ? fill(hints[key]) : known[key],
      ]),
  );
  notes.push(
    `Replace every <fill: ...>, then append it with: node scripts/work.mjs append ${kind} "$entry"${after}`,
  );
  console.error(notes.join('\n'));
  return [
    `# ${type} · ${fill(hints.model)}`,
    '',
    '```yaml',
    toYaml(data),
    '```',
    ...body.flatMap((section) => ['', section]),
  ].join('\n');
}

function ledgerFacts(entries) {
  const reconciles = entries.filter((entry) => entry.type === 'Reconcile');
  const reconcileAt = entries.findLastIndex(
    (entry) => entry.type === 'Reconcile',
  );
  const addressedAfter = entries
    .slice(reconcileAt + 1)
    .some((entry) => entry.type === 'Address');
  const last = entries.at(-1);
  const facts = {
    entries: entries.length,
    last: last?.heading ?? null,
    pending_passes: pendingPasses(entries).map(
      (entry) => `${entry.id} ${entry.model}`,
    ),
    reconciles: reconciles.length,
    accepted_unaddressed:
      reconcileAt === -1 || addressedAfter
        ? []
        : entries[reconcileAt].findings
            .filter((finding) => finding.status === 'accepted')
            .map(describe),
  };
  if (last?.type === 'Address') {
    const before =
      entries[
        entries
          .slice(0, -1)
          .findLastIndex((entry) => entry.type === 'Reconcile')
      ];
    facts.last_address_applied = ids(last.data.applied).map(
      (id) =>
        describe(before?.findings.find((finding) => finding.id === id)) ??
        `${id} unknown`,
    );
  }
  return facts;
}

function codeFacts(entries, { head, prHead, taskEntryTask }) {
  const implementAt = entries.findLastIndex(
    (entry) => entry.type === 'Implement',
  );
  const implement = entries[implementAt];
  const since = entries.slice(implementAt + 1);
  const lastHead = entries.findLast((entry) => entry.data.head)?.data.head;
  return {
    ...ledgerFacts(entries),
    implemented: Boolean(implement),
    head_moved: head && lastHead ? !sameSha(head, lastHead) : null,
    task_changed_since_implement: Boolean(
      implement && taskEntryTask && taskEntryTask !== implement.data.task,
    ),
    reconciles_since_implement: since.filter(
      (entry) => entry.type === 'Reconcile',
    ).length,
    mutation_pass_since_implement: since.some(
      (entry) =>
        entry.type === 'Pass' &&
        entry.data.skill === 'goerwin-code-mutation-test',
    ),
    pass_at_pr_head: prHead
      ? entries.some(
          (entry) => entry.type === 'Pass' && sameSha(entry.data.head, prHead),
        )
      : null,
  };
}

function unsettledFindings(entries) {
  const reconcile = entries.findLast((entry) => entry.type === 'Reconcile');
  return (reconcile?.findings ?? [])
    .filter((finding) => unsettled.has(finding.status))
    .map(
      (finding) => `${describe(finding)} ${finding.status}: ${finding.title}`,
    );
}

// A thread stays open unless the signed-in account replied after someone
// else's last comment; threads it started stay open.
function countOpenThreads(threads, me) {
  return threads.filter((thread) => {
    if (thread.isResolved) return false;
    const authors = thread.comments.nodes.map(
      (comment) => comment.author?.login,
    );
    if (authors[0] === me) return true;
    const lastOther = authors.findLastIndex((author) => author !== me);
    return !authors.slice(lastOther + 1).includes(me);
  }).length;
}

function findCheckout(branch) {
  const worktrees = run('git', ['worktree', 'list', '--porcelain']).split(
    '\n\n',
  );
  for (const block of worktrees) {
    if (block.match(/^branch refs\/heads\/(.*)$/m)?.[1] === branch) {
      return block.match(/^worktree (.*)$/m)[1];
    }
  }
  return null;
}

function gitFacts(checkout, base) {
  const git = (args, optional) =>
    run('git', ['-C', checkout, ...args], { optional });
  if (base) git(['fetch', '--quiet', 'origin', base], true);
  const mergeBase = base && git(['merge-base', `origin/${base}`, 'HEAD'], true);
  const changed = mergeBase
    ? [
        ...lines(git(['diff', '--name-only', mergeBase])),
        ...lines(git(['ls-files', '--others', '--exclude-standard'])),
      ]
    : null;
  return {
    head: git(['rev-parse', 'HEAD']),
    uncommitted: lines(git(['status', '--porcelain'])).length,
    unpushed: git(['rev-list', '--count', '@{u}..HEAD'], true) ?? 'no upstream',
    base,
    test_files: changed
      ? changed.filter((file) => testFile.test(file))
      : `unknown, no merge base with ${base ? `origin/${base}` : 'a base branch'}`,
  };
}

function prFacts(pr, repository) {
  const me = run('gh', ['api', 'user', '--jq', '.login']);
  const [owner, name] = repository.split('/');
  const response = run('gh', [
    'api',
    'graphql',
    '-f',
    `owner=${owner}`,
    '-f',
    `repo=${name}`,
    '-F',
    `number=${pr.number}`,
    '-f',
    `query=${threadsQuery}`,
  ]);
  const threads =
    JSON.parse(response).data.repository.pullRequest.reviewThreads.nodes;
  return {
    url: pr.url,
    yours: pr.author.login === me,
    draft: pr.isDraft,
    head: short(pr.headRefOid),
    open_threads: countOpenThreads(threads, me),
  };
}

function facts(target) {
  const { pr, openPr, storage } = target;
  const task = fingerprint(target);
  const taskEntries = readLedger(join(storage, 'task-ledger.md'));
  const codeEntries = readLedger(join(storage, 'code-ledger.md'));
  const recorded = [...taskEntries, ...codeEntries]
    .filter((entry) => entry.data.task && entry.time)
    .sort((a, b) => a.time.localeCompare(b.time))
    .at(-1)?.data.task;
  const checkout = findCheckout(target.branch);
  const git = checkout ? gitFacts(checkout, target.base) : null;

  return {
    target: target.branch,
    checkout,
    storage: tilde(storage),
    task: task && {
      source: openPr ? 'PR description' : 'task.md',
      fingerprint: short(task),
      changed_since_recorded: recorded ? recorded !== task : null,
    },
    pr: openPr
      ? prFacts(openPr, target.repository)
      : pr && `null, ${pr.state.toLowerCase()}: ${pr.url}`,
    git: git && { ...git, head: short(git.head) },
    task_ledger: ledgerFacts(taskEntries),
    code_ledger: codeFacts(codeEntries, {
      head: git?.head,
      prHead: openPr?.headRefOid,
      taskEntryTask: taskEntries.findLast((entry) => entry.data.task)?.data
        .task,
    }),
    unsettled_findings: {
      task: unsettledFindings(taskEntries),
      code: unsettledFindings(codeEntries),
    },
  };
}

function toYaml(value, indent = '') {
  return Object.entries(value)
    .map(([key, item]) => {
      if (Array.isArray(item)) {
        if (!item.length) return `${indent}${key}: []`;
        return [
          `${indent}${key}:`,
          ...item.map((element) => `${indent}  - ${element}`),
        ].join('\n');
      }
      if (item && typeof item === 'object') {
        return `${indent}${key}:\n${toYaml(item, `${indent}  `)}`;
      }
      return `${indent}${key}: ${item ?? 'null'}`;
    })
    .join('\n');
}

// Removes `name VALUE` from args and returns VALUE.
function takeFlag(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args.splice(at, 2)[1];
}

function main([command, ...args]) {
  const after = takeFlag(args, '--after');
  const skill = takeFlag(args, '--skill');
  const scope = takeFlag(args, '--scope');
  if (command === 'append') {
    const [kind, file, input] = args;
    return append(kind, file, after, resolveTarget(input));
  }
  if (command === 'draft') {
    const [type, kind, input] = args;
    return draft(type, kind, resolveTarget(input), { skill, scope });
  }
  const target = () => resolveTarget(args[0]);
  if (command === 'path') return target().storage;
  if (command === 'fingerprint') return fingerprint(target()) ?? 'null';
  if (command === 'facts') return toYaml(facts(target()));
  throw new Error(
    'Usage: work.mjs path|fingerprint|facts [branch | PR], draft TYPE task|code [--skill NAME] [--scope PATHS] [branch | PR], or append task|code FILE [--after HEADING | none] [branch | PR]',
  );
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
