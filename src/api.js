const DEFAULT_TIMEOUT_MS = 15000;

export function isValidGasUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' && u.pathname.endsWith('/exec');
  } catch {
    return false;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonResponse(res) {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const trimmed = text.trim();
  if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
    const err = new Error('Apps Script ยังไม่ได้อัปเดตเป็น JSON API (กรุณาวาง apps-script/Code.gs แล้ว Deploy เวอร์ชันใหม่)');
    err.code = 'NOT_JSON_API';
    throw err;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new Error('ข้อมูลจาก API ไม่ใช่ JSON ที่ถูกต้อง');
  }
}

export async function apiGetTransactions(apiUrl) {
  const sep = apiUrl.includes('?') ? '&' : '?';
  const url = `${apiUrl}${sep}action=list&_t=${Date.now()}`;
  const res = await fetchWithTimeout(url, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });
  const data = await parseJsonResponse(res);
  if (Array.isArray(data)) return data;
  if (data && data.ok === false) {
    throw new Error(data.error || 'ดึงข้อมูลไม่สำเร็จ');
  }
  if (Array.isArray(data?.data)) return data.data;
  throw new Error('รูปแบบข้อมูลจาก API ไม่ถูกต้อง');
}

/**
 * Uses text/plain;charset=utf-8 to avoid CORS preflight OPTIONS requests,
 * which Google Apps Script web apps do not answer.
 */
export async function apiPostAction(apiUrl, body) {
  const res = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(body),
  });
  const data = await parseJsonResponse(res);
  if (data && data.ok === false) {
    throw new Error(data.error || 'ดำเนินการไม่สำเร็จ');
  }
  return data;
}
