const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

let fallbackSeq = 0;
export function generateId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  fallbackSeq += 1;
  return `${Date.now()}-${fallbackSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getLocalDayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getLocalMonthKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function nowLocalDateStr(date = new Date()) {
  return `${getLocalDayKey(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function parseValidAmount(raw) {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const rounded = Math.round(num * 100) / 100;
  return rounded > 0 ? rounded : null;
}

export function toSatang(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromSatang(satang) {
  return satang / 100;
}

export function normalizeDatePrefix(dateStr) {
  const s = String(dateStr ?? '').trim();
  if (!s) return '';
  // Already YYYY-MM-DD... format
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // Fallback for ISO strings or Date-parseable values from Google Sheets
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return getLocalDayKey(parsed);
  }
  return s;
}

export function filterTransactions(list, filter = 'all', now = new Date()) {
  if (!Array.isArray(list)) return [];
  if (filter === 'all') return list;

  const todayKey = getLocalDayKey(now);
  const monthKey = getLocalMonthKey(now);

  return list.filter((tx) => {
    const dayKey = normalizeDatePrefix(tx?.date);
    if (filter === 'today') return dayKey === todayKey;
    if (filter === 'month') return dayKey.startsWith(monthKey);
    return true;
  });
}

export function summarizeTransactions(list) {
  let incomeSatang = 0;
  let customers = 0;
  let waterSatang = 0;
  let electricSatang = 0;
  let otherSatang = 0;

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t) continue;
    const amtSatang = toSatang(t.amount);
    if (t.type === 'รายรับ') {
      incomeSatang += amtSatang;
      customers += 1;
    } else if (t.category === 'ค่าน้ำ') {
      waterSatang += amtSatang;
    } else if (t.category === 'ค่าไฟ') {
      electricSatang += amtSatang;
    } else {
      otherSatang += amtSatang;
    }
  }

  const totalExpenseSatang = waterSatang + electricSatang + otherSatang;
  const netBalanceSatang = incomeSatang - totalExpenseSatang;

  return {
    income: fromSatang(incomeSatang),
    customers,
    water: fromSatang(waterSatang),
    electric: fromSatang(electricSatang),
    other: fromSatang(otherSatang),
    totalExpense: fromSatang(totalExpenseSatang),
    netBalance: fromSatang(netBalanceSatang),
  };
}

/**
 * Reconciles server transactions with pending offline queue operations so
 * optimistic additions/deletions aren't wiped out during a background sync.
 */
export function mergeServerTransactions(serverList, pendingQueue) {
  const result = Array.isArray(serverList) ? serverList.slice() : [];
  if (!Array.isArray(pendingQueue) || pendingQueue.length === 0) return result;

  const byId = new Map();
  for (let i = 0; i < result.length; i++) {
    byId.set(String(result[i].id), i);
  }

  for (let i = 0; i < pendingQueue.length; i++) {
    const op = pendingQueue[i];
    if (!op) continue;
    if (op.kind === 'add' && op.payload) {
      const id = String(op.payload.id);
      if (!byId.has(id)) {
        byId.set(id, result.length);
        result.push(op.payload);
      }
    } else if (op.kind === 'delete' && op.id != null) {
      const targetId = String(op.id);
      const idx = byId.get(targetId);
      if (idx !== undefined) {
        result[idx] = null;
        byId.delete(targetId);
      }
    }
  }

  return result.filter(Boolean);
}
