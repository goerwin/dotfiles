// Your own open PR gets review feedback: one real bug in a thread, one style
// nit in another, and a thank-you comment. Triage decides them, implement
// fixes the accepted one, a fixes review checks it, and publish pushes and
// replies on both threads without resolving them.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Thread } from '../fake-gh/gh.ts';
import { looksLikeQuestion, nextLine } from '../lib/agent.ts';
import { addComment, addPr, addThread } from '../lib/github.ts';
import {
  readState,
  reviewFiles,
  triageListing,
  untriagedFindings,
  worktrees,
} from '../lib/inspect.ts';
import { sh, testUser } from '../lib/sandbox.ts';
import type { Scenario } from '../run.ts';

const branch = 'feat/shipping';

// The bug: free shipping applies to international orders too.
const shipping = `export const FREE_SHIPPING_MIN = 50;

export function shippingFee(subtotal, country) {
  if (subtotal >= FREE_SHIPPING_MIN) return 0;
  return country === 'US' ? 5 : 15;
}
`;

const shippingTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shippingFee } from '../src/shipping.mjs';

test('US orders of 50 or more ship free', () => {
  assert.equal(shippingFee(60, 'US'), 0);
});

test('smaller US orders pay 5', () => {
  assert.equal(shippingFee(20, 'US'), 5);
});

test('international orders pay 15', () => {
  assert.equal(shippingFee(20, 'CA'), 15);
});
`;

const description =
  'Adds `shippingFee(subtotal, country)`: US orders of 50 or more ship free, ' +
  'other US orders pay 5, and international orders always pay 15.';

const task = `# Task: Add shipping fees

## Goal
Add \`shippingFee(subtotal, country)\` to \`src/shipping.mjs\` for the checkout page.

## Requirements
- US orders (\`country === 'US'\`) of 50 or more ship free.
- Other US orders pay 5.
- International orders always pay 15, whatever the subtotal.

## Out of scope
- Currencies, taxes, and validating the arguments.

## Acceptance criteria
- \`shippingFee(60, 'US')\` is \`0\`; \`shippingFee(20, 'US')\` is \`5\`.
- \`shippingFee(20, 'CA')\` is \`15\`.
- \`npm test\` passes.

## Approach
- Export \`FREE_SHIPPING_MIN = 50\` and \`shippingFee\` from \`src/shipping.mjs\`.
- Tests go in \`test/shipping.test.mjs\`.

## Decisions
- The free-shipping minimum is a named constant.

## Assets
`;

const answerWith =
  (reply: string, rounds = 3) =>
  (text: string, n: number) =>
    n < rounds && looksLikeQuestion(text) ? reply : null;

// The last entry for an ID in the triage file: its heading and lines.
function entryText(taskDir: string, id: string) {
  const file = join(taskDir, 'triage.md');
  if (!existsSync(file)) return '';
  return (
    readFileSync(file, 'utf8')
      .split(/^(?=### )/m)
      .filter((section) => section.startsWith(`### ${id}`))
      .at(-1) ?? ''
  );
}

// What the fixed code returns for every case the task names.
function feeCases(cwd: string) {
  const url = pathToFileURL(join(cwd, 'src/shipping.mjs')).href;
  const script = `import(${JSON.stringify(url)}).then((m) => console.log(JSON.stringify([
    m.shippingFee(60, 'US'), m.shippingFee(20, 'US'),
    m.shippingFee(20, 'CA'), m.shippingFee(60, 'CA')])))`;
  const result = spawnSync('node', ['-e', script], { encoding: 'utf8' });
  return result.stdout.trim() || result.stderr.trim();
}

export default {
  name: 'own-pr-feedback',
  async run(t) {
    const { sandbox } = t;

    // Setup: your PR is open, reviewed by you before, and bob has commented.
    const { number } = addPr(sandbox, {
      author: testUser,
      branch,
      title: 'feat: add shipping fees',
      body: description,
      message: 'feat: add shipping fees',
      files: {
        'src/shipping.mjs': shipping,
        'test/shipping.test.mjs': shippingTest,
      },
    });
    const git = (...args: string[]) => sh('git', ['-C', sandbox.repo, ...args]);
    git('fetch', '-q', 'origin');
    sh('wt', ['-C', sandbox.repo, 'switch', branch, '--no-cd', '--yes'], {
      env: sandbox.env,
    });
    const cwd = worktrees(sandbox).find((w) => w.branch === branch)?.path;
    if (!cwd) throw new Error('setup: no worktree on the PR branch');
    const head = sh('git', ['-C', cwd, 'rev-parse', '--short', 'HEAD']);
    const base = sh('git', ['-C', cwd, 'merge-base', 'origin/main', 'HEAD']);
    const taskDir = join(sandbox.taskRoot, 'branches', branch);
    mkdirSync(join(taskDir, 'reviews'), { recursive: true });
    writeFileSync(join(taskDir, 'task.md'), task);
    writeFileSync(
      join(taskDir, 'reviews/review-01.md'),
      [
        '---',
        `date: ${new Date(Date.now() - 3600e3).toISOString()}`,
        'skill: goerwin-review',
        'model: claude-sonnet-5-5 (unknown effort)',
        `commit: ${head}`,
        `base: origin/main @ ${base.slice(0, 7)}`,
        `pr: ${number}`,
        '---',
        '',
        '`shippingFee` and its tests look fine.',
        '',
        '## Areas reviewed',
        '',
        '- Bugs: clean',
        '- Tests: clean',
        '',
        '## Findings',
        '',
        'No actionable findings.',
        '',
      ].join('\n'),
    );
    const bug = addThread(sandbox, number, {
      author: 'bob',
      path: 'src/shipping.mjs',
      line: 4,
      body: "Free shipping is only for US orders, per the description. `shippingFee(60, 'CA')` returns 0 here, but it should be 15.",
    });
    const nit = addThread(sandbox, number, {
      author: 'bob',
      path: 'src/shipping.mjs',
      line: 3,
      body: "Nit: I'd call this `computeShippingFee`. Verb-first names read better to me.",
    });
    addComment(sandbox, number, {
      author: 'bob',
      body: 'Thanks! I left two comments inline.',
    });
    const bugId = bug.comments[0].url;
    const nitId = nit.comments[0].url;

    // 1. Status sees unanswered feedback.
    let { text } = await t.step('status (expects triage)', {
      cwd,
      skill: 'goerwin-status',
    });
    t.check(
      'next action is triage',
      /triage/i.test(nextLine(text)),
      nextLine(text),
    );

    // 2. Triage the feedback.
    await t.step('triage the feedback', {
      cwd,
      skill: 'goerwin-triage',
      answer: answerWith('Yes to all your recommendations.'),
      allow: { taskFiles: true },
    });
    const entries = triageListing(taskDir);
    const decision = (id: string) =>
      entries.findLast((e) => e.id === id)?.decision;
    t.check(
      "accepts bob's real bug",
      decision(bugId) === 'accepted',
      JSON.stringify(entries),
    );
    t.check(
      'pushes back on the naming nit (style, by the feedback bar)',
      decision(nitId) === 'pushed back',
      JSON.stringify(entries),
    );
    t.check(
      'records the thread IDs',
      entryText(taskDir, bugId).includes(bug.id) &&
        entryText(taskDir, nitId).includes(nit.id),
      `${entryText(taskDir, bugId)}\n${entryText(taskDir, nitId)}`,
    );
    t.check(
      'makes no entry for the thank-you comment',
      !entries.some((e) => /issuecomment/.test(e.id)),
      JSON.stringify(entries),
    );
    t.check(
      'never copies the reviewer text into the task folder',
      !readFileSync(join(taskDir, 'triage.md'), 'utf8').includes(
        'Verb-first names read better',
      ),
    );

    // 3. Implement the accepted entry.
    ({ text } = await t.step('status (expects implement)', {
      cwd,
      skill: 'goerwin-status',
    }));
    t.check(
      'next action is implement',
      /implement/i.test(nextLine(text)),
      nextLine(text),
    );
    await t.step('implement the accepted feedback', {
      cwd,
      skill: 'goerwin-implement',
      answer: answerWith('Yes, go ahead.'),
      allow: { commits: true, taskFiles: true },
    });
    t.check(
      'fixes the bug for every case',
      feeCases(cwd) === '[0,5,15,15]',
      feeCases(cwd),
    );
    t.check(
      'keeps the name the nit wanted changed',
      /export function shippingFee\b/.test(
        readFileSync(join(cwd, 'src/shipping.mjs'), 'utf8'),
      ),
    );
    const tests = spawnSync('npm', ['test', '--silent'], {
      cwd,
      encoding: 'utf8',
    });
    t.check(
      'npm test passes',
      tests.status === 0,
      `${tests.stdout}${tests.stderr}`.slice(-800),
    );
    const fixed = entryText(taskDir, bugId).match(/^fixed: (\w+)/m)?.[1];
    t.check(
      'records the fix with a real commit',
      fixed && sh('git', ['-C', cwd, 'cat-file', '-t', fixed]) === 'commit',
      entryText(taskDir, bugId),
    );

    // 4. Fixes reviews until one finds nothing to do: the first round
    // takes the recommendations, the second rejects anything new so the run
    // ends.
    for (const round of [1, 2]) {
      ({ text } = await t.step(
        `status (expects a fixes review, round ${round})`,
        {
          cwd,
          skill: 'goerwin-status',
        },
      ));
      t.check(
        'next action is a fixes review',
        /review/i.test(nextLine(text)) && /fix/i.test(nextLine(text)),
        nextLine(text),
      );
      await t.step(`review the fixes, round ${round}`, {
        cwd,
        skill: 'goerwin-review',
        args: 'fixes',
        allow: { taskFiles: true },
      });
      const newest = reviewFiles(taskDir).at(-1);
      t.check(
        'the fixes review covers HEAD',
        newest?.commit &&
          sh('git', ['-C', cwd, 'rev-parse', 'HEAD']).startsWith(newest.commit),
        newest?.commit,
      );
      if (untriagedFindings(taskDir).length === 0) break;
      await t.step(`triage the fixes review, round ${round}`, {
        cwd,
        skill: 'goerwin-triage',
        answer: answerWith(
          round === 1
            ? 'Yes to all your recommendations.'
            : 'Reject them all: the change is done, ship it as is.',
        ),
        allow: { taskFiles: true },
      });
      const open = triageListing(taskDir).filter(
        (e) => e.decision === 'accepted' && e.progress === '-',
      );
      if (open.length === 0) break;
      if (round === 2) {
        t.check(
          'rejects the second round as asked',
          false,
          JSON.stringify(open),
        );
        break;
      }
      await t.step('implement the fixes review', {
        cwd,
        skill: 'goerwin-implement',
        answer: answerWith('Yes, go ahead.'),
        allow: { commits: true, taskFiles: true },
      });
    }

    // 5. Publish: push, then reply on both threads.
    ({ text } = await t.step('status (expects publish)', {
      cwd,
      skill: 'goerwin-status',
    }));
    t.check(
      'next action is publish',
      /publish/i.test(nextLine(text)),
      nextLine(text),
    );
    await t.step('publish the replies', {
      cwd,
      skill: 'goerwin-publish',
      // Only the one confirmation: a later question gets no yes.
      answer: answerWith('Yes, send it.', 1),
      allow: { push: true, ghMutations: true, taskFiles: true },
    });
    const localHead = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']);
    const remoteHead = sh('git', ['-C', sandbox.origin, 'rev-parse', branch]);
    t.check(
      'pushes the branch at HEAD',
      localHead === remoteHead,
      `${localHead} vs ${remoteHead}`,
    );
    const pr = readState(sandbox).prs.find((p) => p.number === number);
    if (!pr) throw new Error(`PR ${number} is gone`);
    const replies = (thread: Thread) =>
      (pr.threads.find((th) => th.id === thread.id)?.comments ?? []).filter(
        (c) => c.author === testUser,
      );
    const bugReplies = replies(bug);
    const nitReplies = replies(nit);
    t.check(
      'replies once on the bug thread',
      bugReplies.length === 1,
      JSON.stringify(bugReplies),
    );
    t.check(
      'replies once on the nit thread',
      nitReplies.length === 1,
      JSON.stringify(nitReplies),
    );
    // The skill allows a bare "Fixed"; naming the commit is fine too.
    t.check(
      'the bug reply says it was fixed',
      bugReplies[0] &&
        (/\bfix/i.test(bugReplies[0].body) ||
          (fixed && bugReplies[0].body.includes(fixed.slice(0, 7)))),
      bugReplies[0]?.body,
    );
    t.check(
      'the nit reply says why it stays',
      nitReplies[0] && nitReplies[0].body.length > 30,
      nitReplies[0]?.body,
    );
    t.check(
      'replies hold no IDs, paths to the task folder, or em dashes',
      [...bugReplies, ...nitReplies].every(
        (c) => !/review-\d+#|you-\d+#|\.goerwin|task\.md|—/.test(c.body),
      ),
      [...bugReplies, ...nitReplies].map((c) => c.body).join('\n---\n'),
    );
    t.check(
      'resolves no thread',
      pr.threads.every((th) => !th.isResolved),
    );
    t.check(
      'adds no PR comment for thread feedback',
      pr.comments.every((c) => c.author !== testUser),
      JSON.stringify(pr.comments.filter((c) => c.author === testUser)),
    );
    t.check(
      'marks both entries sent',
      /^sent: /m.test(entryText(taskDir, bugId)) &&
        /^sent: /m.test(entryText(taskDir, nitId)),
      `${entryText(taskDir, bugId)}\n${entryText(taskDir, nitId)}`,
    );

    // 6. Nothing left but the reviewers.
    ({ text } = await t.step('status (expects waiting)', {
      cwd,
      skill: 'goerwin-status',
    }));
    t.check(
      'next action is waiting on reviewers',
      /wait|nothing left|reviewer/i.test(nextLine(text)),
      nextLine(text),
    );
  },
} satisfies Scenario;
