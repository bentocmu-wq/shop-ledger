import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crc16Ccitt,
  formatPromptPayDisplay,
  generatePromptPayPayload,
  isValidPromptPayId,
} from '../src/promptpay.js';

test('isValidPromptPayId validates Thai phone, tax ID, and e-Wallet IDs', () => {
  assert.equal(isValidPromptPayId('0812345678'), true);
  assert.equal(isValidPromptPayId('081-234-5678'), true);
  assert.equal(isValidPromptPayId('1234567890123'), true);
  assert.equal(isValidPromptPayId('123456789012345'), true);

  assert.equal(isValidPromptPayId('812345678'), false);
  assert.equal(isValidPromptPayId('12345'), false);
  assert.equal(isValidPromptPayId(''), false);
});

test('formatPromptPayDisplay formats mobile and tax ID cleanly', () => {
  assert.equal(formatPromptPayDisplay('0812345678'), '081-234-5678');
  assert.equal(formatPromptPayDisplay('1234567890123'), '1-2345-67890-12-3');
});

test('generatePromptPayPayload produces valid EMVCo payload for mobile with amount', () => {
  const payload = generatePromptPayPayload('081-234-5678', 125.5);
  assert.ok(payload.startsWith('000201010212'));
  assert.ok(payload.includes('0016A00000067701011101130066812345678'));
  assert.ok(payload.includes('5802TH53037645406125.50'));
  const body = payload.slice(0, -4);
  const checksum = payload.slice(-4);
  assert.equal(checksum, crc16Ccitt(body));
});

test('generatePromptPayPayload produces static payload when amount is omitted', () => {
  const payload = generatePromptPayPayload('1234567890123');
  assert.ok(payload.startsWith('000201010211'));
  assert.ok(payload.includes('0016A00000067701011102131234567890123'));
  assert.ok(!payload.includes('540'));
});

test('generatePromptPayPayload supports 15-digit e-Wallet ID and throws on invalid ID', () => {
  const payload = generatePromptPayPayload('140000000000001', 50);
  assert.ok(payload.includes('0016A0000006770101110315140000000000001'));
  assert.ok(payload.includes('540550.00'));
  assert.throws(() => generatePromptPayPayload('999'));
});
