import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemCount, subtotal } from '../src/cart.mjs';

const items = [
  { price: 2.5, quantity: 2 },
  { price: 10, quantity: 1 },
];

test('subtotal adds price times quantity', () => {
  assert.equal(subtotal(items), 15);
});

test('subtotal of an empty cart is 0', () => {
  assert.equal(subtotal([]), 0);
});

test('itemCount adds quantities', () => {
  assert.equal(itemCount(items), 3);
});
