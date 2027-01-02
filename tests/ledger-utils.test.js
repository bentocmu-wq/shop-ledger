import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml,
  filterTransactions,
  generateId,
  getLocalDayKey,
  getLocalMonthKey,
  mergeServerTransactions,
  nowLocalDateStr,
  parseValidAmount,
  summarizeTransactions,
} from '../src/ledger-utils.js';
import { isValidGasUrl } from '../src/api.js';

test('escapeHtml neutralizes HTML injection and quotes', () => {
  assert.equal(
    escapeHtml(`<img src=x onerror="alert('xss')">&`),
    '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;'
  );
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml('ค่าน้ำเดือนนี้'), 'ค่าน้ำเดือนนี้');
});

test('generateId produces unique non-empty IDs even in tight loops', () => {
  const ids = new Set();
  for (let i = 0; i < 500; i++) {
    ids.add(generateId());
  }
  assert.equal(ids.size, 500);
});

test('parseValidAmount validates positive finite numbers and rounds to 2 decimals', () => {
  assert.equal(parseValidAmount('100'), 100);
  assert.equal(parseValidAmount('49.995'), 50);
  assert.equal(parseValidAmount('0'), null);
  assert.equal(parseValidAmount('-10'), null);
  assert.equal(parseValidAmount('Infinity'), null);
  assert.equal(parseValidAmount('abc'), null);
  assert.equal(parseValidAmount('0.001'), null);
});

test('filterTransactions uses local day/month keys instead of UTC toISOString', () => {
  // Construct a local timestamp right after midnight (00:30 local time)
  const localNow = new Date(2027, 0, 15, 0, 30, 0);
  const todayStr = `${getLocalDayKey(localNow)} 00:10:00`;
  const monthOtherDay = `${getLocalMonthKey(localNow)}-02 12:00:00`;
  const prevMonthStr = '2026-12-31 23:59:59';

  const list = [
    { id: '1', date: todayStr, type: 'รายรับ', category: 'ยอดขาย', amount: 100 },
    { id: '2', date: monthOtherDay, type: 'รายรับ', category: 'ยอดขาย', amount: 200 },
    { id: '3', date: prevMonthStr, type: 'รายรับ', category: 'ยอดขาย', amount: 300 },
  ];

  assert.deepEqual(
    filterTransactions(list, 'today', localNow).map((t) => t.id),
    ['1']
  );
  assert.deepEqual(
    filterTransactions(list, 'month', localNow).map((t) => t.id),
    ['1', '2']
  );
  assert.deepEqual(
    filterTransactions(list, 'all', localNow).map((t) => t.id),
    ['1', '2', '3']
  );
  assert.deepEqual(
    filterTransactions(list, 'date', localNow, { date: '2027-01-02' }).map((t) => t.id),
    ['2']
  );
  assert.deepEqual(
    filterTransactions(list, 'range', localNow, { startDate: '2026-12-31', endDate: '2027-01-02' }).map((t) => t.id),
    ['2', '3']
  );
  assert.deepEqual(
    filterTransactions(list, 'range', localNow, { startDate: '2027-01-02', endDate: '2026-12-31' }).map((t) => t.id),
    ['2', '3']
  );
  assert.deepEqual(
    filterTransactions(list, 'range', localNow, { startDate: '2027-01-10', endDate: '' }).map((t) => t.id),
    ['1']
  );
});

test('nowLocalDateStr formats YYYY-MM-DD HH:mm:ss cleanly', () => {
  const d = new Date(2027, 0, 5, 9, 4, 7);
  assert.equal(nowLocalDateStr(d), '2027-01-05 09:04:07');
});

test('summarizeTransactions avoids floating-point drift using satang math', () => {
  const list = [
    { id: '1', type: 'รายรับ', category: 'ยอดขาย', amount: 0.1 },
    { id: '2', type: 'รายรับ', category: 'ยอดขาย', amount: 0.2 },
    { id: '3', type: 'รายจ่าย', category: 'ค่าน้ำ', amount: 0.05 },
    { id: '4', type: 'รายจ่าย', category: 'ค่าไฟ', amount: 0.1 },
    { id: '5', type: 'รายจ่าย', category: 'ค่าจ่ายอื่นๆ', amount: 0.05 },
  ];
  const s = summarizeTransactions(list);
  assert.equal(s.income, 0.3);
  assert.equal(s.customers, 2);
  assert.equal(s.water, 0.05);
  assert.equal(s.electric, 0.1);
  assert.equal(s.other, 0.05);
  assert.equal(s.totalExpense, 0.2);
  assert.equal(s.netBalance, 0.1);
});

test('mergeServerTransactions preserves pending adds and removes pending deletes', () => {
  const server = [
    { id: 'a', type: 'รายรับ', amount: 10 },
    { id: 'b', type: 'รายรับ', amount: 20 },
  ];
  const queue = [
    { kind: 'add', payload: { id: 'c', type: 'รายรับ', amount: 30 } },
    { kind: 'delete', id: 'b' },
    { kind: 'add', payload: { id: 'a', type: 'รายรับ', amount: 10 } }, // duplicate of server row
  ];
  const merged = mergeServerTransactions(server, queue);
  assert.deepEqual(merged.map((t) => t.id), ['a', 'c']);
});

test('isValidGasUrl accepts valid https /exec URLs only', () => {
  assert.equal(
    isValidGasUrl('https://script.google.com/macros/s/AKfycb123/exec'),
    true
  );
  assert.equal(isValidGasUrl('http://script.google.com/macros/s/abc/exec'), false);
  assert.equal(isValidGasUrl('https://script.google.com/macros/s/abc/dev'), false);
  assert.equal(isValidGasUrl('not-a-url'), false);
});
