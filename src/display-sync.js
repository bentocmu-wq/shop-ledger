/**
 * Shared client-side synchronization between the cashier screen and the
 * secondary customer-facing display (/display) using BroadcastChannel
 * with localStorage persistence/storage-event fallback.
 *
 * Works 100% offline with 0ms latency on the same computer/browser profile
 * (ideal for Extended Monitor setups such as a Huawei MatePad as Display 2).
 */

export const DISPLAY_CHANNEL_NAME = 'shop_ledger_customer_display_v1';
export const DISPLAY_STATE_KEY = 'shop_ledger_display_state_v1';
export const DISPLAY_REFRESH_KEY = 'shop_ledger_display_refresh_v1';

export function buildDisplayState(input = {}) {
  const mode = input.mode === 'qr' || input.mode === 'cash' || input.mode === 'paid' ? input.mode : 'idle';
  const amount = Number.isFinite(Number(input.amount)) && Number(input.amount) > 0 ? Math.round(Number(input.amount) * 100) / 100 : 0;
  const received =
    input.received !== null && input.received !== undefined && input.received !== '' && Number.isFinite(Number(input.received)) && Number(input.received) >= 0
      ? Math.round(Number(input.received) * 100) / 100
      : null;
  const change =
    received !== null && amount > 0
      ? Math.round((received - amount) * 100) / 100
      : null;

  return {
    mode,
    amount,
    received,
    change,
    method: input.method === 'เงินสด' ? 'เงินสด' : 'โอน',
    promptPayId: String(input.promptPayId ?? '').trim(),
    shopName: String(input.shopName ?? '').trim(),
    ts: Number.isFinite(Number(input.ts)) ? Number(input.ts) : Date.now(),
  };
}

export function createDisplayPublisher() {
  let channel = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(DISPLAY_CHANNEL_NAME);
    } catch {
      channel = null;
    }
  }

  return {
    publish(rawState) {
      const state = buildDisplayState(rawState);
      try {
        localStorage.setItem(DISPLAY_STATE_KEY, JSON.stringify(state));
      } catch {
        // ignore storage errors
      }
      if (channel) {
        try {
          channel.postMessage(state);
        } catch {
          // ignore channel errors
        }
      }
      return state;
    },
    requestRefresh() {
      const ts = Date.now();
      const msg = { command: 'refresh', ts };
      try {
        localStorage.setItem(DISPLAY_REFRESH_KEY, String(ts));
      } catch {
        // ignore storage errors
      }
      if (channel) {
        try {
          channel.postMessage(msg);
        } catch {
          // ignore channel errors
        }
      }
      return ts;
    },
    close() {
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
        channel = null;
      }
    },
  };
}

export function readLastDisplayState() {
  try {
    const raw = localStorage.getItem(DISPLAY_STATE_KEY);
    if (!raw) return null;
    return buildDisplayState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function subscribeDisplayState(onState, { onRefresh } = {}) {
  let channel = null;
  let lastTs = 0;
  const loadedAt = Date.now();

  const triggerRefresh = (ts) => {
    if (typeof onRefresh !== 'function') return;
    if (Number.isFinite(Number(ts)) && Number(ts) <= loadedAt) return;
    onRefresh();
  };

  const deliver = (raw) => {
    if (!raw) return;
    if (raw.command === 'refresh') {
      triggerRefresh(raw.ts);
      return;
    }
    const state = buildDisplayState(raw);
    if (state.ts < lastTs) return;
    lastTs = state.ts;
    onState(state);
  };

  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(DISPLAY_CHANNEL_NAME);
      channel.addEventListener('message', (event) => deliver(event.data));
    } catch {
      channel = null;
    }
  }

  const handleStorage = (event) => {
    if (event.key === DISPLAY_REFRESH_KEY && event.newValue) {
      triggerRefresh(Number(event.newValue));
      return;
    }
    if (event.key !== DISPLAY_STATE_KEY || !event.newValue) return;
    try {
      deliver(JSON.parse(event.newValue));
    } catch {
      // ignore invalid JSON
    }
  };
  window.addEventListener('storage', handleStorage);

  // Immediately deliver the latest persisted state on open
  const initial = readLastDisplayState();
  if (initial) {
    deliver(initial);
  } else {
    onState(buildDisplayState({ mode: 'idle' }));
  }

  return () => {
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      try {
        channel.close();
      } catch {
        // ignore
      }
    }
  };
}
