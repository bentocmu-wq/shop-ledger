import {
  escapeHtml,
  filterTransactions,
  generateId,
  mergeServerTransactions,
  nowLocalDateStr,
  parseValidAmount,
  summarizeTransactions,
} from './ledger-utils.js';
import { apiGetTransactions, apiPostAction, isValidGasUrl } from './api.js';

const CACHE_KEY = 'shop_tx_cache_v2';
const LEGACY_CACHE_KEY = 'shop_tx_cache_v1';
const QUEUE_KEY = 'shop_tx_queue_v2';
const API_URL_STORAGE_KEY = 'shop_gas_api_url';
const PAGE_SIZE = 100;

const ENV_API_URL = (import.meta.env.VITE_GAS_API_URL || '').trim();

const moneyFmt = new Intl.NumberFormat('th-TH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatMoney = (num) => `฿${moneyFmt.format(Number(num || 0))}`;

let allTransactions = [];
let pendingQueue = [];
let visibleLimit = PAGE_SIZE;
let isFlushing = false;
let isSyncing = false;
let toastTimer = null;
let cacheSaveTimer = null;

// DOM refs
const el = {
  toast: document.getElementById('toast'),
  syncStatus: document.getElementById('syncStatus'),
  syncBtn: document.getElementById('syncBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  bannerSettingsBtn: document.getElementById('bannerSettingsBtn'),
  apiBanner: document.getElementById('apiBanner'),
  apiBannerText: document.getElementById('apiBannerText'),
  incomeForm: document.getElementById('incomeForm'),
  incomeInput: document.getElementById('incomeInput'),
  waterForm: document.getElementById('waterForm'),
  waterInput: document.getElementById('waterInput'),
  electricForm: document.getElementById('electricForm'),
  electricInput: document.getElementById('electricInput'),
  otherForm: document.getElementById('otherForm'),
  otherTitleInput: document.getElementById('otherTitleInput'),
  otherAmountInput: document.getElementById('otherAmountInput'),
  filterSelect: document.getElementById('filterSelect'),
  customerCount: document.getElementById('customerCount'),
  totalIncome: document.getElementById('totalIncome'),
  totalWater: document.getElementById('totalWater'),
  totalElectric: document.getElementById('totalElectric'),
  totalExpense: document.getElementById('totalExpense'),
  netBalance: document.getElementById('netBalance'),
  txCountLabel: document.getElementById('txCountLabel'),
  txTableBody: document.getElementById('txTableBody'),
  loadMoreWrap: document.getElementById('loadMoreWrap'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  settingsDialog: document.getElementById('settingsDialog'),
  settingsForm: document.getElementById('settingsForm'),
  apiUrlInput: document.getElementById('apiUrlInput'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  resetApiBtn: document.getElementById('resetApiBtn'),
  queueCountText: document.getElementById('queueCountText'),
  flushQueueBtn: document.getElementById('flushQueueBtn'),
};

function getApiUrl() {
  try {
    const saved = localStorage.getItem(API_URL_STORAGE_KEY)?.trim();
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  return ENV_API_URL;
}

function scheduleSaveCache() {
  if (cacheSaveTimer) clearTimeout(cacheSaveTimer);
  cacheSaveTimer = setTimeout(() => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(allTransactions));
    } catch {
      // storage quota exceeded or private mode
    }
  }, 80);
}

function saveQueue() {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(pendingQueue));
  } catch {
    // ignore storage errors
  }
  if (el.queueCountText) {
    el.queueCountText.textContent = String(pendingQueue.length);
  }
}

function loadLocalState() {
  try {
    const rawQueue = localStorage.getItem(QUEUE_KEY);
    if (rawQueue) {
      const parsed = JSON.parse(rawQueue);
      if (Array.isArray(parsed)) pendingQueue = parsed;
    }
  } catch {
    pendingQueue = [];
  }

  try {
    const raw = localStorage.getItem(CACHE_KEY) || localStorage.getItem(LEGACY_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) allTransactions = parsed;
    }
  } catch {
    allTransactions = [];
  }

  if (el.queueCountText) {
    el.queueCountText.textContent = String(pendingQueue.length);
  }
}

function updateSyncStatus(text, state = 'ok') {
  el.syncStatus.textContent = text;
  if (state === 'busy') {
    el.syncStatus.className = 'text-xs text-amber-600 font-medium';
  } else if (state === 'error') {
    el.syncStatus.className = 'text-xs text-rose-600 font-medium';
  } else {
    el.syncStatus.className = 'text-xs text-emerald-600';
  }
}

function showBanner(text) {
  if (!text) {
    el.apiBanner.classList.add('hidden');
    return;
  }
  el.apiBannerText.textContent = text;
  el.apiBanner.classList.remove('hidden');
}

function showToast(msg, isError = false) {
  el.toast.textContent = msg;
  el.toast.className = `fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium ${
    isError ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white'
  }`;
  el.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 2400);
}

function focusIncome() {
  el.incomeInput?.focus();
}

function getBadgeClass(cat) {
  if (cat === 'ยอดขาย') return 'bg-emerald-100 text-emerald-700';
  if (cat === 'ค่าน้ำ') return 'bg-sky-100 text-sky-700';
  if (cat === 'ค่าไฟ') return 'bg-amber-100 text-amber-700';
  return 'bg-rose-100 text-rose-700';
}

function renderAll() {
  const filter = el.filterSelect.value;
  const list = filterTransactions(allTransactions, filter);
  const summary = summarizeTransactions(list);

  el.totalIncome.textContent = formatMoney(summary.income);
  el.customerCount.textContent = summary.customers.toLocaleString('th-TH');
  el.totalWater.textContent = formatMoney(summary.water);
  el.totalElectric.textContent = formatMoney(summary.electric);
  el.totalExpense.textContent = formatMoney(summary.totalExpense);
  el.netBalance.textContent = formatMoney(summary.netBalance);
  el.txCountLabel.textContent = `${list.length.toLocaleString('th-TH')} รายการ`;

  if (list.length === 0) {
    el.txTableBody.innerHTML =
      '<tr><td colspan="5" class="py-6 text-center text-slate-400">ยังไม่มีรายการในช่วงเวลานี้</td></tr>';
    el.loadMoreWrap.classList.add('hidden');
    return;
  }

  const start = Math.max(0, list.length - visibleLimit);
  const rows = [];
  for (let i = list.length - 1; i >= start; i--) {
    const t = list[i];
    const isInc = t.type === 'รายรับ';
    const safeDate = escapeHtml(t.date || '-');
    const safeCat = escapeHtml(t.category || '-');
    const safeTitle = escapeHtml(t.title || '-');
    const safeId = escapeHtml(t.id);
    const badgeClass = getBadgeClass(t.category);
    const pendingTag = t._pending
      ? '<span class="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-amber-400" title="รอซิงค์ขึ้น Sheet"></span>'
      : '';

    rows.push(`
      <tr class="hover:bg-slate-50">
        <td class="py-2.5 pr-2 text-xs text-slate-500 whitespace-nowrap tabular-nums">${safeDate}${pendingTag}</td>
        <td class="py-2.5 px-2 whitespace-nowrap">
          <span class="px-2 py-0.5 rounded-full text-xs font-medium ${badgeClass}">${safeCat}</span>
        </td>
        <td class="py-2.5 px-2 text-slate-700">${safeTitle}</td>
        <td class="py-2.5 px-2 text-right font-semibold whitespace-nowrap tabular-nums ${
          isInc ? 'text-emerald-600' : 'text-rose-600'
        }">
          ${isInc ? '+' : '-'}${formatMoney(t.amount)}
        </td>
        <td class="py-2.5 pl-2 text-center">
          <button type="button" data-delete-id="${safeId}" class="text-slate-400 hover:text-rose-600 text-xs px-2 py-1 rounded cursor-pointer">ลบ</button>
        </td>
      </tr>
    `);
  }

  el.txTableBody.innerHTML = rows.join('');

  if (start > 0) {
    el.loadMoreBtn.textContent = `โหลดเพิ่มเติม (เหลืออีก ${start.toLocaleString('th-TH')} รายการ)`;
    el.loadMoreWrap.classList.remove('hidden');
  } else {
    el.loadMoreWrap.classList.add('hidden');
  }
}

function enqueueOperation(op) {
  pendingQueue.push(op);
  saveQueue();
  flushQueue();
}

async function flushQueue() {
  if (isFlushing || pendingQueue.length === 0) return;

  const apiUrl = getApiUrl();
  if (!isValidGasUrl(apiUrl)) {
    updateSyncStatus(`บันทึกในเครื่องแล้ว (รอตั้งค่า API ${pendingQueue.length} รายการ)`, 'busy');
    return;
  }

  if (!navigator.onLine) {
    updateSyncStatus(`ออฟไลน์ — รอส่ง ${pendingQueue.length} รายการเมื่อออนไลน์`, 'busy');
    return;
  }

  isFlushing = true;
  try {
    while (pendingQueue.length > 0) {
      const op = pendingQueue[0];
      updateSyncStatus(`กำลังซิงค์ลง Sheet (เหลือ ${pendingQueue.length})...`, 'busy');

      const body =
        op.kind === 'add'
          ? { action: 'add', ...op.payload }
          : { action: 'delete', id: op.id };

      await apiPostAction(apiUrl, body);

      // Operation succeeded
      pendingQueue.shift();
      saveQueue();

      if (op.kind === 'add') {
        const match = allTransactions.find((t) => String(t.id) === String(op.payload.id));
        if (match && match._pending) {
          delete match._pending;
          scheduleSaveCache();
        }
      }
    }

    showBanner('');
    updateSyncStatus('เชื่อมต่อ Google Sheet และบันทึกครบแล้ว', 'ok');
    renderAll();
  } catch (err) {
    if (err.code === 'NOT_JSON_API') {
      showBanner(err.message);
      updateSyncStatus('กรุณาอัปเดต Apps Script เป็น JSON API', 'error');
    } else {
      updateSyncStatus(`ซิงค์ค้าง ${pendingQueue.length} รายการ: ${err.message}`, 'busy');
    }
  } finally {
    isFlushing = false;
  }
}

async function syncFromServer(showNotice = false) {
  const apiUrl = getApiUrl();
  if (!isValidGasUrl(apiUrl)) {
    showBanner('ยังไม่ได้ตั้งค่า URL ของ Google Sheet API — กรุณาอัปเดต apps-script/Code.gs แล้วมากรอก URL ที่ปุ่มตั้งค่า');
    updateSyncStatus('โหมดออฟไลน์ในเครื่อง (ยังไม่ได้เชื่อม API)', 'busy');
    return;
  }

  if (isSyncing) return;
  isSyncing = true;

  try {
    // Push queued writes first so server reflects latest local edits
    if (pendingQueue.length > 0) {
      await flushQueue();
    }

    updateSyncStatus('กำลังซิงค์กับ Google Sheet...', 'busy');
    const serverData = await apiGetTransactions(apiUrl);
    allTransactions = mergeServerTransactions(serverData, pendingQueue);
    scheduleSaveCache();
    renderAll();
    showBanner('');

    if (pendingQueue.length > 0) {
      updateSyncStatus(`ซิงค์แล้ว (รอส่งอีก ${pendingQueue.length} รายการ)`, 'busy');
    } else {
      updateSyncStatus('เชื่อมต่อ Google Sheet แล้ว', 'ok');
    }
    if (showNotice) showToast('ซิงค์ข้อมูลล่าสุดเรียบร้อย');
  } catch (err) {
    if (err.code === 'NOT_JSON_API') {
      showBanner(err.message);
      updateSyncStatus('รออัปเดต Apps Script เป็น JSON API', 'error');
    } else {
      updateSyncStatus(`ซิงค์ไม่สำเร็จ: ${err.message}`, 'error');
    }
    if (showNotice) showToast(`ซิงค์ไม่สำเร็จ: ${err.message}`, true);
  } finally {
    isSyncing = false;
  }
}

function addTransactionOptimistic(type, category, title, amount) {
  const tx = {
    id: generateId(),
    date: nowLocalDateStr(),
    type,
    category,
    title,
    amount,
    _pending: true,
  };

  allTransactions.push(tx);
  scheduleSaveCache();
  renderAll();

  enqueueOperation({
    kind: 'add',
    payload: {
      id: tx.id,
      date: tx.date,
      type: tx.type,
      category: tx.category,
      title: tx.title,
      amount: tx.amount,
    },
  });
}

function handleDelete(id) {
  if (!id) return;
  if (!confirm('ต้องการลบรายการนี้ใช่หรือไม่?')) return;

  const idx = allTransactions.findIndex((t) => String(t.id) === String(id));
  if (idx === -1) return;

  const removed = allTransactions[idx];
  allTransactions.splice(idx, 1);
  scheduleSaveCache();
  renderAll();

  // If this item was never sent to the server yet, just cancel the queued add
  const queuedAddIdx = pendingQueue.findIndex(
    (op) => op.kind === 'add' && String(op.payload?.id) === String(id)
  );
  if (removed._pending && queuedAddIdx !== -1) {
    pendingQueue.splice(queuedAddIdx, 1);
    saveQueue();
    updateSyncStatus('ยกเลิกรายการก่อนส่งขึ้น Sheet แล้ว', 'ok');
    showToast('ลบรายการเรียบร้อย');
    return;
  }

  enqueueOperation({ kind: 'delete', id: String(id) });
  showToast('ลบรายการเรียบร้อย');
}

function openSettings() {
  el.apiUrlInput.value = getApiUrl();
  el.queueCountText.textContent = String(pendingQueue.length);
  el.settingsDialog.showModal();
}

function bindEvents() {
  el.incomeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = parseValidAmount(el.incomeInput.value);
    if (!amount) {
      focusIncome();
      return;
    }
    el.incomeInput.value = '';
    focusIncome();
    addTransactionOptimistic('รายรับ', 'ยอดขาย', 'ขายหน้าร้าน', amount);
    showToast(`บันทึกรายรับ ${formatMoney(amount)}`);
  });

  el.waterForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = parseValidAmount(el.waterInput.value);
    if (!amount) return;
    el.waterInput.value = '';
    focusIncome();
    addTransactionOptimistic('รายจ่าย', 'ค่าน้ำ', 'ค่าน้ำ', amount);
    showToast(`บันทึกค่าน้ำ ${formatMoney(amount)}`);
  });

  el.electricForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = parseValidAmount(el.electricInput.value);
    if (!amount) return;
    el.electricInput.value = '';
    focusIncome();
    addTransactionOptimistic('รายจ่าย', 'ค่าไฟ', 'ค่าไฟ', amount);
    showToast(`บันทึกค่าไฟ ${formatMoney(amount)}`);
  });

  el.otherForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = el.otherTitleInput.value.trim();
    const amount = parseValidAmount(el.otherAmountInput.value);
    if (!title || !amount) return;
    el.otherTitleInput.value = '';
    el.otherAmountInput.value = '';
    focusIncome();
    addTransactionOptimistic('รายจ่าย', 'ค่าจ่ายอื่นๆ', title, amount);
    showToast(`บันทึก "${title}" ${formatMoney(amount)}`);
  });

  el.filterSelect.addEventListener('change', () => {
    visibleLimit = PAGE_SIZE;
    renderAll();
  });

  el.loadMoreBtn.addEventListener('click', () => {
    visibleLimit += PAGE_SIZE;
    renderAll();
  });

  el.txTableBody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-delete-id]');
    if (!btn) return;
    handleDelete(btn.getAttribute('data-delete-id'));
  });

  el.syncBtn.addEventListener('click', () => syncFromServer(true));
  el.settingsBtn.addEventListener('click', openSettings);
  el.bannerSettingsBtn.addEventListener('click', openSettings);
  el.closeSettingsBtn.addEventListener('click', () => el.settingsDialog.close());

  el.flushQueueBtn.addEventListener('click', () => {
    flushQueue();
    showToast('กำลังพยายามส่งคิวที่ค้าง...');
  });

  el.resetApiBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(API_URL_STORAGE_KEY);
    } catch {
      // ignore
    }
    el.apiUrlInput.value = ENV_API_URL;
    showToast('คืนค่า API URL เริ่มต้นแล้ว');
  });

  el.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextUrl = el.apiUrlInput.value.trim();
    if (nextUrl && !isValidGasUrl(nextUrl)) {
      showToast('URL ไม่ถูกต้อง ต้องขึ้นต้นด้วย https:// และลงท้ายด้วย /exec', true);
      return;
    }
    try {
      if (nextUrl) {
        localStorage.setItem(API_URL_STORAGE_KEY, nextUrl);
      } else {
        localStorage.removeItem(API_URL_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    el.settingsDialog.close();
    syncFromServer(true);
  });

  window.addEventListener('online', () => {
    showToast('กลับมาออนไลน์แล้ว กำลังซิงค์ข้อมูล...');
    flushQueue();
  });

  window.addEventListener('offline', () => {
    updateSyncStatus('ออฟไลน์ — รายการใหม่จะถูกเก็บไว้ในเครื่องชั่วคราว', 'busy');
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Ignore registration errors in unsupported environments
      });
    });
  }
}

function init() {
  loadLocalState();
  bindEvents();
  renderAll();
  focusIncome();
  syncFromServer(false);
  registerServiceWorker();
}

init();
