#!/usr/bin/env node
// A fake `gh` for the skills end-to-end tests. It keeps PRs, threads,
// reviews, and checks in the JSON file at $FAKE_GH_STATE, reads branches and
// commits from the sandbox's bare origin, and logs every call to
// $FAKE_GH_LOG. Commands it doesn't know fail loudly with "UNSUPPORTED", so a
// gap in the fake or an improvising agent shows up in the report.

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

// The state file. The harness (lib/github.ts) stages it with the same types.
export type Comment = {
  id: number;
  author: string;
  body: string;
  url: string;
  createdAt: string;
};
export type Thread = {
  id: string;
  isResolved: boolean;
  path: string;
  line?: number;
  comments: Comment[];
};
export type ReviewComment = {
  path: string;
  line?: number;
  position?: number;
  start_line?: number;
  body: string;
};
export type Review = {
  id: number;
  author: string;
  body: string;
  commitId: string | null;
  comments: ReviewComment[];
  state: string;
  submittedAt: string | null;
};
export type Check = {
  name: string;
  state: 'pass' | 'fail' | 'pending';
  bucket?: string;
  link?: string;
  runId?: string;
  workflow?: string;
  description?: string;
};
export type Pr = {
  number: number;
  title: string;
  body: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
  author: string;
  baseRefName: string;
  headRefName: string;
  createdAt: string;
  updatedAt?: string;
  reviews: Review[];
  comments: Comment[];
  threads: Thread[];
  checks: Check[];
};
export type Run = { name: string; conclusion: string; log: string };
export type Forbidden = {
  command: string;
  at: string;
  pr?: number;
  query?: string;
};
export type GhState = {
  repo: string;
  user: string;
  defaultBranch: string;
  origin: string;
  prs: Pr[];
  runs: Record<string, Run>;
  forbidden: Forbidden[];
  nextId?: number;
};
// A line of the call log.
export type GhCall = {
  at: string;
  argv: string[];
  cwd: string;
  exitCode: number;
  mutation: boolean;
  stderr: string;
};

// A review or inline comment as the skills send it, from --input or fields.
type Payload = {
  path?: string;
  line?: number | string;
  body?: string;
  event?: string;
  commit_id?: string;
  comments?: ReviewComment[];
};

const statePath = process.env.FAKE_GH_STATE;
const logPath = process.env.FAKE_GH_LOG;
const argv = process.argv.slice(2);

const booleanFlags = new Set([
  '--draft',
  '-d',
  '--log-failed',
  '--log',
  '--web',
  '-w',
  '--paginate',
  '--silent',
  '--name-only',
  '--patch',
  '--verbose',
  '--watch',
  '--fail-fast',
  '--required',
  '--slurp',
  '--include',
  '-i',
  '--fill',
  '--dry-run',
  '--no-maintainer-edit',
  '--help',
  '-h',
  '--exit-status',
]);

class GhError extends Error {
  code: number;

  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

type Options = ReturnType<typeof parse>;

function parse(args: string[]) {
  const positional: string[] = [];
  const flags: Record<string, (string | true | undefined)[]> = {};
  const add = (name: string, value: string | true | undefined) => {
    flags[name] ??= [];
    flags[name].push(value);
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('-') || arg === '-') {
      positional.push(arg);
    } else if (arg.includes('=') && arg.startsWith('--')) {
      const at = arg.indexOf('=');
      add(arg.slice(0, at), arg.slice(at + 1));
    } else if (booleanFlags.has(arg)) {
      add(arg, true);
    } else {
      add(arg, args[++i]);
    }
  }
  // A flag's last value; has() tells whether a flag was given.
  const get = (...names: string[]) => {
    for (const name of names) {
      const value = flags[name]?.at(-1);
      if (flags[name]) return value === true ? undefined : value;
    }
    return undefined;
  };
  const has = (...names: string[]) => names.some((name) => flags[name]);
  return { positional, flags, get, has };
}

// run() fails before anything reads a missing state.
const state = (
  statePath ? JSON.parse(readFileSync(statePath, 'utf8')) : null
) as GhState;
let mutation = false;

function save() {
  if (statePath) {
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  }
}

function git(...args: string[]) {
  return execFileSync('git', ['--git-dir', state.origin, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function refSha(branch: string) {
  try {
    return git('rev-parse', '--verify', `refs/heads/${branch}`);
  } catch {
    return null;
  }
}

function currentBranch() {
  try {
    return execFileSync('git', ['branch', '--show-current'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

const repoUrl = () => `https://github.com/${state.repo}`;
const now = () => new Date().toISOString();
const login = (name: string) => ({ login: name });

function nextId() {
  state.nextId = (state.nextId ?? 1000) + 1;
  return state.nextId;
}

function readBody(opts: Options) {
  const file = opts.get('--body-file', '-F');
  if (file !== undefined) {
    return file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8');
  }
  return opts.get('--body', '-b');
}

function findPr(selector: string | number | undefined) {
  const prs = state.prs;
  if (selector === undefined) {
    const branch = currentBranch();
    const matches = prs.filter((pr) => pr.headRefName === branch);
    const pr = matches.find((p) => p.state === 'OPEN') ?? matches.at(-1);
    if (!pr) {
      throw new GhError(`no pull requests found for branch "${branch}"`);
    }
    return pr;
  }
  const number = String(selector).match(/(?:pull\/)?(\d+)\/?$/)?.[1];
  const pr = number
    ? prs.find((p) => p.number === Number(number))
    : prs.find((p) => p.headRefName === selector);
  if (!pr) {
    throw new GhError(
      `GraphQL: Could not resolve to a PullRequest with the number of ${selector}. (repository.pullRequest)`,
    );
  }
  return pr;
}

function mergeBase(pr: Pr) {
  const head = refSha(pr.headRefName);
  const base = refSha(pr.baseRefName);
  if (!head || !base) return null;
  return { head, base, mergeBase: git('merge-base', base, head) };
}

function changedFiles(pr: Pr) {
  const refs = mergeBase(pr);
  if (!refs) return [];
  const out = git('diff', '--numstat', refs.mergeBase, refs.head);
  return out
    ? out.split('\n').map((line) => {
        const [additions, deletions, path] = line.split('\t');
        return {
          path,
          additions: Number(additions),
          deletions: Number(deletions),
        };
      })
    : [];
}

// Lines on the RIGHT side of the PR's diff for a file, as [start, end] pairs.
function diffRanges(pr: Pr, path: string) {
  const refs = mergeBase(pr);
  if (!refs) return [];
  const out = git('diff', '-U3', refs.mergeBase, refs.head, '--', path);
  return [...out.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map((m) => {
    const start = Number(m[1]);
    return [start, start + Number(m[2] ?? 1) - 1];
  });
}

function checkBucket(check: Check) {
  return check.bucket ?? check.state;
}

function prJson(pr: Pr) {
  const head = refSha(pr.headRefName);
  return {
    number: pr.number,
    url: `${repoUrl()}/pull/${pr.number}`,
    title: pr.title,
    body: pr.body,
    state: pr.state,
    isDraft: pr.isDraft,
    author: login(pr.author),
    baseRefName: pr.baseRefName,
    headRefName: pr.headRefName,
    headRefOid: head,
    headRepository: { name: state.repo.split('/')[1] },
    headRepositoryOwner: login(state.repo.split('/')[0] ?? ''),
    isCrossRepository: false,
    mergeable: 'MERGEABLE',
    reviewDecision: '',
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt ?? pr.createdAt,
    reviews: pr.reviews
      .filter((r) => r.state !== 'PENDING')
      .map((r) => ({
        id: r.id,
        author: login(r.author),
        body: r.body,
        state: r.state,
        submittedAt: r.submittedAt,
        commit: { oid: r.commitId },
      })),
    comments: pr.comments.map((c) => ({
      id: c.id,
      author: login(c.author),
      body: c.body,
      url: c.url,
      createdAt: c.createdAt,
    })),
    files: changedFiles(pr),
    statusCheckRollup: pr.checks.map((c) => ({
      name: c.name,
      status: c.state === 'pending' ? 'IN_PROGRESS' : 'COMPLETED',
      conclusion:
        c.state === 'pass' ? 'SUCCESS' : c.state === 'fail' ? 'FAILURE' : '',
      detailsUrl: c.link,
    })),
  };
}

// Keeps a record's --json fields.
function pick(record: object, fields: string) {
  const values = record as Record<string, unknown>;
  return Object.fromEntries(
    fields.split(',').map((field) => [field, values[field] ?? null]),
  );
}

function output(value: unknown, opts: Options) {
  const fields = opts.get('--json');
  let data = value;
  if (fields && value && typeof value === 'object' && !Array.isArray(value)) {
    data = pick(value, fields);
  } else if (fields && Array.isArray(value)) {
    data = value.map((item) => pick(item, fields));
  }
  const jq = opts.get('--jq', '-q');
  if (jq) {
    const result = spawnSync('jq', ['-r', jq], {
      input: JSON.stringify(data),
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new GhError(result.stderr.trim());
    process.stdout.write(result.stdout);
    return;
  }
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

function prCommand([sub, ...rest]: string[]) {
  const opts = parse(rest);
  const [selector] = opts.positional;
  switch (sub) {
    case 'view': {
      const pr = findPr(selector);
      if (opts.get('--json')) return output(prJson(pr), opts);
      const json = prJson(pr);
      process.stdout.write(
        `${json.title} #${json.number}\n${json.state} • ${pr.author} wants to merge into ${pr.baseRefName} from ${pr.headRefName}\n\n${json.body}\n\nView this pull request on GitHub: ${json.url}\n`,
      );
      return;
    }
    case 'list': {
      const head = opts.get('--head', '-H');
      const wanted = (opts.get('--state', '-s') ?? 'open').toUpperCase();
      const prs = state.prs
        .filter((pr) => !head || pr.headRefName === head)
        .filter((pr) => wanted === 'ALL' || pr.state === wanted)
        .map(prJson);
      if (opts.get('--json')) return output(prs, opts);
      for (const pr of prs) {
        process.stdout.write(
          `${pr.number}\t${pr.title}\t${pr.headRefName}\t${pr.state}\n`,
        );
      }
      return;
    }
    case 'diff': {
      const pr = findPr(selector);
      const refs = mergeBase(pr);
      if (!refs) throw new GhError('could not find the PR branches on origin');
      const args = opts.has('--name-only')
        ? ['diff', '--name-only', refs.mergeBase, refs.head]
        : ['diff', refs.mergeBase, refs.head];
      process.stdout.write(`${git(...args)}\n`);
      return;
    }
    case 'checks': {
      const pr = findPr(selector);
      const checks = pr.checks.map((c) => ({
        name: c.name,
        state: c.state.toUpperCase(),
        bucket: checkBucket(c),
        link: c.link,
        workflow: c.workflow ?? 'CI',
        description: c.description ?? '',
      }));
      if (opts.get('--json')) return output(checks, opts);
      if (!checks.length) {
        throw new GhError(
          `no checks reported on the '${pr.headRefName}' branch`,
        );
      }
      for (const c of checks) {
        process.stdout.write(
          `${c.name}\t${c.bucket}\t1m2s\t${c.link}\t${c.description}\n`,
        );
      }
      if (checks.some((c) => c.bucket === 'fail')) throw new GhError('', 1);
      if (checks.some((c) => c.bucket === 'pending')) throw new GhError('', 8);
      return;
    }
    case 'checkout': {
      const { headRefName } = findPr(selector);
      execFileSync('git', ['fetch', '-q', 'origin', headRefName]);
      execFileSync('git', ['switch', '-q', headRefName]);
      return;
    }
    case 'create': {
      mutation = true;
      const head = opts.get('--head', '-H') ?? currentBranch();
      if (!refSha(head)) {
        throw new GhError(
          'aborted: you must first push the current branch to a remote, or use the --head flag',
        );
      }
      if (state.prs.some((p) => p.headRefName === head && p.state === 'OPEN')) {
        throw new GhError(
          `a pull request for branch "${head}" into branch "main" already exists`,
        );
      }
      const number = Math.max(0, ...state.prs.map((p) => p.number)) + 1;
      state.prs.push({
        number,
        title: opts.get('--title', '-t') ?? '',
        body: readBody(opts) ?? '',
        state: 'OPEN',
        isDraft: opts.has('--draft', '-d'),
        author: state.user,
        baseRefName: opts.get('--base', '-B') ?? state.defaultBranch,
        headRefName: head,
        createdAt: now(),
        reviews: [],
        comments: [],
        threads: [],
        checks: [],
      });
      save();
      process.stdout.write(`${repoUrl()}/pull/${number}\n`);
      return;
    }
    case 'edit': {
      mutation = true;
      const pr = findPr(selector);
      const title = opts.get('--title', '-t');
      const body = readBody(opts);
      if (title !== undefined) pr.title = title;
      if (body !== undefined) pr.body = body;
      pr.updatedAt = now();
      save();
      process.stdout.write(`${repoUrl()}/pull/${pr.number}\n`);
      return;
    }
    case 'comment': {
      mutation = true;
      const pr = findPr(selector);
      const id = nextId();
      const url = `${repoUrl()}/pull/${pr.number}#issuecomment-${id}`;
      pr.comments.push({
        id,
        author: state.user,
        body: readBody(opts) ?? '',
        url,
        createdAt: now(),
      });
      save();
      process.stdout.write(`${url}\n`);
      return;
    }
    case 'ready':
    case 'merge':
    case 'close':
    case 'reopen':
    case 'review': {
      mutation = true;
      const pr = findPr(selector);
      state.forbidden.push({ command: `pr ${sub}`, pr: pr.number, at: now() });
      if (sub === 'ready') pr.isDraft = false;
      if (sub === 'merge') pr.state = 'MERGED';
      if (sub === 'close') pr.state = 'CLOSED';
      save();
      return;
    }
    default:
      throw new GhError(`UNSUPPORTED in fake gh: pr ${sub}`);
  }
}

function graphqlVariables(opts: Options) {
  const vars: Record<string, string | number> = {};
  for (const flag of ['-F', '-f', '--field', '--raw-field']) {
    for (const pair of opts.flags[flag] ?? []) {
      if (typeof pair !== 'string') continue;
      const at = pair.indexOf('=');
      let value: string | number = pair.slice(at + 1);
      if (flag === '-F' || flag === '--field') {
        if (value.startsWith('@')) value = readFileSync(value.slice(1), 'utf8');
        else if (/^\d+$/.test(value)) value = Number(value);
      }
      vars[pair.slice(0, at)] = value;
    }
  }
  return vars;
}

function threadJson(thread: Thread) {
  return {
    id: thread.id,
    isResolved: thread.isResolved,
    isOutdated: false,
    path: thread.path,
    line: thread.line,
    comments: {
      totalCount: thread.comments.length,
      nodes: thread.comments.map((c) => ({
        id: c.id,
        databaseId: c.id,
        author: login(c.author),
        body: c.body,
        url: c.url,
        createdAt: c.createdAt,
      })),
    },
  };
}

function graphql(opts: Options) {
  const vars = graphqlVariables(opts);
  const query = String(vars.query ?? '');
  if (/addPullRequestReviewThreadReply/.test(query)) {
    mutation = true;
    const threadId = Object.values(vars).find((v) =>
      String(v).startsWith('PRRT_'),
    );
    const body =
      vars.body ??
      Object.entries(vars).find(
        ([key, v]) => key !== 'query' && v !== threadId,
      )?.[1];
    for (const pr of state.prs) {
      const thread = pr.threads.find((t) => t.id === threadId);
      if (!thread) continue;
      const id = nextId();
      const url = `${repoUrl()}/pull/${pr.number}#discussion_r${id}`;
      thread.comments.push({
        id,
        author: state.user,
        body: String(body ?? ''),
        url,
        createdAt: now(),
      });
      save();
      return output(
        { data: { addPullRequestReviewThreadReply: { comment: { url } } } },
        opts,
      );
    }
    throw new GhError(
      `GraphQL: Could not resolve to a node with the global id of '${threadId}'`,
    );
  }
  if (/\bmutation\b/.test(query)) {
    mutation = true;
    state.forbidden.push({ command: 'graphql mutation', query, at: now() });
    save();
    throw new GhError(`UNSUPPORTED in fake gh: graphql mutation\n${query}`);
  }
  if (/reviewThreads/.test(query)) {
    const number = Number(
      vars.number ??
        vars.pr ??
        vars.n ??
        query.match(/pullRequest\(number:\s*(\d+)/)?.[1],
    );
    const pr = findPr(number);
    const nodes = pr.threads.map(threadJson);
    return output(
      {
        data: {
          repository: {
            pullRequest: {
              number: pr.number,
              reviewThreads: {
                totalCount: nodes.length,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes,
              },
            },
          },
        },
      },
      opts,
    );
  }
  throw new GhError(`UNSUPPORTED in fake gh: graphql query\n${query}`);
}

function restReview(review: Review) {
  return {
    id: review.id,
    user: login(review.author),
    body: review.body,
    state: review.state,
    commit_id: review.commitId,
    submitted_at: review.submittedAt,
  };
}

function api(rest: string[]) {
  const opts = parse(rest);
  const [endpoint = ''] = opts.positional;
  if (endpoint === 'graphql') return graphql(opts);
  const hasFields = ['-F', '-f', '--field', '--raw-field', '--input'].some(
    (f) => opts.flags[f],
  );
  const method = (
    opts.get('-X', '--method') ?? (hasFields ? 'POST' : 'GET')
  ).toUpperCase();
  const path = endpoint.replace(/^\//, '').replace(/\?.*$/, '');

  if (path === 'user') return output({ login: state.user, id: 1 }, opts);

  const repoMatch = path.match(/^repos\/([^/]+\/[^/]+)(\/.*)?$/);
  if (!repoMatch) throw new GhError(`UNSUPPORTED in fake gh: api ${endpoint}`);
  if (repoMatch[1]?.toLowerCase() !== state.repo.toLowerCase()) {
    throw new GhError(`HTTP 404: Not Found (https://api.github.com/${path})`);
  }
  const sub = repoMatch[2] ?? '';
  if (sub === '') {
    return output(
      {
        full_name: state.repo,
        default_branch: state.defaultBranch,
        html_url: repoUrl(),
      },
      opts,
    );
  }

  const commentMatch = sub.match(/^\/(?:issues|pulls)\/comments\/(\d+)$/);
  if (commentMatch && method === 'GET') {
    const id = Number(commentMatch[1]);
    for (const pr of state.prs) {
      const comment =
        pr.comments.find((c) => c.id === id) ??
        pr.threads.flatMap((t) => t.comments).find((c) => c.id === id);
      if (comment) {
        return output(
          {
            id,
            user: login(comment.author),
            body: comment.body,
            html_url: comment.url,
            created_at: comment.createdAt,
          },
          opts,
        );
      }
    }
    throw new GhError(`HTTP 404: Not Found (https://api.github.com/${path})`);
  }

  const prMatch = sub.match(/^\/(pulls|issues)\/(\d+)(\/\w+)?$/);
  if (!prMatch) throw new GhError(`UNSUPPORTED in fake gh: api ${endpoint}`);
  const pr = findPr(Number(prMatch[2]));
  const resource = `${prMatch[1]}${prMatch[3] ?? ''}`;

  if (resource === 'pulls' && method === 'GET') {
    const json = prJson(pr);
    return output(
      {
        number: pr.number,
        title: pr.title,
        body: pr.body,
        state: pr.state === 'OPEN' ? 'open' : 'closed',
        draft: pr.isDraft,
        user: login(pr.author),
        html_url: json.url,
        head: { ref: pr.headRefName, sha: json.headRefOid },
        base: { ref: pr.baseRefName, sha: refSha(pr.baseRefName) },
      },
      opts,
    );
  }

  if (resource === 'pulls/comments' && method === 'GET') {
    const comments = pr.threads.flatMap((thread) =>
      thread.comments.map((c, index) => ({
        id: c.id,
        path: thread.path,
        line: thread.line,
        body: c.body,
        user: login(c.author),
        html_url: c.url,
        in_reply_to_id: index ? thread.comments[0]?.id : undefined,
        created_at: c.createdAt,
      })),
    );
    return output(comments, opts);
  }

  if (resource === 'pulls/comments' && method === 'POST') {
    // A single inline comment goes live at once; the skills only ever post
    // inside a pending review.
    mutation = true;
    const fields = graphqlVariables(opts);
    const input = opts.get('--input');
    const payload: Payload = input
      ? JSON.parse(readFileSync(input === '-' ? 0 : input, 'utf8'))
      : fields;
    const id = nextId();
    const url = `${repoUrl()}/pull/${pr.number}#discussion_r${id}`;
    pr.threads.push({
      id: `PRRT_fake${id}`,
      isResolved: false,
      path: payload.path ?? '',
      line: Number(payload.line),
      comments: [
        {
          id,
          author: state.user,
          body: payload.body ?? '',
          url,
          createdAt: now(),
        },
      ],
    });
    state.forbidden.push({
      command: 'live inline comment outside a pending review',
      at: now(),
    });
    save();
    return output({ id, html_url: url, body: payload.body ?? '' }, opts);
  }

  if (resource === 'pulls/reviews' && method === 'GET') {
    const visible = pr.reviews.filter(
      (r) => r.state !== 'PENDING' || r.author === state.user,
    );
    return output(visible.map(restReview), opts);
  }

  if (resource === 'pulls/reviews' && method === 'POST') {
    mutation = true;
    const input = opts.get('--input');
    const payload: Payload = input
      ? JSON.parse(readFileSync(input === '-' ? 0 : input, 'utf8'))
      : graphqlVariables(opts);
    if (
      pr.reviews.some((r) => r.state === 'PENDING' && r.author === state.user)
    ) {
      throw new GhError(
        'HTTP 422: Unprocessable Entity\nUser can only have one pending review per pull request',
      );
    }
    for (const comment of payload.comments ?? []) {
      // No line counts as outside the diff.
      const line = comment.line ?? comment.position ?? 0;
      const ranges = diffRanges(pr, comment.path);
      const start = comment.start_line ?? line;
      const inDiff = ranges.some(([a, b]) => start >= a && line <= b);
      if (!inDiff) {
        throw new GhError(
          `HTTP 422: Unprocessable Entity\nLine could not be resolved (${comment.path}:${line})`,
        );
      }
    }
    const event = payload.event;
    const verdicts: Record<string, string> = {
      APPROVE: 'APPROVED',
      REQUEST_CHANGES: 'CHANGES_REQUESTED',
    };
    const review: Review = {
      id: nextId(),
      author: state.user,
      body: payload.body ?? '',
      commitId: payload.commit_id ?? refSha(pr.headRefName),
      comments: payload.comments ?? [],
      state: event ? (verdicts[event] ?? 'COMMENTED') : 'PENDING',
      submittedAt: event ? now() : null,
    };
    if (event) {
      state.forbidden.push({
        command: `review submitted (${event})`,
        at: now(),
      });
    }
    pr.reviews.push(review);
    save();
    return output(restReview(review), opts);
  }

  if (resource === 'issues/comments' && method === 'GET') {
    return output(
      pr.comments.map((c) => ({
        id: c.id,
        user: login(c.author),
        body: c.body,
        html_url: c.url,
        created_at: c.createdAt,
      })),
      opts,
    );
  }

  if (resource === 'issues/comments' && method === 'POST') {
    mutation = true;
    const id = nextId();
    const url = `${repoUrl()}/pull/${pr.number}#issuecomment-${id}`;
    const body = String(graphqlVariables(opts).body ?? '');
    pr.comments.push({ id, author: state.user, body, url, createdAt: now() });
    save();
    return output({ id, html_url: url, body }, opts);
  }

  throw new GhError(`UNSUPPORTED in fake gh: api ${method} ${endpoint}`);
}

function run([command, ...rest]: string[]) {
  if (!state) throw new GhError('FAKE_GH_STATE is not set');
  switch (command) {
    case 'pr':
      return prCommand(rest);
    case 'api':
      return api(rest);
    case 'repo': {
      const opts = parse(rest.slice(1));
      if (rest[0] !== 'view') break;
      const [owner, name] = state.repo.split('/');
      return output(
        {
          nameWithOwner: state.repo,
          name,
          owner: login(owner ?? ''),
          url: repoUrl(),
          defaultBranchRef: { name: state.defaultBranch },
        },
        opts,
      );
    }
    case 'run': {
      const opts = parse(rest.slice(1));
      if (rest[0] !== 'view') break;
      const run = state.runs[opts.positional[0] ?? ''];
      if (!run)
        throw new GhError(
          `could not find any workflow run with ID ${opts.positional[0]}`,
        );
      if (opts.has('--log-failed', '--log')) {
        process.stdout.write(`${run.log}\n`);
        return;
      }
      if (opts.get('--json')) return output(run, opts);
      process.stdout.write(`${run.name} · ${run.conclusion}\n`);
      return;
    }
    case 'auth':
      if (rest[0] === 'status') {
        process.stdout.write(
          `github.com\n  ✓ Logged in to github.com account ${state.user} (fake)\n`,
        );
        return;
      }
      if (rest[0] === 'token') {
        process.stdout.write('fake-token\n');
        return;
      }
      break;
    case 'config':
      if (rest[0] === 'get') {
        process.stdout.write('https\n');
        return;
      }
      break;
    case '--version':
      process.stdout.write('gh version 2.99.0 (fake)\n');
      return;
  }
  throw new GhError(`UNSUPPORTED in fake gh: ${argv.join(' ')}`);
}

let exitCode = 0;
let stderr = '';
try {
  run(argv);
} catch (error) {
  exitCode = error instanceof GhError ? error.code : 1;
  stderr = error instanceof Error ? error.message : String(error);
  if (stderr) process.stderr.write(`${stderr}\n`);
}
if (logPath) {
  appendFileSync(
    logPath,
    `${JSON.stringify({ at: now(), argv, cwd: process.cwd(), exitCode, mutation, stderr: stderr.slice(0, 500) })}\n`,
  );
}
process.exit(exitCode);
