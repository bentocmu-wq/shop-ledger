import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAmountExpression, hasExpressionOperator } from '../src/ledger-utils.js';

test('evaluateAmountExpression sums simple additions', () => {
  assert.equal(evaluateAmountExpression('20+50+75'), 145);
  assert.equal(evaluateAmountExpression(' 20 + 50 + 75 '), 145);
  assert.equal(evaluateAmountExpression('100'), 100);
});

test('evaluateAmountExpression handles subtraction, multiplication, and precedence', () => {
  assert.equal(evaluateAmountExpression('100-15'), 85);
  assert.equal(evaluateAmountExpression('3*20+15'), 75);
  assert.equal(evaluateAmountExpression('15+3x20'), 75);
  assert.equal(evaluateAmountExpression('2×12.5'), 25);
});

test('evaluateAmountExpression avoids floating-point drift', () => {
  assert.equal(evaluateAmountExpression('0.1+0.2'), 0.3);
  assert.equal(evaluateAmountExpression('19.99+0.01'), 20);
});

test('evaluateAmountExpression ignores trailing operators and rejects invalid input', () => {
  assert.equal(evaluateAmountExpression('20+50+'), 70);
  assert.equal(evaluateAmountExpression(''), null);
  assert.equal(evaluateAmountExpression('+20'), null);
  assert.equal(evaluateAmountExpression('20++50'), null);
  assert.equal(evaluateAmountExpression('20-50'), null);
  assert.equal(evaluateAmountExpression('alert(1)'), null);
  assert.equal(evaluateAmountExpression('1.2.3'), null);
});

test('hasExpressionOperator detects calculator input', () => {
  assert.equal(hasExpressionOperator('20+50'), true);
  assert.equal(hasExpressionOperator('3x20'), true);
  assert.equal(hasExpressionOperator('150'), false);
  assert.equal(hasExpressionOperator('150+'), false);
});
