/**
 * Lightweight Web Audio API chime + optional Thai TTS announcement
 * for payment confirmation feedback (works fully offline, no audio files needed).
 */

let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playPaymentChime() {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [
    { freq: 880, start: 0, dur: 0.14, gain: 0.16 }, // A5
    { freq: 1318.51, start: 0.11, dur: 0.28, gain: 0.18 }, // E6
  ];

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.start);

    g.gain.setValueAtTime(0.0001, now + n.start);
    g.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now + n.start);
    osc.stop(now + n.start + n.dur + 0.02);
  }
}

export function speakThaiAmount(amount, method = 'โอน') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return;

    const satang = Math.round(num * 100);
    const baht = Math.floor(satang / 100);
    const rem = satang % 100;
    const amountText = rem > 0 ? `${baht} บาท ${rem} สตางค์` : `${baht} บาท`;
    const prefix = method === 'เงินสด' ? 'รับเงินสด' : 'ได้รับเงินโอน';
    const utter = new SpeechSynthesisUtterance(`${prefix} ${amountText}`);
    utter.lang = 'th-TH';
    utter.rate = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on restricted devices
  }
}

export function notifyPaymentReceived(amount, method, { chime = true, voice = false } = {}) {
  if (chime) playPaymentChime();
  if (voice) {
    // Slight delay so the chime rings cleanly before voice starts
    setTimeout(() => speakThaiAmount(amount, method), chime ? 240 : 0);
  }
}
