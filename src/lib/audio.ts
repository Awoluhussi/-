// Audio feedback & Amharic Voice TTS player (backed by server-cached Gemini 3.8 TTS WAV clips).
// Uses a single persistent HTMLAudioElement unlocked on first user gesture for Telegram WebView reliability.

let sharedAudioCtx: AudioContext | null = null;
let sharedAudioEl: HTMLAudioElement | null = null;
let unlocked = false;
const clientAudioCache = new Map<string, string>(); // key -> data URL

// Tiny valid silent WAV used to unlock HTMLAudioElement inside mobile WebViews (Telegram Android/iOS).
const SILENT_WAV_DATA_URL =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function getSharedAudioEl(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = 'auto';
  }
  return sharedAudioEl;
}

export function unlockAudio(): void {
  getAudioCtx();
  const el = getSharedAudioEl();
  if (el && !unlocked) {
    unlocked = true;
    const prevSrc = el.src;
    el.src = SILENT_WAV_DATA_URL;
    el.volume = 0;
    const p = el.play();
    if (p) {
      p.then(() => {
        el.pause();
        el.currentTime = 0;
        el.volume = 1;
        if (prevSrc && prevSrc !== SILENT_WAV_DATA_URL) el.src = prevSrc;
      }).catch(() => {
        el.volume = 1;
      });
    } else {
      el.volume = 1;
    }
  }
}

export function stopAllAudio(): void {
  if (sharedAudioEl) {
    try {
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function playChime(kind: 'ball' | 'daub' | 'win' | 'error'): void {
  const ctx = getAudioCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (
    freq: number,
    start: number,
    duration: number,
    type: OscillatorType,
    gainVal: number
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  };

  if (kind === 'ball') {
    playTone(587.33, now, 0.14, 'triangle', 0.15);
    playTone(880, now + 0.08, 0.24, 'sine', 0.13);
  } else if (kind === 'daub') {
    playTone(720, now, 0.09, 'sine', 0.1);
  } else if (kind === 'error') {
    playTone(220, now, 0.12, 'sawtooth', 0.08);
    playTone(175, now + 0.09, 0.16, 'sawtooth', 0.07);
  } else if (kind === 'win') {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      playTone(n, now + idx * 0.1, 0.42, 'triangle', 0.16);
    });
  }
}

function speakBrowserFallback(phrase: string): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(phrase);
    const voices = window.speechSynthesis.getVoices();
    const amVoice = voices.find((v) => v.lang.toLowerCase().startsWith('am'));
    if (amVoice) utter.voice = amVoice;
    utter.lang = 'am-ET';
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export async function playAmharicVoice(options: {
  kind: 'number' | 'winner' | 'start';
  number?: number;
  fallbackPhrase: string;
}): Promise<'gemini' | 'fallback' | 'muted'> {
  const key = options.kind === 'number' ? `num:${options.number}` : `event:${options.kind}`;

  stopAllAudio();

  let dataUrl = clientAudioCache.get(key);
  if (!dataUrl) {
    try {
      const resp = await fetch('/api/tts/amharic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: options.kind,
          number: options.number,
        }),
      });
      if (!resp.ok) {
        const ok = speakBrowserFallback(options.fallbackPhrase);
        return ok ? 'fallback' : 'muted';
      }
      const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64) {
        const ok = speakBrowserFallback(options.fallbackPhrase);
        return ok ? 'fallback' : 'muted';
      }
      dataUrl = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
      clientAudioCache.set(key, dataUrl);
    } catch {
      const ok = speakBrowserFallback(options.fallbackPhrase);
      return ok ? 'fallback' : 'muted';
    }
  }

  const el = getSharedAudioEl();
  if (!el) return 'muted';

  try {
    el.src = dataUrl;
    el.volume = 1;
    el.currentTime = 0;
    await el.play();
    return 'gemini';
  } catch {
    const ok = speakBrowserFallback(options.fallbackPhrase);
    return ok ? 'fallback' : 'muted';
  }
}
