/**
 * Zero-dependency EMVCo PromptPay QR payload generator.
 * Supports Thai mobile numbers (10 digits), Citizen/Tax IDs (13 digits),
 * and e-Wallet IDs (15 digits), with optional exact THB amount.
 */

const PROMPTPAY_AID = 'A000000677010111';

function tlv(id, value) {
  const str = String(value);
  const len = String(str.length).padStart(2, '0');
  return `${id}${len}${str}`;
}

export function crc16Ccitt(input) {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function normalizePromptPayId(raw) {
  return String(raw ?? '').replace(/\D/g, '');
}

export function getPromptPayTargetType(raw) {
  const digits = normalizePromptPayId(raw);
  if (digits.length === 10 && digits.startsWith('0')) return 'mobile';
  if (digits.length === 13) return 'taxId';
  if (digits.length === 15) return 'eWallet';
  return null;
}

export function isValidPromptPayId(raw) {
  return getPromptPayTargetType(raw) !== null;
}

export function formatPromptPayDisplay(raw) {
  const digits = normalizePromptPayId(raw);
  const type = getPromptPayTargetType(digits);
  if (type === 'mobile') {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (type === 'taxId') {
    return `${digits.slice(0, 1)}-${digits.slice(1, 5)}-${digits.slice(5, 10)}-${digits.slice(10, 12)}-${digits.slice(12)}`;
  }
  if (type === 'eWallet') {
    return `${digits.slice(0, 5)}-${digits.slice(5, 10)}-${digits.slice(10)}`;
  }
  return String(raw ?? '').trim();
}

function encodeTargetSubfield(raw) {
  const digits = normalizePromptPayId(raw);
  const type = getPromptPayTargetType(digits);
  if (type === 'mobile') {
    // 0066 + mobile without leading 0 (13 digits total)
    const intl = `0066${digits.slice(1)}`;
    return tlv('01', intl);
  }
  if (type === 'taxId') {
    return tlv('02', digits);
  }
  if (type === 'eWallet') {
    return tlv('03', digits);
  }
  throw new Error('เลขพร้อมเพย์ไม่ถูกต้อง (รองรับเบอร์โทร 10 หลัก, เลขบัตร/ภาษี 13 หลัก หรือ e-Wallet 15 หลัก)');
}

/**
 * Generates an EMVCo PromptPay QR string with CRC16 checksum.
 * @param {string} rawId - Thai phone, Citizen/Tax ID, or e-Wallet ID
 * @param {number|null|undefined} amount - Optional exact THB amount (> 0)
 * @returns {string} EMVCo payload ready to encode into a QR code
 */
export function generatePromptPayPayload(rawId, amount) {
  const targetField = encodeTargetSubfield(rawId);
  const merchantInfo = tlv('00', PROMPTPAY_AID) + targetField;

  const hasAmount = Number.isFinite(Number(amount)) && Number(amount) > 0;
  const pointOfInitiation = hasAmount ? '12' : '11';

  let payload = '';
  payload += tlv('00', '01'); // Payload Format Indicator
  payload += tlv('01', pointOfInitiation); // 11=static, 12=dynamic
  payload += tlv('29', merchantInfo); // Merchant Account Information (PromptPay)
  payload += tlv('58', 'TH'); // Country Code
  payload += tlv('53', '764'); // Currency Code (THB)

  if (hasAmount) {
    const formattedAmount = (Math.round(Number(amount) * 100) / 100).toFixed(2);
    payload += tlv('54', formattedAmount);
  }

  payload += '6304'; // CRC tag + length
  payload += crc16Ccitt(payload);
  return payload;
}
