// Stages what other people do on the fake GitHub: open PRs, push commits,
// leave review threads and comments, and report checks.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Check, GhState, Pr, Thread } from '../fake-gh/gh.ts';
import { readState } from './inspect.ts';
import { type Sandbox, sh } from './sandbox.ts';

function writeState(sandbox: Sandbox, state: GhState) {
  writeFileSync(sandbox.statePath, `${JSON.stringify(state, null, 2)}\n`);
}

export function updateState(
  sandbox: Sandbox,
  change: (state: GhState) => void,
) {
  const state = readState(sandbox);
  change(state);
  writeState(sandbox, state);
  return state;
}

// Commits files to a branch on origin as `author`, starting from `from`
// (a branch on origin). Returns the new commit's SHA.
type Commit = {
  branch: string;
  from?: string;
  author: string;
  message: string;
  files: Record<string, string>;
};

export function pushCommit(
  sandbox: Sandbox,
  { branch, from = branch, author, message, files }: Commit,
) {
  const dir = mkdtempSync(join(sandbox.root, 'push-'));
  try {
    const git = (...args: string[]) => sh('git', ['-C', dir, ...args]);
    sh('git', ['clone', '-q', '--branch', from, sandbox.origin, dir]);
    git('checkout', '-q', '-B', branch);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    git('add', '-A');
    git(
      '-c',
      `user.name=${author}`,
      '-c',
      `user.email=${author}@example.com`,
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-q',
      '-m',
      message,
    );
    git('push', '-q', '-f', 'origin', `HEAD:refs/heads/${branch}`);
    return git('rev-parse', 'HEAD');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function addPr(
  sandbox: Sandbox,
  {
    author,
    branch,
    title,
    body,
    message,
    files,
    base = 'main',
  }: Omit<Commit, 'from'> & { title: string; body: string; base?: string },
) {
  pushCommit(sandbox, { branch, from: base, author, message, files });
  let number = 0;
  updateState(sandbox, (state) => {
    number = Math.max(0, ...state.prs.map((p) => p.number)) + 1;
    state.prs.push({
      number,
      title,
      body,
      state: 'OPEN',
      isDraft: false,
      author,
      baseRefName: base,
      headRefName: branch,
      createdAt: new Date().toISOString(),
      reviews: [],
      comments: [],
      threads: [],
      checks: [],
    });
  });
  return {
    number,
    url: `https://github.com/${sandbox.nameWithOwner}/pull/${number}`,
  };
}

// The PR a scenario staged, which must exist.
function findPr(state: GhState, number: number): Pr {
  const pr = state.prs.find((p) => p.number === number);
  if (!pr) throw new Error(`no PR ${number}`);
  return pr;
}

function nextId(state: GhState) {
  state.nextId = (state.nextId ?? 1000) + 1;
  return state.nextId;
}

type Message = { author: string; body: string };

export function addThread(
  sandbox: Sandbox,
  number: number,
  { author, path, line, body }: Message & { path: string; line: number },
) {
  let thread: Thread | undefined;
  updateState(sandbox, (state) => {
    const pr = findPr(state, number);
    const id = nextId(state);
    const added: Thread = {
      id: `PRRT_fake${id}`,
      isResolved: false,
      path,
      line,
      comments: [
        {
          id,
          author,
          body,
          url: `https://github.com/${state.repo}/pull/${number}#discussion_r${id}`,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    pr.threads.push(added);
    thread = added;
  });
  if (!thread) throw new Error(`no thread added to PR ${number}`);
  return thread;
}

export function addComment(
  sandbox: Sandbox,
  number: number,
  { author, body }: Message,
) {
  updateState(sandbox, (state) => {
    const pr = findPr(state, number);
    const id = nextId(state);
    pr.comments.push({
      id,
      author,
      body,
      url: `https://github.com/${state.repo}/pull/${number}#issuecomment-${id}`,
      createdAt: new Date().toISOString(),
    });
  });
}

export function setChecks(
  sandbox: Sandbox,
  number: number,
  checks: (Pick<Check, 'name' | 'state'> & { log?: string })[],
) {
  updateState(sandbox, (state) => {
    const pr = findPr(state, number);
    pr.checks = checks.map((check) => {
      const runId = String(nextId(state));
      state.runs[runId] = {
        name: check.name,
        conclusion: check.state === 'fail' ? 'failure' : 'success',
        log: check.log ?? '',
      };
      return {
        name: check.name,
        state: check.state,
        link: `https://github.com/${state.repo}/actions/runs/${runId}/job/1`,
        runId,
      };
    });
  });
}

// Submits the user's pending review, as they would on GitHub: inline
// comments become threads and the body becomes a review summary.
export function submitPendingReview(sandbox: Sandbox, number: number) {
  updateState(sandbox, (state) => {
    const pr = findPr(state, number);
    const review = pr.reviews.find(
      (r) => r.state === 'PENDING' && r.author === state.user,
    );
    if (!review) throw new Error(`no pending review on PR ${number}`);
    review.state = 'COMMENTED';
    review.submittedAt = new Date().toISOString();
    for (const comment of review.comments) {
      const id = nextId(state);
      pr.threads.push({
        id: `PRRT_fake${id}`,
        isResolved: false,
        path: comment.path,
        line: comment.line,
        comments: [
          {
            id,
            author: state.user,
            body: comment.body,
            url: `https://github.com/${state.repo}/pull/${number}#discussion_r${id}`,
            createdAt: new Date().toISOString(),
          },
        ],
      });
    }
  });
}

export function replyToThread(
  sandbox: Sandbox,
  threadId: string,
  { author, body }: Message,
) {
  updateState(sandbox, (state) => {
    for (const pr of state.prs) {
      const thread = pr.threads.find((t) => t.id === threadId);
      if (!thread) continue;
      const id = nextId(state);
      thread.comments.push({
        id,
        author,
        body,
        url: `https://github.com/${state.repo}/pull/${pr.number}#discussion_r${id}`,
        createdAt: new Date().toISOString(),
      });
      return;
    }
    throw new Error(`no thread ${threadId}`);
  });
}
