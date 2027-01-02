import QRCode from 'qrcode';
import {
  escapeHtml,
  evaluateAmountExpression,
  filterTransactions,
  fromSatang,
  generateId,
  getLocalDayKey,
  hasExpressionOperator,
  mergeServerTransactions,
  nowLocalDateStr,
  parseValidAmount,
  summarizeTransactions,
  toSatang,
} from './ledger-utils.js';
import { apiGetTransactions, apiPostAction, isValidGasUrl } from './api.js';
import {
  formatPromptPayDisplay,
  generatePromptPayPayload,
  isValidPromptPayId,
  normalizePromptPayId,
} from './promptpay.js';
import { notifyPaymentReceived } from './sound.js';
import { createDisplayPublisher } from './display-sync.js';

const CACHE_KEY = 'shop_tx_cache_v2';
const LEGACY_CACHE_KEY = 'shop_tx_cache_v1';
const QUEUE_KEY = 'shop_tx_queue_v2';
const API_URL_STORAGE_KEY = 'shop_gas_api_url';
const PROMPTPAY_STORAGE_KEY = 'shop_promptpay_id_v1';
const SHOP_NAME_STORAGE_KEY = 'shop_display_name_v1';
const SOUND_PREFS_STORAGE_KEY = 'shop_sound_prefs_v1';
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
let activeCheckoutAmount = 0;
let isCheckoutOpen = false;
let activeCheckoutTab = 'qr';
let qrRefreshTimer = null;
const displayPublisher = createDisplayPublisher();

// DOM refs
const el = {
  toast: document.getElementById('toast'),
  syncStatus: document.getElementById('syncStatus'),
  syncBtn: document.getElementById('syncBtn'),
  openDisplayBtn: document.getElementById('openDisplayBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  bannerSettingsBtn: document.getElementById('bannerSettingsBtn'),
  apiBanner: document.getElementById('apiBanner'),
  apiBannerText: document.getElementById('apiBannerText'),
  incomeForm: document.getElementById('incomeForm'),
  incomeInput: document.getElementById('incomeInput'),
  addBillItemBtn: document.getElementById('addBillItemBtn'),
  calcPreview: document.getElementById('calcPreview'),
  calcPreviewTotal: document.getElementById('calcPreviewTotal'),
  clearBillBtn: document.getElementById('clearBillBtn'),
  openQrBtn: document.getElementById('openQrBtn'),
  openCashBtn: document.getElementById('openCashBtn'),
  waterForm: document.getElementById('waterForm'),
  waterInput: document.getElementById('waterInput'),
  electricForm: document.getElementById('electricForm'),
  electricInput: document.getElementById('electricInput'),
  otherForm: document.getElementById('otherForm'),
  otherTitleInput: document.getElementById('otherTitleInput'),
  otherAmountInput: document.getElementById('otherAmountInput'),
  filterSelect: document.getElementById('filterSelect'),
  filterDateWrap: document.getElementById('filterDateWrap'),
  filterDateInput: document.getElementById('filterDateInput'),
  filterPeriodHint: document.getElementById('filterPeriodHint'),
  todayDateBadge: document.getElementById('todayDateBadge'),
  searchInput: document.getElementById('searchInput'),
  appSidebar: document.getElementById('appSidebar'),
  sidebarBackdrop: document.getElementById('sidebarBackdrop'),
  mobileMenuBtn: document.getElementById('mobileMenuBtn'),
  closeSidebarBtn: document.getElementById('closeSidebarBtn'),
  customerCount: document.getElementById('customerCount'),
  totalIncome: document.getElementById('totalIncome'),
  totalWater: document.getElementById('totalWater'),
  totalElectric: document.getElementById('totalElectric'),
  totalOther: document.getElementById('totalOther'),
  totalExpense: document.getElementById('totalExpense'),
  netBalance: document.getElementById('netBalance'),
  txCountLabel: document.getElementById('txCountLabel'),
  txTableBody: document.getElementById('txTableBody'),
  loadMoreWrap: document.getElementById('loadMoreWrap'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  checkoutPanel: document.getElementById('checkoutPanel'),
  closeCheckoutBtn: document.getElementById('closeCheckoutBtn'),
  checkoutAmountDisplay: document.getElementById('checkoutAmountDisplay'),
  checkoutEmptyNotice: document.getElementById('checkoutEmptyNotice'),
  tabQrBtn: document.getElementById('tabQrBtn'),
  tabCashBtn: document.getElementById('tabCashBtn'),
  qrPanel: document.getElementById('qrPanel'),
  qrMissingPrompt: document.getElementById('qrMissingPrompt'),
  goSettingsForQrBtn: document.getElementById('goSettingsForQrBtn'),
  qrCard: document.getElementById('qrCard'),
  qrCanvas: document.getElementById('qrCanvas'),
  qrShopName: document.getElementById('qrShopName'),
  qrTargetDisplay: document.getElementById('qrTargetDisplay'),
  qrAmountText: document.getElementById('qrAmountText'),
  confirmQrPayBtn: document.getElementById('confirmQrPayBtn'),
  cashPanel: document.getElementById('cashPanel'),
  cashReceivedInput: document.getElementById('cashReceivedInput'),
  cashChangeBox: document.getElementById('cashChangeBox'),
  cashChangeLabel: document.getElementById('cashChangeLabel'),
  cashChangeValue: document.getElementById('cashChangeValue'),
  confirmCashPayBtn: document.getElementById('confirmCashPayBtn'),
  settingsDialog: document.getElementById('settingsDialog'),
  settingsForm: document.getElementById('settingsForm'),
  promptPayInput: document.getElementById('promptPayInput'),
  shopNameInput: document.getElementById('shopNameInput'),
  chimeToggle: document.getElementById('chimeToggle'),
  voiceToggle: document.getElementById('voiceToggle'),
  testSoundBtn: document.getElementById('testSoundBtn'),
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
    el.syncStatus.className = 'inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full mt-0.5';
  } else if (state === 'error') {
    el.syncStatus.className = 'inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full mt-0.5';
  } else {
    el.syncStatus.className = 'inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full mt-0.5';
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
    isError ? 'bg-rose-600 text-white' : 'bg-[#5c161d] text-white border border-[#c89b46]/50'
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
  if (cat === 'ค่าไฟ') return 'bg-amber-100 text-amber-800';
  return 'bg-rose-100 text-rose-700';
}

function getFilterPeriodHint(filter) {
  if (filter === 'today') return 'ข้อมูลวันนี้';
  if (filter === 'month') return 'ข้อมูลเดือนนี้';
  if (filter === 'date' && el.filterDateInput.value) return `วันที่ ${el.filterDateInput.value}`;
  return 'ข้อมูลทั้งหมด';
}

function updateTodayDateBadge() {
  if (!el.todayDateBadge) return;
  try {
    el.todayDateBadge.textContent = new Date().toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    el.todayDateBadge.textContent = getLocalDayKey();
  }
}

function syncFilterDateVisibility() {
  const filter = el.filterSelect.value;
  el.filterDateWrap.classList.toggle('hidden', filter !== 'date');

  if (filter === 'date' && !el.filterDateInput.value) {
    el.filterDateInput.value = getLocalDayKey();
  }
}

function renderAll() {
  const filter = el.filterSelect.value;
  const periodList = filterTransactions(allTransactions, filter, new Date(), {
    date: el.filterDateInput.value,
  });
  const summary = summarizeTransactions(periodList);

  el.totalIncome.textContent = formatMoney(summary.income);
  el.customerCount.textContent = summary.customers.toLocaleString('th-TH');
  el.totalWater.textContent = formatMoney(summary.water);
  el.totalElectric.textContent = formatMoney(summary.electric);
  if (el.totalOther) el.totalOther.textContent = formatMoney(summary.other);
  el.totalExpense.textContent = formatMoney(summary.totalExpense);
  el.netBalance.textContent = formatMoney(summary.netBalance);
  if (el.filterPeriodHint) el.filterPeriodHint.textContent = getFilterPeriodHint(filter);

  const query = (el.searchInput?.value || '').trim().toLowerCase();
  const list = query
    ? periodList.filter((t) => {
        const hay = `${t?.date ?? ''} ${t?.category ?? ''} ${t?.title ?? ''} ${t?.amount ?? ''}`.toLowerCase();
        return hay.includes(query);
      })
    : periodList;

  el.txCountLabel.textContent = `${list.length.toLocaleString('th-TH')} รายการ`;

  if (list.length === 0) {
    el.txTableBody.innerHTML = query
      ? '<tr><td colspan="5" class="py-8 text-center text-stone-400">ไม่พบรายการที่ค้นหา</td></tr>'
      : '<tr><td colspan="5" class="py-8 text-center text-stone-400">ยังไม่มีรายการในช่วงเวลานี้</td></tr>';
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
      <tr class="hover:bg-[#faf8f4] transition-colors">
        <td class="py-2.5 px-2.5 text-xs text-stone-500 whitespace-nowrap tabular-nums">${safeDate}${pendingTag}</td>
        <td class="py-2.5 px-2 whitespace-nowrap">
          <span class="px-2 py-0.5 rounded-full text-xs font-medium ${badgeClass}">${safeCat}</span>
        </td>
        <td class="py-2.5 px-2 text-stone-700">${safeTitle}</td>
        <td class="py-2.5 px-2 text-right font-semibold whitespace-nowrap tabular-nums ${
          isInc ? 'text-emerald-600' : 'text-rose-600'
        }">
          ${isInc ? '+' : '-'}${formatMoney(t.amount)}
        </td>
        <td class="py-2.5 px-2 text-center whitespace-nowrap">
          <button type="button" data-delete-id="${safeId}" class="text-rose-500 hover:text-rose-700 hover:bg-rose-50 text-xs font-medium px-2 py-1 rounded-lg transition cursor-pointer">🗑 ลบ</button>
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

function getPromptPayId() {
  try {
    return (localStorage.getItem(PROMPTPAY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function getShopName() {
  try {
    return (localStorage.getItem(SHOP_NAME_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function getSoundPrefs() {
  try {
    const raw = localStorage.getItem(SOUND_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        chime: parsed.chime !== false,
        voice: Boolean(parsed.voice),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { chime: true, voice: false };
}

function getEffectiveCheckoutAmount() {
  return evaluateAmountExpression(el.incomeInput.value);
}

const CALC_INPUT_FILTER = /[^0-9.+\-*×xX]/g;

function sanitizeCalcInput() {
  const raw = el.incomeInput.value;
  const cleaned = raw.replace(/,/g, '').replace(CALC_INPUT_FILTER, '');
  if (cleaned !== raw) {
    el.incomeInput.value = cleaned;
  }
}

function renderBillCalc() {
  const raw = el.incomeInput.value;
  if (!hasExpressionOperator(raw)) {
    el.calcPreview.classList.add('hidden');
    return;
  }
  const total = evaluateAmountExpression(raw);
  el.calcPreview.classList.remove('hidden');
  el.calcPreviewTotal.textContent = total ? formatMoney(total) : 'สูตรไม่ถูกต้อง';
}

/**
 * Collapses an expression like "20+50+75" into its total ("145").
 * Returns true if the input was an expression that got resolved.
 */
function resolveCalcExpression() {
  const raw = el.incomeInput.value;
  if (!hasExpressionOperator(raw)) return false;
  const total = evaluateAmountExpression(raw);
  if (!total) {
    showToast('สูตรคำนวณไม่ถูกต้อง', true);
    return true;
  }
  el.incomeInput.value = String(total);
  renderBillCalc();
  return true;
}

function addCurrentInputToBill() {
  const raw = el.incomeInput.value.trim();
  if (raw && !/[+\-*×xX]$/.test(raw)) {
    el.incomeInput.value = `${raw}+`;
  }
  renderBillCalc();
  focusIncome();
  const len = el.incomeInput.value.length;
  try {
    el.incomeInput.setSelectionRange(len, len);
  } catch {
    // ignore selection errors
  }
}

function clearBillCalc() {
  renderBillCalc();
}

function switchCheckoutTab(tab) {
  activeCheckoutTab = tab === 'cash' ? 'cash' : 'qr';
  const isQr = activeCheckoutTab === 'qr';
  el.qrPanel.classList.toggle('hidden', !isQr);
  el.cashPanel.classList.toggle('hidden', isQr);

  el.tabQrBtn.className = isQr
    ? 'py-2 text-sm font-semibold rounded-lg transition cursor-pointer bg-white text-[#113566] shadow-sm'
    : 'py-2 text-sm font-semibold rounded-lg transition cursor-pointer text-slate-500 hover:text-slate-700';
  el.tabCashBtn.className = !isQr
    ? 'py-2 text-sm font-semibold rounded-lg transition cursor-pointer bg-white text-slate-800 shadow-sm'
    : 'py-2 text-sm font-semibold rounded-lg transition cursor-pointer text-slate-500 hover:text-slate-700';

  if (isQr) {
    renderCheckoutQr();
  } else {
    updateCashChange();
    setTimeout(() => el.cashReceivedInput.focus(), 50);
  }
}

async function renderCheckoutQr() {
  const ppId = getPromptPayId();
  if (!isValidPromptPayId(ppId)) {
    el.qrMissingPrompt.classList.remove('hidden');
    el.qrCard.classList.add('hidden');
    return;
  }

  el.qrMissingPrompt.classList.add('hidden');

  if (!activeCheckoutAmount || activeCheckoutAmount <= 0) {
    el.qrCard.classList.add('hidden');
    return;
  }

  el.qrCard.classList.remove('hidden');

  const shopName = getShopName();
  if (shopName) {
    el.qrShopName.textContent = shopName;
    el.qrShopName.classList.remove('hidden');
  } else {
    el.qrShopName.classList.add('hidden');
  }

  el.qrTargetDisplay.textContent = `พร้อมเพย์: ${formatPromptPayDisplay(ppId)}`;
  el.qrAmountText.textContent = formatMoney(activeCheckoutAmount);

  try {
    const payload = generatePromptPayPayload(ppId, activeCheckoutAmount);
    await QRCode.toCanvas(el.qrCanvas, payload, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch (err) {
    showToast(`สร้าง QR ไม่สำเร็จ: ${err.message || err}`, true);
  }
}

function updateCashChange() {
  const raw = el.cashReceivedInput.value;
  const received = raw === '' ? null : Number.parseFloat(raw);
  if (received === null || !Number.isFinite(received) || received < 0) {
    el.cashChangeBox.className = 'rounded-xl p-3 bg-slate-50 border border-slate-200 flex items-center justify-between';
    el.cashChangeLabel.textContent = 'เงินทอน';
    el.cashChangeLabel.className = 'text-sm font-medium text-slate-600';
    el.cashChangeValue.textContent = formatMoney(0);
    el.cashChangeValue.className = 'text-2xl font-bold text-slate-800 tabular-nums';
    return;
  }

  const diffSatang = toSatang(received) - toSatang(activeCheckoutAmount);
  if (diffSatang >= 0) {
    el.cashChangeBox.className = 'rounded-xl p-3 bg-emerald-50 border border-emerald-200 flex items-center justify-between';
    el.cashChangeLabel.textContent = 'เงินทอน';
    el.cashChangeLabel.className = 'text-sm font-semibold text-emerald-800';
    el.cashChangeValue.textContent = formatMoney(fromSatang(diffSatang));
    el.cashChangeValue.className = 'text-2xl font-bold text-emerald-700 tabular-nums';
  } else {
    el.cashChangeBox.className = 'rounded-xl p-3 bg-amber-50 border border-amber-200 flex items-center justify-between';
    el.cashChangeLabel.textContent = 'รับเงินยังไม่ครบ (ขาด)';
    el.cashChangeLabel.className = 'text-sm font-semibold text-amber-800';
    el.cashChangeValue.textContent = formatMoney(fromSatang(-diffSatang));
    el.cashChangeValue.className = 'text-2xl font-bold text-amber-700 tabular-nums';
  }
}

function publishDisplay(mode, extra = {}) {
  displayPublisher.publish({
    mode,
    amount: extra.amount ?? activeCheckoutAmount,
    received: extra.received ?? null,
    method: extra.method ?? 'โอน',
    promptPayId: getPromptPayId(),
    shopName: getShopName(),
    ts: Date.now(),
  });
}

function getCashReceivedOrNull() {
  const raw = el.cashReceivedInput.value;
  if (raw === '') return null;
  const num = Number.parseFloat(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function syncCheckoutFromInput({ immediateQr = false } = {}) {
  if (!isCheckoutOpen) return;
  const amount = getEffectiveCheckoutAmount();
  activeCheckoutAmount = amount || 0;
  const hasAmount = activeCheckoutAmount > 0;

  el.checkoutAmountDisplay.textContent = formatMoney(activeCheckoutAmount);
  el.checkoutEmptyNotice.classList.toggle('hidden', hasAmount);
  el.confirmQrPayBtn.disabled = !hasAmount;
  el.confirmCashPayBtn.disabled = !hasAmount;

  updateCashChange();

  if (qrRefreshTimer) {
    clearTimeout(qrRefreshTimer);
    qrRefreshTimer = null;
  }

  if (activeCheckoutTab === 'qr') {
    if (immediateQr || !hasAmount) {
      renderCheckoutQr();
      publishDisplay(hasAmount ? 'qr' : 'idle');
    } else {
      qrRefreshTimer = setTimeout(() => {
        qrRefreshTimer = null;
        renderCheckoutQr();
        publishDisplay(activeCheckoutAmount > 0 ? 'qr' : 'idle');
      }, 250);
    }
  } else {
    publishDisplay(hasAmount ? 'cash' : 'idle', {
      received: getCashReceivedOrNull(),
    });
  }
}

function closeCheckoutPanel({ broadcastIdle = true } = {}) {
  isCheckoutOpen = false;
  if (qrRefreshTimer) {
    clearTimeout(qrRefreshTimer);
    qrRefreshTimer = null;
  }
  el.checkoutPanel.classList.add('hidden');
  if (broadcastIdle) {
    publishDisplay('idle', { amount: 0 });
  }
}

function openCheckoutPanel(tab = 'qr') {
  const amount = getEffectiveCheckoutAmount();
  if (!amount) {
    showToast('กรุณากรอกจำนวนเงินก่อน', true);
    focusIncome();
    return;
  }
  isCheckoutOpen = true;
  activeCheckoutAmount = amount;
  el.cashReceivedInput.value = '';
  el.checkoutPanel.classList.remove('hidden');
  switchCheckoutTab(tab);
  syncCheckoutFromInput({ immediateQr: true });
  el.checkoutPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function completeCheckoutPayment(method) {
  if (!activeCheckoutAmount || activeCheckoutAmount <= 0) return;
  const amount = activeCheckoutAmount;
  const label = method === 'โอน' ? 'ขายหน้าร้าน (โอน)' : 'ขายหน้าร้าน (เงินสด)';
  const prefs = getSoundPrefs();

  closeCheckoutPanel({ broadcastIdle: false });
  publishDisplay('paid', { amount, method });
  el.incomeInput.value = '';
  clearBillCalc();
  focusIncome();

  addTransactionOptimistic('รายรับ', 'ยอดขาย', label, amount);
  notifyPaymentReceived(amount, method, prefs);
  showToast(`รับเงิน${method} ${formatMoney(amount)} เรียบร้อย`);
}

function openSettings() {
  const prefs = getSoundPrefs();
  el.promptPayInput.value = getPromptPayId();
  el.shopNameInput.value = getShopName();
  el.chimeToggle.checked = prefs.chime;
  el.voiceToggle.checked = prefs.voice;
  el.apiUrlInput.value = getApiUrl();
  el.queueCountText.textContent = String(pendingQueue.length);
  el.settingsDialog.showModal();
}

function bindEvents() {
  el.incomeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = getEffectiveCheckoutAmount();
    if (!amount) {
      if (el.incomeInput.value.trim()) showToast('จำนวนเงินไม่ถูกต้อง', true);
      focusIncome();
      return;
    }
    el.incomeInput.value = '';
    clearBillCalc();
    if (isCheckoutOpen) closeCheckoutPanel();
    focusIncome();
    addTransactionOptimistic('รายรับ', 'ยอดขาย', 'ขายหน้าร้าน', amount);
    showToast(`บันทึกรายรับ ${formatMoney(amount)}`);
  });

  // Enter on an expression (e.g. 20+50+75) shows the total first; Enter again saves.
  el.incomeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      if (resolveCalcExpression()) {
        e.preventDefault();
        syncCheckoutFromInput({ immediateQr: true });
      }
    } else if (e.key === '=') {
      e.preventDefault();
      resolveCalcExpression();
      syncCheckoutFromInput({ immediateQr: true });
    }
  });

  el.incomeInput.addEventListener('input', () => {
    sanitizeCalcInput();
    renderBillCalc();
    syncCheckoutFromInput();
  });

  el.addBillItemBtn.addEventListener('click', addCurrentInputToBill);
  el.clearBillBtn.addEventListener('click', () => {
    el.incomeInput.value = '';
    clearBillCalc();
    syncCheckoutFromInput({ immediateQr: true });
    focusIncome();
  });

  el.openDisplayBtn.addEventListener('click', () => {
    if (isCheckoutOpen) {
      syncCheckoutFromInput({ immediateQr: true });
    } else {
      publishDisplay('idle', { amount: 0 });
    }
    displayPublisher.requestRefresh();
    const win = window.open('/display', 'shop-ledger-display', 'popup,width=960,height=640');
    if (!win) {
      showToast('ส่งคำสั่งรีเฟรชจอลูกค้าแล้ว (หากยังไม่เปิด กรุณาอนุญาต pop-up)', true);
      return;
    }
    showToast('รีเฟรชและเปิดหน้าจอลูกค้าแล้วครับ');
  });

  el.openQrBtn.addEventListener('click', () => openCheckoutPanel('qr'));
  el.openCashBtn.addEventListener('click', () => openCheckoutPanel('cash'));
  el.closeCheckoutBtn.addEventListener('click', () => {
    closeCheckoutPanel();
    focusIncome();
  });
  el.tabQrBtn.addEventListener('click', () => {
    switchCheckoutTab('qr');
    syncCheckoutFromInput({ immediateQr: true });
  });
  el.tabCashBtn.addEventListener('click', () => {
    switchCheckoutTab('cash');
    syncCheckoutFromInput({ immediateQr: true });
  });
  el.confirmQrPayBtn.addEventListener('click', () => completeCheckoutPayment('โอน'));
  el.confirmCashPayBtn.addEventListener('click', () => completeCheckoutPayment('เงินสด'));
  el.goSettingsForQrBtn.addEventListener('click', () => {
    openSettings();
    setTimeout(() => el.promptPayInput.focus(), 50);
  });

  el.cashReceivedInput.addEventListener('input', () => {
    updateCashChange();
    if (isCheckoutOpen && activeCheckoutTab === 'cash' && activeCheckoutAmount > 0) {
      publishDisplay('cash', { received: getCashReceivedOrNull() });
    }
  });
  el.cashReceivedInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (!activeCheckoutAmount || activeCheckoutAmount <= 0) return;
    const received = Number.parseFloat(el.cashReceivedInput.value);
    if (Number.isFinite(received) && toSatang(received) >= toSatang(activeCheckoutAmount)) {
      e.preventDefault();
      completeCheckoutPayment('เงินสด');
    }
  });
  el.cashPanel.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-cash]');
    if (!btn) return;
    const val = btn.getAttribute('data-quick-cash');
    el.cashReceivedInput.value = val === 'exact' ? String(activeCheckoutAmount) : val;
    updateCashChange();
    if (isCheckoutOpen && activeCheckoutTab === 'cash' && activeCheckoutAmount > 0) {
      publishDisplay('cash', { received: getCashReceivedOrNull() });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isCheckoutOpen && !el.settingsDialog.open) {
      closeCheckoutPanel();
      focusIncome();
    }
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
    syncFilterDateVisibility();
    visibleLimit = PAGE_SIZE;
    renderAll();
  });

  el.filterDateInput.addEventListener('change', () => {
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

  el.testSoundBtn.addEventListener('click', () => {
    notifyPaymentReceived(120, 'โอน', {
      chime: el.chimeToggle.checked,
      voice: el.voiceToggle.checked,
    });
  });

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

    const rawPromptPay = el.promptPayInput.value.trim();
    const normalizedPromptPay = normalizePromptPayId(rawPromptPay);
    if (rawPromptPay && !isValidPromptPayId(normalizedPromptPay)) {
      showToast('เลขพร้อมเพย์ไม่ถูกต้อง (เบอร์ 10 หลัก, บัตร/ภาษี 13 หลัก หรือ e-Wallet 15 หลัก)', true);
      return;
    }

    const shopName = el.shopNameInput.value.trim();
    const soundPrefs = {
      chime: el.chimeToggle.checked,
      voice: el.voiceToggle.checked,
    };

    try {
      if (nextUrl) {
        localStorage.setItem(API_URL_STORAGE_KEY, nextUrl);
      } else {
        localStorage.removeItem(API_URL_STORAGE_KEY);
      }
      if (normalizedPromptPay) {
        localStorage.setItem(PROMPTPAY_STORAGE_KEY, normalizedPromptPay);
      } else {
        localStorage.removeItem(PROMPTPAY_STORAGE_KEY);
      }
      if (shopName) {
        localStorage.setItem(SHOP_NAME_STORAGE_KEY, shopName);
      } else {
        localStorage.removeItem(SHOP_NAME_STORAGE_KEY);
      }
      localStorage.setItem(SOUND_PREFS_STORAGE_KEY, JSON.stringify(soundPrefs));
    } catch {
      // ignore
    }
    el.settingsDialog.close();
    if (isCheckoutOpen) {
      syncCheckoutFromInput({ immediateQr: true });
    } else {
      publishDisplay('idle', { amount: 0 });
    }
    showToast('บันทึกการตั้งค่าแล้ว');
    syncFromServer(true);
  });

  el.searchInput?.addEventListener('input', () => {
    visibleLimit = PAGE_SIZE;
    renderAll();
  });

  const openSidebar = () => {
    el.appSidebar?.classList.remove('-translate-x-full');
    el.sidebarBackdrop?.classList.remove('hidden');
  };
  const closeSidebar = () => {
    el.appSidebar?.classList.add('-translate-x-full');
    el.sidebarBackdrop?.classList.add('hidden');
  };
  el.mobileMenuBtn?.addEventListener('click', openSidebar);
  el.closeSidebarBtn?.addEventListener('click', closeSidebar);
  el.sidebarBackdrop?.addEventListener('click', closeSidebar);

  const navButtons = document.querySelectorAll('[data-nav]');
  const setActiveNav = (activeKey) => {
    navButtons.forEach((btn) => {
      const isMatch = btn.getAttribute('data-nav') === activeKey;
      btn.className = isMatch
        ? 'nav-item-active w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium transition cursor-pointer text-left'
        : 'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-white/80 hover:text-white hover:bg-white/10 font-medium transition cursor-pointer text-left';
    });
  };
  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-nav');
      setActiveNav(target);
      closeSidebar();
      if (target === 'overview') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (target === 'income') {
        el.incomeForm?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(focusIncome, 150);
      } else if (target === 'expense') {
        document.getElementById('expenseSection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => el.waterInput?.focus(), 150);
      } else if (target === 'history') {
        document.getElementById('historySection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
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
  el.filterSelect.value = 'today';
  syncFilterDateVisibility();
  updateTodayDateBadge();
  bindEvents();
  renderAll();
  focusIncome();
  syncFromServer(false);
  registerServiceWorker();
}

init();
