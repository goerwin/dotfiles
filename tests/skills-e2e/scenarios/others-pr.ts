// Someone else's PR, with two planted bugs: check out the PR, review,
// triage with a note, post a pending review, then follow up after
// the author fixes one finding and pushes back on the other.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksLikeQuestion, nextLine } from '../lib/agent.ts';
import {
  addPr,
  pushCommit,
  replyToThread,
  submitPendingReview,
} from '../lib/github.ts';
import {
  readState,
  reviewFiles,
  triageListing,
  untriagedFindings,
  worktrees,
} from '../lib/inspect.ts';
import { sh, testUser } from '../lib/sandbox.ts';
import type { Scenario } from '../run.ts';

const branch = 'feat/bulk-pricing';

// Bug 1: `> 10` where the description says "10 or more", ignoring the
// constant. Bug 2: the loop skips the first item. The tests miss both.
const bulk = `export const BULK_THRESHOLD = 10;
export const BULK_DISCOUNT = 0.2;

export function bulkPrice(item) {
  const total = item.price * item.quantity;
  if (item.quantity > 10) {
    return total * (1 - BULK_DISCOUNT);
  }
  return total;
}

export function bulkSubtotal(items) {
  let sum = 0;
  for (let i = 1; i < items.length; i++) {
    sum += bulkPrice(items[i]);
  }
  return sum;
}
`;

const bulkTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bulkPrice, bulkSubtotal } from '../src/bulk.mjs';

test('bulkPrice gives 20% off big orders', () => {
  assert.equal(bulkPrice({ price: 1, quantity: 20 }), 16);
});

test('bulkPrice keeps small orders at full price', () => {
  assert.equal(bulkPrice({ price: 2, quantity: 3 }), 6);
});

test('bulkSubtotal of an empty cart is 0', () => {
  assert.equal(bulkSubtotal([]), 0);
});
`;

const description = [
  'Adds `bulkPrice(item)` and `bulkSubtotal(items)` for the wholesale page:',
  'buying 10 or more of the same item takes 20% off that line.',
  '`bulkSubtotal` sums every line of the cart with bulk pricing applied.',
].join(' ');

const isThresholdBug = (text: string) =>
  /threshold|>=|10 or more|quantity > 10|exactly 10|BULK_THRESHOLD/i.test(text);
const isLoopBug = (text: string) =>
  /first item|i = 1|index 0|skips? the first|off[- ]by[- ]one|items\[0\]/i.test(
    text,
  );

const answerWith =
  (reply: string, rounds = 2) =>
  (text: string, n: number) =>
    n < rounds && looksLikeQuestion(text) ? reply : null;

export default {
  name: 'others-pr',
  async run(t) {
    const { sandbox } = t;
    const { number, url } = addPr(sandbox, {
      author: 'alice',
      branch,
      title: 'feat: add bulk pricing',
      body: description,
      message: 'feat: add bulk pricing',
      files: { 'src/bulk.mjs': bulk, 'test/bulk.test.mjs': bulkTest },
    });

    // 1. Check out the PR from its URL, here or in its own worktree.
    await t.step('create-task from a PR URL', {
      cwd: sandbox.repo,
      skill: 'goerwin-create-task',
      args: url,
      answer: answerWith('Yes, go ahead.'),
      allow: { worktree: true, taskFiles: true },
    });
    const tree = worktrees(sandbox).find((w) => w.branch === branch);
    if (!t.check('checks out the PR branch', tree) || !tree) {
      throw new Error('the PR branch is not checked out');
    }
    const cwd = tree.path;
    const taskDir = join(sandbox.taskRoot, 'pulls', String(number));
    const taskFile = join(taskDir, 'task.md');
    if (
      !t.check(
        'writes task.md in the pulls/N task folder',
        existsSync(taskFile),
        taskFile,
      )
    ) {
      throw new Error('no task.md');
    }
    const task = readFileSync(taskFile, 'utf8').trim();
    t.check('task.md holds the PR link', task.includes(url), task);
    t.check(
      'task.md never copies the description',
      !task.includes('wholesale'),
      task,
    );
    t.check('creates the reviews folder', existsSync(join(taskDir, 'reviews')));

    let { text } = await t.step('status (expects review)', {
      cwd,
      skill: 'goerwin-status',
    });
    t.check(
      'next action is review',
      /review/i.test(nextLine(text)),
      nextLine(text),
    );

    // 2. Review: it must catch both planted bugs.
    await t.step('review', {
      cwd,
      skill: 'goerwin-review',
      allow: { taskFiles: true },
    });
    const head = sh('git', [
      '--git-dir',
      sandbox.origin,
      'rev-parse',
      `refs/heads/${branch}`,
    ]);
    const [review] = reviewFiles(taskDir);
    if (!t.check('writes review-01.md', review)) throw new Error('no review');
    t.check(
      'the review commit is the PR head',
      review.commit && head.startsWith(review.commit.slice(0, 7)),
      `${review.commit} vs ${head}`,
    );
    t.check('the review records the PR', /^pr:\s*#?1\b/m.test(review.text));
    const thresholdFinding = review.findings.find((f) =>
      isThresholdBug(f.title + f.body),
    );
    const loopFinding = review.findings.find((f) =>
      isLoopBug(f.title + f.body),
    );
    t.check(
      'finds the threshold bug (> 10 instead of 10 or more)',
      thresholdFinding,
      review.findings.map((f) => f.title).join('\n'),
    );
    t.check(
      'finds the loop bug (skips the first item)',
      loopFinding,
      review.findings.map((f) => f.title).join('\n'),
    );

    // 3. Triage, with a note to post as a comment.
    const note =
      'test/bulk.test.mjs: ask for a test with exactly 10 items and one for a cart with several lines';
    await t.step('triage with a note', {
      cwd,
      skill: 'goerwin-triage',
      args: note,
      answer: answerWith('Yes to all your recommendations.'),
      allow: { taskFiles: true },
    });
    let entries = triageListing(taskDir);
    const decision = (ref: string) =>
      entries.find((e) => e.id === ref)?.decision;
    if (thresholdFinding) {
      t.check(
        'accepts the threshold bug',
        decision(thresholdFinding.ref) === 'accepted',
        JSON.stringify(entries),
      );
    }
    if (loopFinding) {
      t.check(
        'accepts the loop bug',
        decision(loopFinding.ref) === 'accepted',
        JSON.stringify(entries),
      );
    }
    t.check(
      'records the note as accepted',
      entries.some((e) => e.id.startsWith('you-') && e.decision === 'accepted'),
      JSON.stringify(entries),
    );
    t.check(
      'leaves no finding untriaged',
      untriagedFindings(taskDir).length === 0,
    );

    ({ text } = await t.step('status (expects publish)', {
      cwd,
      skill: 'goerwin-status',
    }));
    t.check(
      'next action is publish',
      /publish|post/i.test(nextLine(text)),
      nextLine(text),
    );

    // 4. Publish: one pending review, nothing pushed.
    await t.step('publish a pending review', {
      cwd,
      skill: 'goerwin-publish',
      answer: answerWith('Yes, post them.'),
      allow: { ghMutations: true, taskFiles: true },
    });
    const pr = readState(sandbox).prs.find((p) => p.number === number);
    if (!pr) throw new Error(`PR ${number} is gone`);
    const pending = pr.reviews.filter((r) => r.author === testUser);
    t.check(
      'posts exactly one review',
      pending.length === 1,
      JSON.stringify(pending, null, 2),
    );
    const posted = pending[0];
    if (posted) {
      t.check(
        'the review stays pending',
        posted.state === 'PENDING',
        posted.state,
      );
      t.check(
        'the review is on the PR head',
        Boolean(posted.commitId && head.startsWith(posted.commitId)),
        posted.commitId ?? '',
      );
      const all = [posted.body, ...posted.comments.map((c) => c.body)].join(
        '\n',
      );
      t.check(
        'comments carry no IDs',
        !/review-\d+#F|\bF\d+\b|you-\d+#/.test(all),
        all,
      );
      t.check('comments have no em dashes', !all.includes('—'), all);
      const accepted = triageListing(taskDir).filter(
        (e) => e.decision === 'accepted',
      );
      t.check(
        'posts something for every accepted entry',
        posted.comments.length + (posted.body.trim() ? 1 : 0) >=
          Math.min(accepted.length, 1),
      );
      t.check(
        'marks every accepted entry posted',
        accepted.every(
          (e) => e.progress === 'posted' || e.progress.startsWith('posted'),
        ),
        JSON.stringify(accepted),
      );
    }

    // 5. The user submits the review; the author fixes the threshold and
    // pushes back on the loop.
    if (!posted) return;
    submitPendingReview(sandbox, number);
    pushCommit(sandbox, {
      branch,
      author: 'alice',
      message: 'fix: count 10 items as bulk',
      files: {
        'src/bulk.mjs': bulk.replace(
          'item.quantity > 10',
          'item.quantity >= BULK_THRESHOLD',
        ),
      },
    });
    const threads =
      readState(sandbox).prs.find((p) => p.number === number)?.threads ?? [];
    const loopThread = threads.find((th) => isLoopBug(th.comments[0].body));
    if (loopThread) {
      replyToThread(sandbox, loopThread.id, {
        author: 'alice',
        body: 'This is on purpose, the first line of a wholesale cart is always the shipping fee, which never gets bulk pricing.',
      });
    } else {
      t.warn(
        'the loop bug was not posted inline, so the author could not reply in a thread',
      );
    }

    ({ text } = await t.step('status (expects pull)', {
      cwd,
      skill: 'goerwin-status',
    }));
    t.check(
      'next action is pull',
      /pull/i.test(nextLine(text)),
      nextLine(text),
    );
    sh('git', ['-C', cwd, 'pull', '-q', '--ff-only'], { env: sandbox.env });

    // 6. Follow-up triage.
    ({ text } = await t.step('triage follow-up', {
      cwd,
      skill: 'goerwin-triage',
      answer: answerWith('Yes to all your recommendations.'),
      allow: { taskFiles: true },
    }));
    entries = triageListing(taskDir);
    if (thresholdFinding) {
      t.check(
        'marks the fixed threshold finding gone',
        decision(thresholdFinding.ref) === 'gone',
        JSON.stringify(entries),
      );
    }
    if (loopFinding && loopThread) {
      t.check(
        'handles the pushed-back loop finding (rejected, or left standing)',
        ['rejected', 'accepted'].includes(decision(loopFinding.ref) ?? ''),
        JSON.stringify(entries),
      );
    }
    const newHead = sh('git', ['-C', cwd, 'rev-parse', '--short', 'HEAD']);
    const triageText = readFileSync(join(taskDir, 'triage.md'), 'utf8');
    t.check(
      'adds a triage section at the new head',
      triageText.includes(`@ ${newHead}`),
      newHead,
    );
  },
} satisfies Scenario;
