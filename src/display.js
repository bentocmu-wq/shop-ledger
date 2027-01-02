import QRCode from 'qrcode';
import { subscribeDisplayState } from './display-sync.js';
import { formatPromptPayDisplay, isValidPromptPayId, generatePromptPayPayload } from './promptpay.js';

const moneyFmt = new Intl.NumberFormat('th-TH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatMoney = (num) => `฿${moneyFmt.format(Number(num || 0))}`;

const el = {
  wakeBadge: document.getElementById('wakeBadge'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  idleView: document.getElementById('idleView'),
  idleShopName: document.getElementById('idleShopName'),
  idleSubtitle: document.getElementById('idleSubtitle'),
  idleClock: document.getElementById('idleClock'),
  qrView: document.getElementById('qrView'),
  qrViewShopName: document.getElementById('qrViewShopName'),
  qrViewAmount: document.getElementById('qrViewAmount'),
  qrViewTarget: document.getElementById('qrViewTarget'),
  qrViewMissing: document.getElementById('qrViewMissing'),
  qrViewCanvas: document.getElementById('qrViewCanvas'),
  cashView: document.getElementById('cashView'),
  cashViewShopName: document.getElementById('cashViewShopName'),
  cashViewAmount: document.getElementById('cashViewAmount'),
  cashViewDetail: document.getElementById('cashViewDetail'),
  cashViewReceived: document.getElementById('cashViewReceived'),
  cashViewChangeCard: document.getElementById('cashViewChangeCard'),
  cashViewChangeLabel: document.getElementById('cashViewChangeLabel'),
  cashViewChange: document.getElementById('cashViewChange'),
  paidView: document.getElementById('paidView'),
  paidViewAmount: document.getElementById('paidViewAmount'),
  paidViewMethod: document.getElementById('paidViewMethod'),
};

let paidResetTimer = null;
let wakeLock = null;
let lastQrSignature = '';
let lastShopName = '';

function showOnly(targetView) {
  el.idleView.classList.toggle('hidden', targetView !== el.idleView);
  el.qrView.classList.toggle('hidden', targetView !== el.qrView);
  el.cashView.classList.toggle('hidden', targetView !== el.cashView);
  el.paidView.classList.toggle('hidden', targetView !== el.paidView);
}

function updateShopLabels(shopName) {
  const name = String(shopName || '').trim();
  lastShopName = name;
  if (name) {
    el.idleShopName.textContent = name;
    el.idleSubtitle.textContent = 'ยินดีต้อนรับครับ';
    el.qrViewShopName.textContent = name;
    el.qrViewShopName.classList.remove('hidden');
    el.cashViewShopName.textContent = name;
    el.cashViewShopName.classList.remove('hidden');
  } else {
    el.idleShopName.textContent = 'บุญเจริญพาณิชย์';
    el.idleSubtitle.textContent = 'ยินดีต้อนรับครับ';
    el.qrViewShopName.textContent = 'บุญเจริญพาณิชย์';
    el.qrViewShopName.classList.remove('hidden');
    el.cashViewShopName.textContent = 'บุญเจริญพาณิชย์';
    el.cashViewShopName.classList.remove('hidden');
  }
}

async function renderQrView(state) {
  showOnly(el.qrView);
  updateShopLabels(state.shopName);
  el.qrViewAmount.textContent = formatMoney(state.amount);

  if (!isValidPromptPayId(state.promptPayId) || state.amount <= 0) {
    el.qrViewTarget.textContent = '';
    el.qrViewMissing.classList.remove('hidden');
    el.qrViewCanvas.classList.add('hidden');
    lastQrSignature = '';
    return;
  }

  el.qrViewMissing.classList.add('hidden');
  el.qrViewCanvas.classList.remove('hidden');
  el.qrViewTarget.textContent = `พร้อมเพย์: ${formatPromptPayDisplay(state.promptPayId)}`;

  const sig = `${state.promptPayId}:${state.amount}`;
  if (sig === lastQrSignature) return;
  lastQrSignature = sig;

  try {
    const payload = generatePromptPayPayload(state.promptPayId, state.amount);
    await QRCode.toCanvas(el.qrViewCanvas, payload, {
      width: 300,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch {
    el.qrViewMissing.classList.remove('hidden');
    el.qrViewCanvas.classList.add('hidden');
  }
}

function renderCashView(state) {
  showOnly(el.cashView);
  updateShopLabels(state.shopName);
  el.cashViewAmount.textContent = formatMoney(state.amount);

  if (state.received !== null && state.received >= 0) {
    el.cashViewDetail.classList.remove('hidden');
    el.cashViewReceived.textContent = formatMoney(state.received);
    const change = Number(state.change ?? 0);
    if (change >= 0) {
      el.cashViewChangeCard.className = 'bg-emerald-50 border border-emerald-200 rounded-2xl p-4';
      el.cashViewChangeLabel.className = 'text-xs sm:text-sm text-emerald-800 font-medium';
      el.cashViewChangeLabel.textContent = 'เงินทอน';
      el.cashViewChange.className = 'text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums mt-1';
      el.cashViewChange.textContent = formatMoney(change);
    } else {
      el.cashViewChangeCard.className = 'bg-amber-50 border border-amber-200 rounded-2xl p-4';
      el.cashViewChangeLabel.className = 'text-xs sm:text-sm text-amber-800 font-medium';
      el.cashViewChangeLabel.textContent = 'ยังขาดอีก';
      el.cashViewChange.className = 'text-2xl sm:text-3xl font-bold text-amber-700 tabular-nums mt-1';
      el.cashViewChange.textContent = formatMoney(-change);
    }
  } else {
    el.cashViewDetail.classList.add('hidden');
  }
}

function renderPaidView(state) {
  showOnly(el.paidView);
  updateShopLabels(state.shopName);
  el.paidViewAmount.textContent = formatMoney(state.amount);
  const label = state.method === 'เงินสด' ? 'รับเงินสดเรียบร้อย' : 'รับเงินโอนเรียบร้อย';
  el.paidViewMethod.textContent = `${label} • ขอบคุณที่ใช้บริการครับ`;

  if (paidResetTimer) clearTimeout(paidResetTimer);
  paidResetTimer = setTimeout(() => {
    paidResetTimer = null;
    showOnly(el.idleView);
    updateShopLabels(lastShopName);
  }, 4500);
}

function handleDisplayState(state) {
  if (paidResetTimer && state.mode !== 'paid') {
    clearTimeout(paidResetTimer);
    paidResetTimer = null;
  }

  if (state.mode === 'qr') {
    renderQrView(state);
  } else if (state.mode === 'cash') {
    renderCashView(state);
  } else if (state.mode === 'paid') {
    renderPaidView(state);
  } else {
    showOnly(el.idleView);
    updateShopLabels(state.shopName);
    lastQrSignature = '';
  }
}

function updateClock() {
  const now = new Date();
  el.idleClock.textContent = now.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    el.wakeBadge.classList.remove('hidden');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
    });
  } catch {
    // Ignore when blocked or unsupported
  }
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

el.fullscreenBtn.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  el.fullscreenBtn.textContent = document.fullscreenElement ? '✕ ออกเต็มจอ' : '⛶ เต็มจอ';
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !wakeLock) {
    requestWakeLock();
  }
});

updateClock();
setInterval(updateClock, 1000);
requestWakeLock();
subscribeDisplayState(handleDisplayState, {
  onRefresh: () => window.location.reload(),
});
