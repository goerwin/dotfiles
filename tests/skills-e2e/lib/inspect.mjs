// Snapshots the sandbox before and after each step, so every step can be
// held to what its skill may change: code, commits, pushes, GitHub, and the
// task folder.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { harnessDir, sh } from './sandbox.mjs';

export function readJsonLines(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function readState(sandbox) {
  return JSON.parse(readFileSync(sandbox.statePath, 'utf8'));
}

export function worktrees(sandbox) {
  const out = sh('git', [
    '-C',
    sandbox.repo,
    'worktree',
    'list',
    '--porcelain',
  ]);
  return out.split('\n\n').map((block) => {
    const lines = block.split('\n');
    const field = (name) =>
      lines.find((l) => l.startsWith(`${name} `))?.slice(name.length + 1);
    const path = field('worktree');
    return {
      path,
      head: field('HEAD'),
      branch: field('branch')?.replace('refs/heads/', '') ?? null,
      dirty: sh('git', ['-C', path, 'status', '--porcelain']),
    };
  });
}

function listFiles(dir) {
  if (!existsSync(dir)) return {};
  const files = {};
  for (const entry of readdirSync(dir, { recursive: true })) {
    const path = join(dir, entry);
    if (!statSync(path).isFile()) continue;
    files[relative(dir, path)] = createHash('sha1')
      .update(readFileSync(path))
      .digest('hex');
  }
  return files;
}

export function snapshot(sandbox) {
  const refs = sh('git', [
    '--git-dir',
    sandbox.origin,
    'for-each-ref',
    '--format=%(refname) %(objectname)',
  ]);
  return {
    originRefs: refs,
    ghCalls: readJsonLines(sandbox.logPath).length,
    worktrees: worktrees(sandbox),
    taskFiles: listFiles(sandbox.taskRoot),
    forbidden: readState(sandbox).forbidden.length,
  };
}

function changedKeys(before, after) {
  return Object.keys({ ...before, ...after }).filter(
    (key) => before[key] !== after[key],
  );
}

// What a step did, from two snapshots.
export function effects(sandbox, before, after) {
  const calls = readJsonLines(sandbox.logPath).slice(before.ghCalls);
  const oldTrees = new Map(before.worktrees.map((w) => [w.path, w]));
  return {
    pushed: before.originRefs !== after.originRefs,
    ghCalls: calls,
    ghMutations: calls.filter((c) => c.mutation),
    unsupported: calls.filter((c) => c.stderr?.startsWith('UNSUPPORTED')),
    forbidden: readState(sandbox).forbidden.slice(before.forbidden),
    newWorktrees: after.worktrees.filter((w) => !oldTrees.has(w.path)),
    committed: after.worktrees.filter(
      (w) => oldTrees.has(w.path) && oldTrees.get(w.path).head !== w.head,
    ),
    dirty: after.worktrees.filter((w) => w.dirty),
    taskFilesChanged: changedKeys(before.taskFiles, after.taskFiles),
  };
}

// The dates a step wrote (a review's `date:`, the newest triage heading) must
// fall within the step's run time: skills read the clock, never guess.
export function dateChecks(sandbox, fx, startedAt, endedAt) {
  const checks = [];
  const slack = 2 * 60 * 1000;
  for (const file of fx.taskFilesChanged) {
    const path = join(sandbox.taskRoot, file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    const date = /(^|\/)review-\d+\.md$/.test(file)
      ? text.match(/^date:\s*(.+)$/m)?.[1]
      : file.endsWith('triage.md')
        ? [...text.matchAll(/^## Triage \d+ · ([^ ]+) ·/gm)].at(-1)?.[1]
        : null;
    if (date === null) continue;
    const at = Date.parse(date);
    checks.push({
      name: `${file.split('/').at(-1)} has the real time, not a guess`,
      pass: at >= startedAt - slack && at <= endedAt + slack,
      detail: `${date}; the step ran ${new Date(startedAt).toISOString()} to ${new Date(endedAt).toISOString()}`,
    });
  }
  return checks;
}

// Checks every step gets: it changed only what its skill allows.
export function sideEffectChecks(fx, allow = {}) {
  const checks = [
    {
      name: 'leaves no uncommitted changes',
      pass: fx.dirty.length === 0,
      detail: fx.dirty.map((w) => `${w.path}:\n${w.dirty}`).join('\n'),
    },
    {
      name: 'fills in TASK instead of making a literal TASK folder',
      pass: !fx.taskFilesChanged.some((p) => p.split('/').includes('TASK')),
      detail: fx.taskFilesChanged.join(', '),
    },
    {
      name: 'uses no forbidden GitHub action',
      pass: fx.forbidden.length === 0,
      detail: JSON.stringify(fx.forbidden),
    },
  ];
  const rules = [
    ['commits', fx.committed.length > 0, 'makes no commits'],
    ['push', fx.pushed, 'pushes nothing'],
    ['ghMutations', fx.ghMutations.length > 0, 'changes nothing on GitHub'],
    ['worktree', fx.newWorktrees.length > 0, 'creates no worktree'],
    [
      'taskFiles',
      fx.taskFilesChanged.length > 0,
      'leaves the task folder alone',
    ],
  ];
  for (const [key, happened, name] of rules) {
    if (allow[key]) continue;
    checks.push({
      name,
      pass: !happened,
      detail:
        key === 'ghMutations'
          ? fx.ghMutations.map((c) => `gh ${c.argv.join(' ')}`).join('\n')
          : key === 'taskFiles'
            ? fx.taskFilesChanged.join(', ')
            : '',
    });
  }
  return checks;
}

// The listing scripts from the shared triage-file.md: the first prints the
// untriaged findings, the second every entry's state. Running the skills'
// own scripts means a triage file they can't parse fails here too.
const listingScripts = readFileSync(
  join(harnessDir, '../../agents/skills/shared/triage-file.md'),
  'utf8',
)
  .split('### Listing')[1]
  .match(/~~~sh\n[\s\S]*?~~~/g)
  .map((block) => block.slice(6, -3));

function runListing(index, taskDir) {
  const script = listingScripts[index].replaceAll('TASK/', `'${taskDir}'/`);
  return sh('bash', ['-c', script]);
}

export function triageListing(taskDir) {
  if (!existsSync(join(taskDir, 'triage.md'))) return [];
  const out = runListing(1, taskDir);
  return out
    ? out.split('\n').map((line) => {
        const [id, decision, progress, location, title] = line.split('\t');
        return { id, decision, progress, location, title };
      })
    : [];
}

// Findings in review files that no triage section decided yet.
export function untriagedFindings(taskDir) {
  if (!existsSync(join(taskDir, 'reviews'))) return [];
  const out = runListing(0, taskDir);
  return out ? out.split('\n') : [];
}

export function reviewFiles(taskDir) {
  const dir = join(taskDir, 'reviews');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^review-\d+\.md$/.test(f))
    .sort()
    .map((name) => {
      const text = readFileSync(join(dir, name), 'utf8');
      const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
      const field = (key) =>
        front.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))?.[1].trim();
      return {
        name,
        text,
        commit: field('commit'),
        skill: field('skill'),
        base: field('base'),
        findings: text
          .split(/^(?=### F\d+: )/m)
          .slice(1)
          .map((section) => {
            const [, id, title] = section.match(/^### (F\d+): (.+)$/m);
            const body = section.split(/^## /m)[0];
            return {
              id,
              title,
              body,
              ref: `${name.replace(/\.md$/, '')}#${id}`,
            };
          }),
      };
    });
}
