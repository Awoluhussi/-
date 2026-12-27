// Audio feedback & Amharic Voice TTS player (backed by server-cached Gemini 3.8 TTS WAV clips).

let sharedAudioCtx: AudioContext | null = null;
let currentAudioEl: HTMLAudioElement | null = null;
const clientAudioCache = new Map<string, string>(); // key -> object/data URL

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockAudio(): void {
  getAudioCtx();
}

export function playChime(kind: 'ball' | 'daub' | 'win' | 'error'): void {
  const ctx = getAudioCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playTone = (freq: number, start: number, duration: number, type: OscillatorType, gainVal: number) => {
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
    playTone(587.33, now, 0.14, 'triangle', 0.14);
    playTone(880, now + 0.08, 0.24, 'sine', 0.12);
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

function speakBrowserFallback(phrase: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(phrase);
    utter.lang = 'am-ET';
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore if synthesis is unavailable
  }
}

export async function playAmharicVoice(options: {
  kind: 'number' | 'winner' | 'start';
  number?: number;
  fallbackPhrase: string;
}): Promise<'gemini' | 'fallback'> {
  const key = options.kind === 'number' ? `num:${options.number}` : `event:${options.kind}`;

  // Stop previous clip cleanly
  if (currentAudioEl) {
    currentAudioEl.pause();
    currentAudioEl = null;
  }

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
        speakBrowserFallback(options.fallbackPhrase);
        return 'fallback';
      }
      const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
      if (!data.audioBase64) {
        speakBrowserFallback(options.fallbackPhrase);
        return 'fallback';
      }
      dataUrl = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
      clientAudioCache.set(key, dataUrl);
    } catch {
      speakBrowserFallback(options.fallbackPhrase);
      return 'fallback';
    }
  }

  try {
    const audio = new Audio(dataUrl);
    currentAudioEl = audio;
    await audio.play();
    return 'gemini';
  } catch {
    // Autoplay blocked or transient play failure
    return 'fallback';
  }
}
