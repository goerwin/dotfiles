// Shared by the goerwin skills. Keeps a branch's passes, reports, and findings
// in work.json; nothing else writes that file. Run it in the branch's checkout,
// or add --branch NAME|PR from any checkout of the repository.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const usage = `Usage: node work.mjs COMMAND [--branch NAME|PR]
  path                   the branch's folder
  status                 what goerwin-work's states check
  show [task|code]       findings, untriaged reports, and passes
  pass start task|code --skill NAME --model ID [--scope PATHS] [--effort LEVEL] [--rubric NAME]
  pass finish PASS FILE  turns a written review into reports
  triage REPORT... --new | --to FINDING
  decide FINDING... open|accepted|rejected REASON [--severity high|medium|low]
  fix FINDING... [--commit SHA] [--reason TEXT]
  implemented            the build is done and its checks pass
  import-github          new PR comments as reports, one finding per thread
  reply FINDING TEXT     answers a GitHub finding on its thread
  post FILE              accepted findings as one PR review`;

const kinds = new Set(['task', 'code']);
const severities = new Set(['high', 'medium', 'low']);
const decisions = new Set(['open', 'accepted', 'rejected']);
const valueFlags = new Set([
  '--branch',
  '--model',
  '--skill',
  '--scope',
  '--effort',
  '--rubric',
  '--to',
  '--commit',
  '--reason',
  '--severity',
]);
const lockWait = 30_000;
const staleLock = 600;
const testFile =
  /(^|\/)(__tests__|tests?|specs?|\w+Tests)\/|[._-](test|spec)\.\w+$|Tests?\.\w+$/;
const prFields =
  'url,number,state,isDraft,author,headRefName,headRefOid,baseRefName,isCrossRepository,headRepositoryOwner,body';
const threadsQuery = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    reviewThreads(first: 100) { nodes { id path line originalLine
      comments(first: 100) { nodes { databaseId url author { login }
        originalCommit { oid } } } } } } } }`;
const replyMutation = `mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $thread, body: $body}) {
    comment { databaseId url } } }`;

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

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function tilde(path) {
  return path.replace(homedir(), '~');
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
  if (!branch) throw new Error('No branch: pass --branch NAME or a PR URL');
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

// The task's hash: the PR description once there's a PR, else task.md.
function fingerprint(target) {
  const taskFile = join(target.storage, 'task.md');
  if (target.openPr) {
    return run('git', ['hash-object', '--stdin'], {
      input: `${target.openPr.body}\n`,
    });
  }
  return existsSync(taskFile) ? run('git', ['hash-object', taskFile]) : null;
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

function storeFile(target) {
  return join(target.storage, 'work.json');
}

function newStore(target) {
  return {
    project: target.project,
    repository: target.repository,
    branch: target.branch,
    base: target.base,
    pr: target.openPr?.url ?? null,
    passes: [],
    reports: [],
    findings: [],
    implemented: [],
  };
}

function readStore(target) {
  const file = storeFile(target);
  return existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : newStore(target);
}

// What every recorded event keeps: when, the branch's HEAD, and the task.
function stamp(target) {
  const checkout = findCheckout(target.branch);
  return {
    time: new Date().toISOString(),
    head: checkout && run('git', ['-C', checkout, 'rev-parse', 'HEAD']),
    task: fingerprint(target),
  };
}

// Applies `change` to the branch's store under its lock, then saves it. A
// store left by an earlier PR on the same branch moves to .archive/ first.
function update(target, change) {
  const event = stamp(target);
  return withLock(target.storage, 'work', () => {
    const file = storeFile(target);
    let store = readStore(target);
    const pr = target.openPr?.url;
    if (pr && store.pr && store.pr !== pr) {
      const number = store.pr.split('/').at(-1);
      const archive = join(target.storage, '.archive', `pr-${number}`);
      mkdirSync(archive, { recursive: true });
      renameSync(file, join(archive, 'work.json'));
      store = newStore(target);
    }
    if (pr) store.pr = pr;
    const result = change(store, event);
    writeFileSync(`${file}.tmp`, `${JSON.stringify(store, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
    return result;
  });
}

function getFinding(store, id) {
  const finding = store.findings.find((item) => item.id === id);
  if (!finding) throw new Error(`No finding ${id}`);
  return finding;
}

function getReport(store, id) {
  const report = store.reports.find((item) => item.id === id);
  if (!report) throw new Error(`No report ${id}`);
  return report;
}

function reportKind(store, report) {
  return store.passes.find((pass) => pass.id === report.pass).kind;
}

function newPassId(store) {
  for (;;) {
    const id = randomBytes(4).toString('hex');
    if (!store.passes.some((pass) => pass.id === id)) return id;
  }
}

function record(finding, event, details) {
  finding.history.push({ ...event, ...details });
}

function link(report, finding, event, action, details = {}) {
  report.finding = finding.id;
  record(finding, event, { action, report: report.id, ...details });
}

function createFinding(store, kind, report, event, { status, reason, action }) {
  const prefix = kind === 'task' ? 'T' : 'C';
  const numbers = store.findings
    .filter((finding) => finding.kind === kind)
    .map((finding) => Number(finding.id.slice(1)));
  const finding = {
    id: `${prefix}${Math.max(0, ...numbers) + 1}`,
    kind,
    title: report.title,
    location: report.location,
    area: report.area,
    severity: report.severity,
    status,
    reason,
    fixed_in: null,
    github: null,
    history: [],
  };
  store.findings.push(finding);
  link(report, finding, event, action, { status, reason });
  return finding;
}

function describe(finding) {
  return `${finding.id} ${finding.severity ?? 'unrated'}: ${finding.title}`;
}

// Reads a review in the findings format; returns its reports and what to fix.
function parseReview(text, skill) {
  const problems = [];
  const add = (problem) => problems.push(problem);
  const sections = [];
  const areas = new Map();
  const reports = [];
  let fence = null;
  let report = null;
  let inAreas = false;
  for (const line of text.split('\n')) {
    const inside = fence !== null;
    fence = nextFence(line, fence);
    const heading = !inside && line.match(/^(#{1,6}) (.*)$/);
    if (heading) {
      const level = heading[1].length;
      const title = heading[2].trim();
      sections.push(title);
      inAreas = title === 'Areas reviewed';
      if (level <= 3) report = null;
      const found = title.match(/^F(\d+):\s*(.+)$/);
      if (found && level === 3) {
        report = { n: Number(found[1]), title: found[2], meta: null, body: [] };
        reports.push(report);
        continue;
      }
      if (found) add(`${title}: findings use "### F1: Short title" headings`);
    } else if (inAreas && !inside) {
      const area = line.match(/^- ([^:]+):\s*(.*)$/);
      if (area) {
        const listed = area[2].trim() === 'clean' ? [] : area[2].split(',');
        for (const id of listed) areas.set(id.trim(), area[1].trim());
      }
    }
    if (!report) continue;
    if (!report.meta && line.trim() && !heading) report.meta = line.trim();
    else report.body.push(line);
  }

  if (!sections.includes('Areas reviewed')) {
    add('add the "## Areas reviewed" list');
  }
  if (!reports.length && !text.includes('No actionable findings.')) {
    add('with no findings, write "No actionable findings."');
  }
  if (skill === 'goerwin-code-mutation-test') {
    for (const table of ['Mutants', 'Tests']) {
      if (!sections.includes(table)) add(`add the "## ${table}" table`);
    }
  }
  const seen = new Set();
  const parsed = reports.map((item) => {
    const id = `F${item.n}`;
    if (seen.has(id)) add(`${id} is used twice`);
    seen.add(id);
    const parts = (item.meta ?? '').split(' · ').map((part) => part.trim());
    const located = /^`[^`]+`$/.test(parts[0]);
    const severity = severities.has(parts.at(-1)) ? parts.at(-1) : null;
    const area = parts.length > 2 ? parts.slice(1, -1).join(' · ') : null;
    if (!located || !severity || !area) {
      add(
        `${id} needs the line "\`where\` · Area · severity" under its heading`,
      );
    }
    if (!areas.has(id)) add(`list ${id} under its area in "## Areas reviewed"`);
    else if (area && areas.get(id) !== area) {
      add(`${id} is a ${area} finding but listed under ${areas.get(id)}`);
    }
    return {
      n: item.n,
      title: item.title,
      location: located ? parts[0].slice(1, -1) : null,
      area,
      severity,
      body: item.body.join('\n').trim(),
    };
  });
  for (const id of areas.keys()) {
    if (!seen.has(id))
      add(`"## Areas reviewed" lists ${id}, which has no section`);
  }
  return { problems, reports: parsed };
}

function passStart(target, kind, flags) {
  if (!kinds.has(kind)) throw new Error('pass start needs task or code');
  if (!flags.skill)
    throw new Error("pass start needs --skill with this skill's name");
  if (!flags.model)
    throw new Error('pass start needs --model with your exact model ID');
  const checkout = findCheckout(target.branch);
  if (!checkout && kind === 'code') {
    throw new Error(`No checkout of ${target.branch}: work in one first`);
  }
  const git = (...args) =>
    checkout && run('git', ['-C', checkout, ...args], { optional: true });
  let mergeBase = null;
  if (kind === 'code' && target.base) {
    git('fetch', '--quiet', 'origin', target.base);
    mergeBase = git('merge-base', `origin/${target.base}`, 'HEAD');
  }
  const uncommitted = kind === 'code' && Boolean(git('status', '--porcelain'));
  return update(target, (store, event) => {
    const pass = {
      id: newPassId(store),
      kind,
      skill: flags.skill,
      model: flags.model,
      effort: flags.effort ?? 'default',
      scope: flags.scope ?? (kind === 'task' ? 'task.md' : '.'),
      rubric: flags.rubric ?? null,
      started: event,
      merge_base: mergeBase,
      worktree: checkout,
      uncommitted,
      finished: null,
      text: null,
    };
    store.passes.push(pass);
    return `Started pass ${pass.id}. Write the review to a file, then run: node scripts/work.mjs pass finish ${pass.id} FILE`;
  });
}

function passFinish(target, id, file) {
  if (!id || !file)
    throw new Error('pass finish needs the pass ID and the review file');
  const text = readFileSync(file, 'utf8').trim();
  return update(target, (store, event) => {
    const pass = store.passes.find((item) => item.id === id);
    if (!pass) throw new Error(`No pass ${id}`);
    if (pass.finished) throw new Error(`Pass ${id} is already finished`);
    const { problems, reports } = parseReview(text, pass.skill);
    if (problems.length) {
      throw new Error(
        `Not recorded. Fix the review and run again:\n${problems.map((problem) => `- ${problem}`).join('\n')}`,
      );
    }
    pass.finished = event.time;
    pass.text = text;
    for (const { n, ...report } of reports) {
      store.reports.push({
        id: `${id}/${n}`,
        pass: id,
        ...report,
        github: null,
        finding: null,
      });
    }
    return `Finished pass ${id} with ${reports.length} report(s).`;
  });
}

function triage(target, ids, flags) {
  if (!ids.length || Boolean(flags.new) === Boolean(flags.to)) {
    throw new Error('triage needs report IDs and either --new or --to FINDING');
  }
  return update(target, (store, event) => {
    const reports = ids.map((id) => getReport(store, id));
    const kind = reportKind(store, reports[0]);
    if (reports.some((report) => reportKind(store, report) !== kind)) {
      throw new Error('triage reports of one kind at a time');
    }
    let finding;
    let rest = reports;
    if (flags.new) {
      finding = createFinding(store, kind, reports[0], event, {
        status: 'open',
        reason: null,
        action: 'triaged',
      });
      rest = reports.slice(1);
    } else {
      finding = getFinding(store, flags.to);
      if (finding.kind !== kind) {
        throw new Error(`${finding.id} is a ${finding.kind} finding`);
      }
    }
    for (const report of rest) link(report, finding, event, 'triaged');
    const settled = ['fixed', 'rejected'].includes(finding.status);
    return `Triaged ${ids.join(', ')} to ${finding.id}.${settled ? ` ${finding.id} is ${finding.status}: decide whether that still holds.` : ''}`;
  });
}

function decide(target, args, flags) {
  const at = args.findIndex((arg) => decisions.has(arg));
  const reason = args
    .slice(at + 1)
    .join(' ')
    .trim();
  if (at < 1 || !reason) {
    throw new Error(
      'decide needs finding IDs, open|accepted|rejected, and the reason',
    );
  }
  if (flags.severity && !severities.has(flags.severity)) {
    throw new Error('--severity is high, medium, or low');
  }
  const ids = args.slice(0, at);
  const status = args[at];
  return update(target, (store, event) => {
    for (const id of ids) {
      const finding = getFinding(store, id);
      finding.status = status;
      finding.reason = reason;
      if (flags.severity) finding.severity = flags.severity;
      record(finding, event, {
        action: 'decided',
        status,
        reason,
        ...(flags.severity && { severity: flags.severity }),
      });
    }
    return `${ids.join(', ')}: ${status}`;
  });
}

function fix(target, ids, flags) {
  if (!ids.length) throw new Error('fix needs finding IDs');
  const checkout = findCheckout(target.branch);
  const commit =
    flags.commit &&
    run('git', [
      '-C',
      checkout ?? '.',
      'rev-parse',
      '--verify',
      `${flags.commit}^{commit}`,
    ]);
  return update(target, (store, event) => {
    for (const id of ids) {
      const finding = getFinding(store, id);
      if (finding.status === 'fixed') throw new Error(`${id} is already fixed`);
      const fixedIn = commit ?? (finding.kind === 'code' ? event.head : null);
      finding.status = 'fixed';
      finding.fixed_in = fixedIn;
      if (flags.reason) finding.reason = flags.reason;
      record(finding, event, {
        action: 'fixed',
        status: 'fixed',
        commit: fixedIn,
        reason: flags.reason ?? null,
      });
    }
    return `${ids.join(', ')}: fixed`;
  });
}

function implemented(target) {
  if (!findCheckout(target.branch)) {
    throw new Error(`No checkout of ${target.branch}: work in one first`);
  }
  return update(target, (store, event) => {
    store.implemented.push(event);
    return `Recorded the build at ${short(event.head)}.`;
  });
}

// Every PR comment that counts as feedback, in thread order. Your replies
// inside a thread are answers, so they're left out.
function githubComments(target) {
  const { openPr: pr, repository } = target;
  const me = run('gh', ['api', 'user', '--jq', '.login']);
  const [owner, name] = repository.split('/');
  const api = (path) => JSON.parse(run('gh', ['api', `${path}?per_page=100`]));
  const threads = JSON.parse(
    run('gh', [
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
    ]),
  ).data.repository.pullRequest.reviewThreads.nodes;
  const items = [];
  for (const thread of threads) {
    const comments = thread.comments.nodes;
    const root = `thread-comment:${comments[0]?.databaseId}`;
    comments.forEach((comment, index) => {
      const author = comment.author?.login ?? 'ghost';
      if (index > 0 && author === me) return;
      items.push({
        key: `thread:${thread.id}`,
        root,
        comment: `thread-comment:${comment.databaseId}`,
        url: comment.url,
        author,
        commit: comment.originalCommit?.oid ?? null,
        path: thread.path,
        line: thread.originalLine ?? thread.line ?? null,
      });
    });
  }
  const reviews = api(`repos/${repository}/pulls/${pr.number}/reviews`);
  for (const review of reviews.filter((item) => item.body?.trim())) {
    const key = `review:${review.id}`;
    items.push({
      key,
      root: key,
      comment: key,
      url: review.html_url,
      author: review.user?.login ?? 'ghost',
      commit: review.commit_id ?? null,
      path: null,
      line: null,
    });
  }
  for (const comment of api(
    `repos/${repository}/issues/${pr.number}/comments`,
  )) {
    const key = `comment:${comment.id}`;
    items.push({
      key,
      root: key,
      comment: key,
      url: comment.html_url,
      author: comment.user?.login ?? 'ghost',
      commit: null,
      path: null,
      line: null,
    });
  }
  return { me, items };
}

function importedComments(store) {
  return new Set([
    ...store.reports.flatMap((report) => report.github?.comment ?? []),
    ...store.findings.flatMap((finding) =>
      finding.github ? [finding.github.root, ...finding.github.replies] : [],
    ),
  ]);
}

function importGithub(target) {
  if (!target.openPr) throw new Error('No open PR to import comments from');
  const { me, items } = githubComments(target);
  const yours = target.openPr.author.login === me;
  return update(target, (store, event) => {
    const imported = importedComments(store);
    const fresh = items.filter((item) => !imported.has(item.comment));
    if (!fresh.length) return 'No new PR comments.';
    const pass = {
      id: newPassId(store),
      kind: 'code',
      skill: 'github',
      model: null,
      effort: null,
      scope: '.',
      rubric: null,
      started: event,
      merge_base: null,
      worktree: null,
      uncommitted: false,
      finished: event.time,
      text: null,
    };
    store.passes.push(pass);
    const created = [];
    const updated = new Set();
    fresh.forEach((item, index) => {
      const report = {
        id: `${pass.id}/${index + 1}`,
        pass: pass.id,
        title: `Comment by @${item.author}${item.path ? ` on ${item.path}` : ''}`,
        location: item.path
          ? `${item.path}${item.line ? `:${item.line}` : ''}`
          : 'general',
        area: null,
        severity: null,
        body: null,
        github: {
          comment: item.comment,
          url: item.url,
          author: item.author,
          commit: item.commit,
        },
        finding: null,
      };
      store.reports.push(report);
      const known = store.findings.find(
        (finding) =>
          finding.github &&
          (finding.github.key === item.key ||
            finding.github.root === item.root),
      );
      if (known) {
        known.github.key = item.key;
        const reason = `new comment by @${item.author}`;
        const reopen = yours && known.status !== 'open';
        link(
          report,
          known,
          event,
          'imported',
          reopen ? { status: 'open', reason } : {},
        );
        if (reopen) Object.assign(known, { status: 'open', reason });
        updated.add(known.id);
        return;
      }
      const finding = createFinding(store, 'code', report, event, {
        status: yours ? 'open' : 'accepted',
        reason: yours ? null : `already on GitHub, by @${item.author}`,
        action: 'imported',
      });
      finding.github = {
        key: item.key,
        root: item.root,
        url: item.url,
        author: item.author,
        commit: item.commit,
        path: item.path,
        line: item.line,
        replies: [],
      };
      created.push(finding.id);
    });
    return [
      `Imported ${fresh.length} comment(s).`,
      created.length && `New findings: ${created.join(', ')}.`,
      updated.size && `New comments on: ${[...updated].join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' ');
  });
}

function reply(target, id, text) {
  if (!id || !text) throw new Error('reply needs a finding ID and the text');
  const { openPr: pr, repository } = target;
  if (!pr) throw new Error('No open PR to reply on');
  const finding = getFinding(readStore(target), id);
  if (!finding.github) throw new Error(`${id} isn't on GitHub`);
  let key;
  let url;
  if (finding.github.key?.startsWith('thread:')) {
    const response = JSON.parse(
      run('gh', [
        'api',
        'graphql',
        '-f',
        `thread=${finding.github.key.slice('thread:'.length)}`,
        '-f',
        `body=${text}`,
        '-f',
        `query=${replyMutation}`,
      ]),
    );
    const comment = response.data.addPullRequestReviewThreadReply.comment;
    key = `thread-comment:${comment.databaseId}`;
    url = comment.url;
  } else {
    const comment = JSON.parse(
      run('gh', [
        'api',
        '--method',
        'POST',
        `repos/${repository}/issues/${pr.number}/comments`,
        '-f',
        `body=${text}`,
      ]),
    );
    key = `comment:${comment.id}`;
    url = comment.html_url;
  }
  return update(target, (store, event) => {
    const current = getFinding(store, id);
    current.github.replies.push(key);
    record(current, event, { action: 'replied', url });
    return `Replied on ${id}: ${url}`;
  });
}

// The right-side line ranges each file's hunks cover in a unified diff.
function diffRanges(diff) {
  const ranges = new Map();
  let path = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      path =
        line === '+++ /dev/null' ? null : line.slice(4).replace(/^b\//, '');
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (hunk && path) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      ranges.set(path, [
        ...(ranges.get(path) ?? []),
        [start, start + count - 1],
      ]);
    }
  }
  return ranges;
}

function post(target, file) {
  const { openPr: pr, repository } = target;
  if (!pr) throw new Error('No open PR to post on');
  const sections = [];
  for (const line of file ? readFileSync(file, 'utf8').split('\n') : []) {
    const heading = line.match(/^## ([TC]\d+)\s*$/);
    if (heading) sections.push({ id: heading[1], lines: [] });
    else sections.at(-1)?.lines.push(line);
  }
  if (!sections.length) {
    throw new Error('post needs a file with a "## C1" section per finding');
  }
  const store = readStore(target);
  const ranges = diffRanges(run('gh', ['pr', 'diff', pr.url]));
  const inline = [];
  const general = [];
  for (const { id, lines: text } of sections) {
    const finding = getFinding(store, id);
    const body = text.join('\n').trim();
    if (!body) throw new Error(`${id} needs the comment text`);
    if (finding.kind !== 'code' || finding.status !== 'accepted') {
      throw new Error(`${id} isn't an accepted code finding`);
    }
    if (finding.github) throw new Error(`${id} is already on GitHub`);
    const at = finding.location?.match(/^(.+?):(\d+)(?:-(\d+))?$/);
    const [path, start, end] = at
      ? [at[1], Number(at[2]), Number(at[3] ?? at[2])]
      : [];
    const inDiff = (ranges.get(path) ?? []).some(
      ([first, last]) => first <= start && end <= last,
    );
    if (inDiff) {
      inline.push({
        id,
        comment: {
          path,
          line: end,
          side: 'RIGHT',
          ...(start < end && { start_line: start, start_side: 'RIGHT' }),
          body,
        },
      });
    } else {
      general.push({ id, text: `\`${finding.location}\`: ${body}` });
    }
  }
  const review = JSON.parse(
    run(
      'gh',
      [
        'api',
        '--method',
        'POST',
        `repos/${repository}/pulls/${pr.number}/reviews`,
        '--input',
        '-',
      ],
      {
        input: JSON.stringify({
          commit_id: pr.headRefOid,
          event: 'COMMENT',
          body: general.map((item) => item.text).join('\n\n'),
          comments: inline.map((item) => item.comment),
        }),
      },
    ),
  );
  const posted = inline.length
    ? JSON.parse(
        run('gh', [
          'api',
          `repos/${repository}/pulls/${pr.number}/reviews/${review.id}/comments?per_page=100`,
        ]),
      )
    : [];
  return update(target, (store, event) => {
    const results = [];
    const save = (id, github) => {
      const finding = getFinding(store, id);
      finding.github = {
        author: null,
        commit: pr.headRefOid,
        path: null,
        line: null,
        replies: [],
        ...github,
      };
      record(finding, event, { action: 'posted', url: github.url });
      results.push(`${id}: ${github.url}`);
    };
    for (const { id, comment } of inline) {
      const match = posted.find(
        (item) => item.path === comment.path && item.body === comment.body,
      );
      save(id, {
        key: null,
        root: match ? `thread-comment:${match.id}` : `review:${review.id}`,
        url: match?.html_url ?? review.html_url,
        path: comment.path,
        line: comment.line,
      });
    }
    for (const { id } of general) {
      save(id, {
        key: `review:${review.id}`,
        root: `review:${review.id}`,
        url: review.html_url,
      });
    }
    return results.join('\n');
  });
}

function gitStatus(checkout, base) {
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

// A new round starts with the first pass started after a triage.
function countRounds(passes, findings) {
  const triaged = findings
    .flatMap((finding) => finding.history)
    .filter((event) => event.action === 'triaged')
    .map((event) => event.time);
  let rounds = 0;
  let previous = null;
  for (const pass of passes) {
    const start = pass.started.time;
    const after = (time) => time > previous && time <= start;
    if (previous === null || triaged.some(after)) rounds += 1;
    previous = start;
  }
  return rounds;
}

function workStatus(store, kind, passes) {
  const finished = passes.filter((pass) => pass.finished);
  const newest = finished.at(-1);
  const findings = store.findings.filter((finding) => finding.kind === kind);
  const withStatus = (status) =>
    findings.filter((finding) => finding.status === status).map(describe);
  const fixedSince = (finding) =>
    finding.status === 'fixed' &&
    ['high', 'medium'].includes(finding.severity) &&
    finding.history.some(
      (event) => event.action === 'fixed' && event.time > newest.started.time,
    );
  return {
    passes: finished.length,
    unfinished_passes: passes
      .filter((pass) => !pass.finished)
      .map((pass) => `${pass.id} ${pass.model}`),
    rounds: countRounds(passes, findings),
    untriaged: store.reports
      .filter((report) => !report.finding && reportKind(store, report) === kind)
      .map((report) => `${report.id} ${report.severity}: ${report.title}`),
    accepted: withStatus('accepted'),
    open: withStatus('open'),
    fixed_since_newest_pass: newest
      ? findings.filter(fixedSince).map(describe)
      : [],
  };
}

function status(target) {
  const { pr, openPr, storage } = target;
  const store = readStore(target);
  const task = fingerprint(target);
  const checkout = findCheckout(target.branch);
  const git = checkout ? gitStatus(checkout, target.base) : null;
  const events = (kind) =>
    [
      ...store.passes
        .filter((pass) => !kind || pass.kind === kind)
        .map((pass) => pass.started),
      ...store.findings
        .filter((finding) => !kind || finding.kind === kind)
        .flatMap((finding) => finding.history),
      ...(kind ? [] : store.implemented),
    ].sort((a, b) => a.time.localeCompare(b.time));
  const lastHead = events().findLast((event) => event.head)?.head;
  const lastTask = events('task').findLast((event) => event.task)?.task;
  const implementedAt = store.implemented.at(-1);
  const reviews = store.passes.filter((pass) => pass.skill !== 'github');
  const codeReviews = reviews.filter((pass) => pass.kind === 'code');
  const sinceImplemented = codeReviews.filter(
    (pass) => !implementedAt || pass.started.time >= implementedAt.time,
  );
  let prStatus = pr && `null, ${pr.state.toLowerCase()}: ${pr.url}`;
  if (openPr) {
    const { me, items } = githubComments(target);
    const imported = importedComments(store);
    prStatus = {
      url: openPr.url,
      yours: openPr.author.login === me,
      draft: openPr.isDraft,
      head: short(openPr.headRefOid),
      unimported_comments: items.filter((item) => !imported.has(item.comment))
        .length,
    };
  }
  return {
    target: target.branch,
    checkout,
    storage: tilde(storage),
    task: task && {
      source: openPr ? 'PR description' : 'task.md',
      fingerprint: short(task),
    },
    pr: prStatus,
    git: git && {
      ...git,
      head: short(git.head),
      head_changed: lastHead ? !sameSha(git.head, lastHead) : null,
    },
    task_work: workStatus(
      store,
      'task',
      reviews.filter((pass) => pass.kind === 'task'),
    ),
    code_work: {
      implemented: Boolean(implementedAt),
      task_changed_since_implemented: Boolean(
        implementedAt && lastTask && lastTask !== implementedAt.task,
      ),
      ...workStatus(store, 'code', sinceImplemented),
      mutation_pass_since_implemented: sinceImplemented.some(
        (pass) => pass.finished && pass.skill === 'goerwin-code-mutation-test',
      ),
      pass_at_pr_head: openPr
        ? codeReviews.some(
            (pass) =>
              pass.finished && sameSha(pass.started.head, openPr.headRefOid),
          )
        : null,
    },
  };
}

function describeEvent(event) {
  if (event.action === 'triaged' || event.action === 'imported') {
    const decision = event.status
      ? ` (${event.status}${event.reason ? `: ${event.reason}` : ''})`
      : '';
    return `${event.action} ${event.report}${decision}`;
  }
  if (event.action === 'decided') return `${event.status}: ${event.reason}`;
  if (event.action === 'fixed') {
    return `fixed${event.commit ? ` in ${short(event.commit)}` : ''}${event.reason ? `: ${event.reason}` : ''}`;
  }
  return `${event.action} ${event.url}`;
}

function show(target, kind) {
  if (kind && !kinds.has(kind)) {
    throw new Error('show takes task, code, or nothing');
  }
  const store = readStore(target);
  const wanted = (item) => !kind || item === kind;
  const meta = (item, extra = []) =>
    [`\`${item.location}\``, item.area, item.severity, ...extra]
      .filter(Boolean)
      .join(' · ');
  const out = ['# Findings', ''];
  const findings = store.findings.filter((finding) => wanted(finding.kind));
  if (!findings.length) out.push('None.', '');
  for (const finding of findings) {
    const reports = store.reports
      .filter((report) => report.finding === finding.id)
      .map((report) => report.id);
    out.push(
      `## ${finding.id}: ${finding.title}`,
      '',
      meta(finding, [finding.status]),
      '',
      ...(finding.reason ? [`Reason: ${finding.reason}`] : []),
      ...(finding.fixed_in ? [`Fixed in: ${short(finding.fixed_in)}`] : []),
      `Reports: ${reports.join(', ')}`,
      ...(finding.github?.url ? [`GitHub: ${finding.github.url}`] : []),
      '',
      ...finding.history.map(
        (event) => `- ${event.time} ${describeEvent(event)}`,
      ),
      '',
    );
  }
  out.push('# Untriaged reports', '');
  const untriaged = store.reports.filter(
    (report) => !report.finding && wanted(reportKind(store, report)),
  );
  if (!untriaged.length) out.push('None.', '');
  for (const report of untriaged) {
    out.push(`## ${report.id}: ${report.title}`, '', meta(report), '');
    if (report.body) out.push(report.body, '');
  }
  out.push('# Passes', '');
  const passes = store.passes.filter((pass) => wanted(pass.kind));
  if (!passes.length) out.push('None.');
  for (const pass of passes) {
    const count = store.reports.filter(
      (report) => report.pass === pass.id,
    ).length;
    const who = [pass.skill, pass.model, pass.effort, pass.rubric]
      .filter(Boolean)
      .join(' · ');
    const at = short(pass.started.head) ?? 'no checkout';
    const result = pass.finished ? `${count} report(s)` : 'unfinished';
    out.push(
      `- ${pass.id} · ${who} · scope ${pass.scope} · started ${pass.started.time} at ${at} · ${result}`,
    );
  }
  return out.join('\n').trim();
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

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--new') {
      flags.new = true;
    } else if (valueFlags.has(arg)) {
      if (index + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      index += 1;
      flags[arg.slice(2)] = argv[index];
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}\n${usage}`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function main(argv) {
  const {
    positional: [command, ...args],
    flags,
  } = parseArgs(argv);
  const target = () => resolveTarget(flags.branch);
  if (command === 'path') return target().storage;
  if (command === 'status') return toYaml(status(target()));
  if (command === 'show') return show(target(), args[0]);
  if (command === 'pass' && args[0] === 'start') {
    return passStart(target(), args[1], flags);
  }
  if (command === 'pass' && args[0] === 'finish') {
    return passFinish(target(), args[1], args[2]);
  }
  if (command === 'triage') return triage(target(), args, flags);
  if (command === 'decide') return decide(target(), args, flags);
  if (command === 'fix') return fix(target(), args, flags);
  if (command === 'implemented') return implemented(target());
  if (command === 'import-github') return importGithub(target());
  if (command === 'reply') {
    return reply(target(), args[0], args.slice(1).join(' '));
  }
  if (command === 'post') return post(target(), args[0]);
  throw new Error(usage);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
