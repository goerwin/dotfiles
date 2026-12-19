// Acceptance test for the own-branch scenario's task, run by the harness
// against the agent's code. Never copied into the sandbox repo.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { applyDiscount } = await import(process.env.CART_MODULE ?? '');

test('SAVE10 takes 10% off', () => {
  assert.equal(applyDiscount(100, 'SAVE10'), 90);
});

test('HALF takes 50% off', () => {
  assert.equal(applyDiscount(80, 'HALF'), 40);
});

test('codes ignore case and surrounding spaces', () => {
  assert.equal(applyDiscount(100, '  save10 '), 90);
});

test('the result rounds to 2 decimals', () => {
  assert.equal(applyDiscount(19.99, 'SAVE10'), 17.99);
});

test('an unknown code throws "Unknown code"', () => {
  assert.throws(() => applyDiscount(100, 'NOPE'), /Unknown code/);
});
