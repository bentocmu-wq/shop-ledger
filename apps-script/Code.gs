/**
 * ระบบบันทึกรายรับ-รายจ่ายร้านค้า — Fast Google Apps Script JSON API
 *
 * วิธีติดตั้ง:
 * 1. เปิดโปรเจกต์ Google Apps Script ที่ผูกกับ Google Sheet เดิมของคุณ
 * 2. วางโค้ดนี้แทนที่ Code.gs แล้วกด Save
 * 3. กด Deploy -> Manage deployments -> Edit (รูปดินสอ) -> Version: New version -> Deploy
 *    (หรือ Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone)
 * 4. คัดลอก Web App URL (ลงท้ายด้วย /exec) ไปใส่ใน Environment Variable ชื่อ VITE_GAS_API_URL บน Vercel
 *    หรือกดปุ่ม "⚙️ ตั้งค่า" บนหน้าเว็บแล้ววาง URL ได้ทันที
 */

const SHEET_NAME = ''; // ปล่อยว่างเพื่อใช้ชีตแรก หรือระบุชื่อชีต เช่น 'Transactions'
const CACHE_KEY = 'tx_list_cache_v1';
const CACHE_TTL_SEC = 30;
const TIMEZONE = 'Asia/Bangkok';
const HEADERS = ['id', 'date', 'type', 'category', 'title', 'amount'];

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = SHEET_NAME ? ss.getSheetByName(SHEET_NAME) : ss.getSheets()[0];
  if (!sheet) {
    throw new Error('ไม่พบชีตสำหรับเก็บข้อมูล');
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
  }
  return sheet;
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function clearCache_() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY);
  } catch (e) {
    // ignore cache errors
  }
}

function formatDateValue_(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  }
  return String(val || '');
}

/**
 * HTTP GET: /exec?action=list
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'list';
    if (action === 'ping') {
      return jsonResponse_({ ok: true, status: 'alive', time: formatDateValue_(new Date()) });
    }
    const data = getTransactions();
    return jsonResponse_({ ok: true, data: data });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

/**
 * HTTP POST: body JSON (ส่งเป็น Content-Type: text/plain;charset=utf-8 เพื่อหลีกเลี่ยง CORS preflight)
 * - { action: 'add', id, date, type, category, title, amount }
 * - { action: 'delete', id }
 */
function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || '').trim();

    if (action === 'add') {
      const result = addTransaction(body);
      return jsonResponse_(result);
    }

    if (action === 'delete') {
      const result = deleteTransaction(body.id);
      return jsonResponse_(result);
    }

    return jsonResponse_({ ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

/**
 * ดึงรายการทั้งหมด (มี CacheService 30 วินาที ช่วยลดเวลาอ่านจาก Sheet)
 */
function getTransactions() {
  const cache = CacheService.getScriptCache();
  try {
    const cached = cache.get(CACHE_KEY);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch (e) {
    // fallback to reading sheet
  }

  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }

  const values = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  const list = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (!row[0] && !row[1] && !row[5]) continue;
    list.push({
      id: String(row[0] || ''),
      date: formatDateValue_(row[1]),
      type: String(row[2] || ''),
      category: String(row[3] || ''),
      title: String(row[4] || ''),
      amount: Number(row[5]) || 0,
    });
  }

  try {
    const serialized = JSON.stringify(list);
    // CacheService limit per key is 100 KB
    if (serialized.length < 95000) {
      cache.put(CACHE_KEY, serialized, CACHE_TTL_SEC);
    }
  } catch (e) {
    // ignore cache write errors
  }

  return list;
}

/**
 * เพิ่มรายการใหม่ (idempotent ตาม id และใช้ LockService ป้องกันข้อมูลชนกัน)
 */
function addTransaction(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('ข้อมูลไม่ถูกต้อง');
  }

  const amount = Number(payload.amount);
  if (!isFinite(amount) || amount <= 0) {
    throw new Error('จำนวนเงินต้องมากกว่า 0');
  }

  const id = String(payload.id || Utilities.getUuid()).trim();
  const dateStr = payload.date ? String(payload.date).trim() : formatDateValue_(new Date());
  const type = String(payload.type || 'รายรับ').trim().slice(0, 40);
  const category = String(payload.category || 'ยอดขาย').trim().slice(0, 60);
  const title = String(payload.title || category).trim().slice(0, 120);
  const roundedAmount = Math.round(amount * 100) / 100;

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getSheet_();
    const lastRow = sheet.getLastRow();

    // Idempotency check: prevent duplicate rows if offline queue retries
    if (lastRow > 1) {
      const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = idValues.length - 1; i >= 0; i--) {
        if (String(idValues[i][0]) === id) {
          return { ok: true, id: id, duplicate: true };
        }
      }
    }

    sheet.appendRow([id, dateStr, type, category, title, roundedAmount]);
    clearCache_();
    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

/**
 * ลบรายการตาม id (ใช้ LockService ป้องกันลบผิดแถวตอนมีหลายคนใช้งาน)
 */
function deleteTransaction(id) {
  const targetId = String(id || '').trim();
  if (!targetId) {
    throw new Error('ไม่พบรหัสรายการที่ต้องการลบ');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = getSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return { ok: true, deleted: false };
    }

    const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = idValues.length - 1; i >= 0; i--) {
      if (String(idValues[i][0]) === targetId) {
        sheet.deleteRow(i + 2);
        clearCache_();
        return { ok: true, deleted: true, id: targetId };
      }
    }
    return { ok: true, deleted: false, id: targetId };
  } finally {
    lock.releaseLock();
  }
}
