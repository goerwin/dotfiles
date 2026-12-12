// Prints the facts goerwin-work's state table needs: the task, both ledgers,
// git, and the PR. Run it in any checkout of the repository.
// Usage: node facts.mjs [branch | PR URL | PR number]

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const entryHeading = /^# (Pass|Reconcile|Implement|Address|Publish)\b/;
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

function short(sha) {
  return sha ? sha.slice(0, 12) : null;
}

function sameSha(a, b) {
  return Boolean(a && b) && (a.startsWith(b) || b.startsWith(a));
}

function ids(list) {
  const items = Array.isArray(list) ? list : list ? [list] : [];
  return items.map((item) => String(item).split(':')[0].trim());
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

function parseEntry({ heading, type, body }) {
  const [title, time = null, model = null] = heading.split(' · ');
  const entry = {
    heading,
    type,
    id: title.split(' ')[1] ?? null,
    time,
    model,
    data: {},
    findings: [],
  };
  let fence = null;
  let yaml = null;
  let yamlRead = false;
  let finding = null;
  for (const line of body) {
    const inside = fence !== null;
    fence = nextFence(line, fence);
    if (inside) {
      if (fence === null && yaml) {
        entry.data = parseYaml(yaml);
        yaml = null;
        yamlRead = true;
      } else if (yaml) {
        yaml.push(line);
      }
      continue;
    }
    if (fence !== null) {
      if (!yamlRead && /^\s*`{3,}yaml\s*$/.test(line)) yaml = [];
      continue;
    }
    const found = line.match(/^## (L\d+):\s*(.*)$/);
    if (found) {
      finding = { id: found[1], title: found[2], severity: null, status: null };
      entry.findings.push(finding);
    } else if (finding && line.trim()) {
      const parts = line.split(' · ').map((part) => part.replace(/`/g, ''));
      if (parts.length > 1) {
        const last = parts.at(-1).trim();
        finding.severity =
          parts
            .map((part) => part.trim())
            .find((part) => severities.has(part)) ?? null;
        finding.status = statuses.has(last) ? last : null;
      }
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

function describe(finding) {
  return finding ? `${finding.id} ${finding.severity ?? 'unknown'}` : null;
}

function ledgerFacts(entries) {
  const reconciles = entries.filter((entry) => entry.type === 'Reconcile');
  const covered = new Set(
    reconciles.flatMap((entry) => ids(entry.data.covers)),
  );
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
    pending_passes: entries
      .filter((entry) => entry.type === 'Pass' && !covered.has(entry.id))
      .map((entry) => `${entry.id} ${entry.model}`),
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
  git(['fetch', '--quiet', 'origin', base], true);
  const mergeBase = git(['merge-base', `origin/${base}`, 'HEAD'], true);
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
      : `unknown, no merge base with origin/${base}`,
  };
}

function prFacts(pr, repo) {
  const me = run('gh', ['api', 'user', '--jq', '.login']);
  const [owner, name] = repo.split('/');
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

function facts(input) {
  const repo = JSON.parse(
    run('gh', ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef']),
  );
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
  if (!isPr) pr = viewPr(branch, true);
  if (pr && !pr.url.startsWith(`https://github.com/${repo.nameWithOwner}/`)) {
    throw new Error(`${pr.url} isn't a PR of ${repo.nameWithOwner}`);
  }
  const openPr = pr?.state === 'OPEN' ? pr : null;

  const commonDir = run('git', [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  const folder = pr?.isCrossRepository
    ? join('forks', pr.headRepositoryOwner.login, branch)
    : branch;
  const storage = join(
    homedir(),
    '.goerwin-work',
    basename(dirname(commonDir)),
    folder,
  );
  const taskFile = join(storage, 'task.md');
  const fingerprint = openPr
    ? run('git', ['hash-object', '--stdin'], { input: `${openPr.body}\n` })
    : existsSync(taskFile)
      ? run('git', ['hash-object', taskFile])
      : null;

  const taskEntries = readLedger(join(storage, 'task-ledger.md'));
  const codeEntries = readLedger(join(storage, 'code-ledger.md'));
  const recorded = [...taskEntries, ...codeEntries]
    .filter((entry) => entry.data.task && entry.time)
    .sort((a, b) => a.time.localeCompare(b.time))
    .at(-1)?.data.task;

  const checkout = findCheckout(branch);
  const git = checkout
    ? gitFacts(checkout, openPr?.baseRefName ?? repo.defaultBranchRef.name)
    : null;

  return {
    target: branch,
    checkout,
    storage: storage.replace(homedir(), '~'),
    task: fingerprint && {
      source: openPr ? 'PR description' : 'task.md',
      fingerprint: short(fingerprint),
      changed_since_recorded: recorded ? recorded !== fingerprint : null,
    },
    pr: openPr
      ? prFacts(openPr, repo.nameWithOwner)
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

try {
  console.log(toYaml(facts(process.argv[2])));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
