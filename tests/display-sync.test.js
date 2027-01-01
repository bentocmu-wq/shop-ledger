import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDisplayState } from '../src/display-sync.js';

test('buildDisplayState normalizes idle and invalid modes', () => {
  const s = buildDisplayState({ mode: 'unknown', shopName: '  ร้านค้า  ', ts: 100 });
  assert.equal(s.mode, 'idle');
  assert.equal(s.amount, 0);
  assert.equal(s.shopName, 'ร้านค้า');
  assert.equal(s.ts, 100);
});

test('buildDisplayState rounds QR amount to satang cleanly', () => {
  const s = buildDisplayState({
    mode: 'qr',
    amount: 145.499,
    promptPayId: '0812345678',
    shopName: 'ร้านทดสอบ',
    ts: 200,
  });
  assert.equal(s.mode, 'qr');
  assert.equal(s.amount, 145.5);
  assert.equal(s.promptPayId, '0812345678');
  assert.equal(s.received, null);
  assert.equal(s.change, null);
});

test('buildDisplayState computes cash change accurately', () => {
  const s = buildDisplayState({
    mode: 'cash',
    amount: 75.25,
    received: 100,
    ts: 300,
  });
  assert.equal(s.mode, 'cash');
  assert.equal(s.received, 100);
  assert.equal(s.change, 24.75);

  const short = buildDisplayState({
    mode: 'cash',
    amount: 100,
    received: 50,
    ts: 301,
  });
  assert.equal(short.change, -50);
});
