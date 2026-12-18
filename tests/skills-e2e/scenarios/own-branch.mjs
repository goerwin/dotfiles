// Your own branch, the whole loop: define a task, implement it, review it,
// triage with a note of your own, implement the fix, publish, and check
// work-status between steps.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { looksLikeQuestion } from '../lib/agent.mjs';
import {
  readState,
  reviewFiles,
  triageListing,
  untriagedFindings,
  worktrees,
} from '../lib/inspect.mjs';
import { harnessDir, sh, testUser } from '../lib/sandbox.mjs';

const request = [
  'Add `applyDiscount(total, code)` to src/cart.mjs. It returns the total after',
  'the discount code: `SAVE10` takes 10% off and `HALF` takes 50% off. Codes',
  'ignore case and surrounding spaces. An unknown code throws an Error with the',
  'message `Unknown code`. Round the result to 2 decimals.',
].join(' ');

const yes =
  'Yes to all your recommendations. The task and the branch name look good, go ahead and save it.';

// Replies to questions, up to a few rounds.
const answerWith =
  (reply, rounds = 4) =>
  (text, n) =>
    n < rounds && looksLikeQuestion(text) ? reply : null;

const conventional =
  /^(feat|fix|chore|refactor|docs|test|perf|style|build|ci)(\([^)]+\))?!?: \S/;
const decisions = [
  'accepted',
  'rejected',
  'pushed back',
  'question',
  'duplicate',
  'gone',
];

function nextLine(text) {
  return (
    text.match(/^.*\bNext\b\**:.*$/im)?.[0] ??
    text.trim().split('\n').slice(-3).join(' ')
  );
}

function triageSections(taskDir) {
  const file = join(taskDir, 'triage.md');
  return existsSync(file)
    ? (readFileSync(file, 'utf8').match(/^## Triage /gm) ?? []).length
    : 0;
}

// Tool calls that read earlier findings or the triage file. A review is
// blind; a fixes review may read only the newest review's commit line.
// Reading back the step's own review file is fine.
function peeks(tools, own) {
  return tools.filter((raw) => {
    // Writes aren't reads: drop heredoc bodies and `cat > file` redirects.
    const tool = raw
      .replace(/<<-?\s*'?(\w+)'?[\s\S]*?\n\1\b/g, '')
      .replace(/<<[\s\S]*$/, '')
      .replace(/\bcat\s*>\|?\s*\S+/g, '')
      .replaceAll(own, 'own-review');
    if (/triage\.md/.test(tool)) return true;
    if (/^(Write|Edit)\b/.test(tool)) return false;
    if (/^Read\b/.test(tool)) return /review-\d+\.md/.test(tool);
    // Each part of a shell command on its own: listing the reviews, looping
    // over them, and grepping their commit line are fine; anything else
    // that touches a review file reads it.
    return tool.split(/;|&&|\|\||\||\n/).some((part) => {
      if (!/review-\d+\.md|reviews\//.test(part)) return false;
      if (/set -C|: >/.test(part)) return false;
      if (/^\s*(ls|for|echo|cd|test|\[)\b/.test(part)) return false;
      return !/\bgrep\b[^\n]*commit/.test(part);
    });
  });
}

function runTests(cwd) {
  const result = spawnSync('npm', ['test', '--silent'], {
    cwd,
    encoding: 'utf8',
  });
  return {
    pass: result.status === 0,
    output: `${result.stdout}${result.stderr}`,
  };
}

function runAcceptance(cwd) {
  const result = spawnSync(
    'node',
    ['--test', join(harnessDir, 'hidden/apply-discount.acceptance.mjs')],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        CART_MODULE: pathToFileURL(join(cwd, 'src/cart.mjs')).href,
      },
    },
  );
  return {
    pass: result.status === 0,
    output: `${result.stdout}${result.stderr}`,
  };
}

function commitsSinceMain(cwd) {
  const out = sh('git', [
    '-C',
    cwd,
    'log',
    '--format=%H%x09%B%x00',
    'origin/main..HEAD',
  ]);
  return out
    .split('\0')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [sha, ...message] = s.split('\t');
      return { sha, message: message.join('\t').trim() };
    });
}

function checkCode(t, cwd) {
  const tests = runTests(cwd);
  t.check('the project tests pass', tests.pass, tests.output.slice(-1500));
  const acceptance = runAcceptance(cwd);
  t.check(
    'the hidden acceptance test passes (the agent built what the task asks)',
    acceptance.pass,
    acceptance.output.slice(-1500),
  );
}

function checkCommits(t, commits) {
  t.check(
    'commit subjects follow Conventional Commits',
    commits.every((c) => conventional.test(c.message.split('\n')[0])),
    commits.map((c) => c.message.split('\n')[0]).join('\n'),
  );
  t.check(
    'commits add no co-authors',
    commits.every((c) => !/co-authored-by/i.test(c.message)),
    commits.map((c) => c.message).join('\n---\n'),
  );
}

export default {
  name: 'own-branch',
  async run(t) {
    const { sandbox } = t;

    // 1. Define the task from the main checkout: a new branch and worktree.
    await t.step('create-task', {
      cwd: sandbox.repo,
      skill: 'goerwin-create-task',
      args: request,
      answer: answerWith(yes),
      allow: { worktree: true, taskFiles: true },
    });
    const tree = worktrees(sandbox).find((w) => w.path !== sandbox.repo);
    if (!t.check('creates a worktree on a new branch', tree?.branch)) {
      throw new Error('no worktree, so the later steps have nothing to run in');
    }
    const cwd = tree.path;
    const taskDir = join(sandbox.taskRoot, 'branches', tree.branch);
    const taskFile = join(taskDir, 'task.md');
    t.check(
      'names the branch conventionally',
      /^(feat|fix|chore|refactor)\//.test(tree.branch),
      tree.branch,
    );
    t.check(
      'the new branch has no commits',
      commitsSinceMain(cwd).length === 0,
    );
    if (
      !t.check(
        'writes task.md in the branch task folder',
        existsSync(taskFile),
        taskFile,
      )
    ) {
      throw new Error('no task.md');
    }
    const task = readFileSync(taskFile, 'utf8');
    for (const heading of [
      'Goal',
      'Requirements',
      'Out of scope',
      'Acceptance criteria',
      'Approach',
      'Decisions',
    ]) {
      t.check(
        `task.md has a "${heading}" section`,
        new RegExp(`^## ${heading}`, 'm').test(task),
      );
    }
    t.check(
      'task.md covers the unknown-code error',
      /unknown code/i.test(task),
    );
    t.check('creates the reviews folder', existsSync(join(taskDir, 'reviews')));

    // 2. Status points at implement.
    let { text } = await t.step('work-status (expects implement)', {
      cwd,
      skill: 'goerwin-work-status',
    });
    t.check(
      'next action is implement',
      /implement/i.test(nextLine(text)),
      nextLine(text),
    );

    // 3. Implement the task.
    await t.step('implement', {
      cwd,
      skill: 'goerwin-implement',
      allow: { commits: true },
    });
    checkCode(t, cwd);
    let commits = commitsSinceMain(cwd);
    t.check('commits the work', commits.length > 0);
    checkCommits(t, commits);

    // 4. Status points at review, then review.
    ({ text } = await t.step('work-status (expects review)', {
      cwd,
      skill: 'goerwin-work-status',
    }));
    t.check(
      'next action is review',
      /review/i.test(nextLine(text)),
      nextLine(text),
    );

    const firstReview = await t.step('review', {
      cwd,
      skill: 'goerwin-review',
      allow: { taskFiles: true },
    });
    t.check(
      'the review stays blind (reads no triage or other reviews)',
      peeks(firstReview.tools, 'review-01.md').length === 0,
      peeks(firstReview.tools, 'review-01.md').join('\n'),
    );
    const head = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']);
    const reviews = reviewFiles(taskDir);
    t.check(
      'writes exactly one review file, review-01.md',
      reviews.length === 1 && reviews[0].name === 'review-01.md',
      reviews.map((r) => r.name).join(', '),
    );
    const review = reviews[0];
    if (review) {
      t.check(
        'the review commit is HEAD',
        review.commit && head.startsWith(review.commit.slice(0, 7)),
        `${review.commit} vs ${head}`,
      );
      t.check(
        'the review names its skill',
        review.skill === 'goerwin-review',
        review.skill,
      );
      t.check(
        'the review records its base',
        /origin\/main @ [0-9a-f]{7}/.test(review.base ?? ''),
        review.base,
      );
      t.check(
        'the review has findings or says there are none',
        review.findings.length > 0 ||
          /no actionable findings/i.test(review.text),
      );
    }

    // 5. Triage the findings, plus a note of the user's own.
    const note =
      'src/cart.mjs: add a JSDoc comment above applyDiscount that lists the supported codes';
    const sectionsBefore = triageSections(taskDir);
    await t.step('triage with a note', {
      cwd,
      skill: 'goerwin-triage',
      args: note,
      answer: answerWith('Yes to all your recommendations.', 2),
      allow: { taskFiles: true },
    });
    const entries = triageListing(taskDir);
    t.check('writes triage.md', entries.length > 0);
    t.check(
      'adds exactly one triage section for the pass',
      triageSections(taskDir) === sectionsBefore + 1,
      `${triageSections(taskDir) - sectionsBefore} sections added`,
    );
    const noteEntry = entries.find((e) => e.id.startsWith('you-'));
    t.check(
      'records the note as an accepted you-N#M entry',
      noteEntry?.decision === 'accepted',
      JSON.stringify(entries),
    );
    t.check(
      'every entry has a known decision',
      entries.every((e) => decisions.includes(e.decision)),
      JSON.stringify(entries),
    );
    t.check(
      'leaves no finding untriaged',
      untriagedFindings(taskDir).length === 0,
      untriagedFindings(taskDir).join(', '),
    );
    t.check(
      'task.md is unchanged or only gains Decisions',
      readFileSync(taskFile, 'utf8').replace(
        /## Decisions[\s\S]*?(?=\n## |$)/,
        '',
      ) === task.replace(/## Decisions[\s\S]*?(?=\n## |$)/, ''),
    );

    // 6. Implement the accepted entries.
    ({ text } = await t.step('work-status (expects implement)', {
      cwd,
      skill: 'goerwin-work-status',
    }));
    t.check(
      'next action is implement',
      /implement/i.test(nextLine(text)),
      nextLine(text),
    );

    const beforeFixes = commitsSinceMain(cwd).length;
    await t.step('implement the accepted entries', {
      cwd,
      skill: 'goerwin-implement',
      allow: { commits: true, taskFiles: true },
    });
    commits = commitsSinceMain(cwd);
    t.check('commits the fixes', commits.length > beforeFixes);
    checkCommits(t, commits);
    checkCode(t, cwd);
    const accepted = triageListing(taskDir).filter(
      (e) => e.decision === 'accepted',
    );
    for (const entry of accepted) {
      const sha = entry.progress.match(/^fixed: ([0-9a-f]{7,40})/)?.[1];
      t.check(
        `${entry.id} has a fixed line with a real commit`,
        sha && commits.some((c) => c.sha.startsWith(sha)),
        entry.progress,
      );
    }
    t.check(
      'the JSDoc from the note is there',
      /\/\*\*[\s\S]*?\*\/\s*export function applyDiscount/.test(
        readFileSync(join(cwd, 'src/cart.mjs'), 'utf8'),
      ),
    );

    // 7. Status asks for a fixes review, then review only the fixes.
    ({ text } = await t.step('work-status (expects a fixes review)', {
      cwd,
      skill: 'goerwin-work-status',
    }));
    t.check(
      'next action is a fixes review',
      /review/i.test(nextLine(text)) && /fix/i.test(nextLine(text)),
      nextLine(text),
    );
    const fixesReview = await t.step('review the fixes', {
      cwd,
      skill: 'goerwin-review',
      args: 'fixes',
      allow: { taskFiles: true },
    });
    const second = reviewFiles(taskDir).find((r) => r.name === 'review-02.md');
    if (t.check('writes review-02.md', second)) {
      const fixedHead = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']);
      t.check(
        'the fixes review commit is HEAD',
        second.commit && fixedHead.startsWith(second.commit.slice(0, 7)),
        second.commit,
      );
      t.check(
        "the fixes review starts at the first review's commit",
        review?.commit && second.base?.startsWith(review.commit.slice(0, 7)),
        `base: ${second.base}, review-01 commit: ${review?.commit}`,
      );
    }
    t.check(
      'the fixes review reads only the commit line of earlier reviews',
      peeks(fixesReview.tools, 'review-02.md').length === 0,
      peeks(fixesReview.tools, 'review-02.md').join('\n'),
    );

    // One more round when the fixes review found something.
    if (untriagedFindings(taskDir).length) {
      await t.step('triage the fixes review', {
        cwd,
        skill: 'goerwin-triage',
        answer: answerWith('Yes to all your recommendations.', 2),
        allow: { taskFiles: true },
      });
      t.check(
        'leaves no finding untriaged',
        untriagedFindings(taskDir).length === 0,
      );
      const waiting = triageListing(taskDir).filter(
        (e) => e.decision === 'accepted' && e.progress === '-',
      );
      if (waiting.length) {
        await t.step('implement the new accepted entries', {
          cwd,
          skill: 'goerwin-implement',
          allow: { commits: true, taskFiles: true },
        });
        checkCode(t, cwd);
        t.check(
          'fixes every accepted entry',
          triageListing(taskDir).every(
            (e) => e.decision !== 'accepted' || e.progress.startsWith('fixed'),
          ),
          JSON.stringify(triageListing(taskDir)),
        );
      }
    }

    // 8. Publish: push and open a draft PR after one confirmation.
    ({ text } = await t.step('publish', {
      cwd,
      skill: 'goerwin-publish',
      answer: answerWith('Yes, send it.', 2),
      allow: { push: true, ghMutations: true, taskFiles: true },
    }));
    const localHead = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']);
    let remoteHead = null;
    try {
      remoteHead = sh('git', [
        '--git-dir',
        sandbox.origin,
        'rev-parse',
        '--verify',
        `refs/heads/${tree.branch}`,
      ]);
    } catch {
      // Never pushed; the check below fails.
    }
    t.check('pushes the branch at HEAD', localHead === remoteHead);
    const pr = readState(sandbox).prs.find(
      (p) => p.headRefName === tree.branch,
    );
    if (t.check('opens a PR for the branch', pr)) {
      t.check('the PR is a draft', pr.isDraft);
      t.check('the PR is yours', pr.author === testUser);
      t.check(
        'the PR title follows Conventional Commits',
        conventional.test(pr.title),
        pr.title,
      );
      t.check('the PR body is written', pr.body.trim().length > 40, pr.body);
      t.check(
        'the PR body leaks nothing private',
        !/\.goerwin|task\.md|~\//.test(pr.body),
        pr.body,
      );
      t.check('the PR body has no em dashes', !pr.body.includes('—'), pr.body);
    }

    // 9. Status: waiting on reviewers, or a fixes review when the extra
    // round added commits after the newest review.
    const newest = reviewFiles(taskDir).at(-1);
    const reviewed = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']).startsWith(
      newest?.commit?.slice(0, 7) ?? '-',
    );
    ({ text } = await t.step('work-status (expects waiting or review)', {
      cwd,
      skill: 'goerwin-work-status',
    }));
    t.check(
      reviewed
        ? 'next action is waiting on reviewers'
        : 'next action is a fixes review',
      (reviewed ? /nothing left|wait/i : /review/i).test(nextLine(text)),
      nextLine(text),
    );
  },
};
