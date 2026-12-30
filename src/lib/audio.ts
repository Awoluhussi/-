// Audio feedback & Amharic Voice TTS player (backed by server-cached Gemini 3.8 TTS WAV clips).
// Primary playback uses Web Audio API (AudioContext.decodeAudioData + AudioBufferSourceNode)
// so async WebSocket ball calls play reliably on iOS Safari, Android Chrome, and Telegram WebView
// once unlocked by the user's first tap anywhere in the app.
// Falls back cleanly to a Blob-backed HTMLAudioElement and finally Web SpeechSynthesis.

import { DEFAULT_AMHARIC_VOICE, type AmharicVoiceId } from '../shared/bingo';

let sharedAudioCtx: AudioContext | null = null;
let sharedAudioEl: HTMLAudioElement | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeBlobUrl: string | null = null;
let audioElUnlocked = false;
let latestRequestId = 0;

const decodedBufferCache = new Map<string, AudioBuffer>();
const rawBytesCache = new Map<string, ArrayBuffer>();

export type VoicePlayResult = 'gemini' | 'fallback' | 'quota' | 'muted';

interface QueuedVoiceItem {
  options: {
    kind: 'number' | 'winner' | 'start';
    number?: number;
    voice?: AmharicVoiceId;
    fallbackPhrase: string;
  };
  resolve: (result: VoicePlayResult) => void;
}

const voiceQueue: QueuedVoiceItem[] = [];
let queueRunning = false;

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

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
  const ctx = getAudioCtx();
  if (ctx) {
    // Playing a 1-sample silent buffer inside a user gesture reliably unlocks Web Audio on iOS & Telegram.
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }
  }

  // Only prime HTMLAudioElement once when nothing real is playing — never interrupt active playback!
  const el = getSharedAudioEl();
  if (el && !audioElUnlocked && el.paused && !el.src) {
    audioElUnlocked = true;
    try {
      el.volume = 1;
      el.muted = false;
    } catch {
      // ignore
    }
  }
}

export function stopAllAudio(): void {
  latestRequestId += 1;
  while (voiceQueue.length > 0) {
    const item = voiceQueue.shift();
    item?.resolve('muted');
  }

  if (activeBufferSource) {
    try {
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // ignore
    }
    activeBufferSource = null;
  }

  if (sharedAudioEl) {
    try {
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
  }

  if (activeBlobUrl) {
    try {
      URL.revokeObjectURL(activeBlobUrl);
    } catch {
      // ignore
    }
    activeBlobUrl = null;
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
    playTone(587.33, now, 0.14, 'triangle', 0.16);
    playTone(880, now + 0.08, 0.24, 'sine', 0.14);
  } else if (kind === 'daub') {
    playTone(720, now, 0.09, 'sine', 0.11);
  } else if (kind === 'error') {
    playTone(220, now, 0.12, 'sawtooth', 0.09);
    playTone(175, now + 0.09, 0.16, 'sawtooth', 0.08);
  } else if (kind === 'win') {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      playTone(n, now + idx * 0.1, 0.42, 'triangle', 0.18);
    });
  }
}

function hasInstalledAmharicVoice(): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    const voices = window.speechSynthesis.getVoices();
    return voices.some((v) => v.lang.toLowerCase().startsWith('am'));
  } catch {
    return false;
  }
}

function speakBrowserFallback(phrase: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve(false);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(phrase);
      const voices = window.speechSynthesis.getVoices();
      const amVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('am'));
      const femaleAmVoice = amVoices.find((v) => /mekdes|female|woman|zira|sara|hanna/i.test(v.name));
      const chosenVoice = femaleAmVoice || amVoices[0];
      if (chosenVoice) utter.voice = chosenVoice;
      utter.lang = 'am-ET';
      utter.rate = 0.94;
      const timer = setTimeout(() => resolve(true), 2600);
      utter.onend = () => {
        clearTimeout(timer);
        resolve(true);
      };
      utter.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      window.speechSynthesis.speak(utter);
    } catch {
      resolve(false);
    }
  });
}

async function fetchAudioBytes(
  kind: 'number' | 'winner' | 'start',
  voice: AmharicVoiceId,
  number?: number
): Promise<{ bytes: ArrayBuffer; mimeType: string; quotaHit?: false } | { quotaHit: true } | null> {
  const resp = await fetch('/api/tts/amharic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, number, voice }),
  });
  if (resp.status === 429) {
    return { quotaHit: true };
  }
  if (!resp.ok) return null;
  const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
  if (!data.audioBase64) return null;
  return {
    bytes: base64ToArrayBuffer(data.audioBase64),
    mimeType: data.mimeType || 'audio/wav',
  };
}

function playViaWebAudio(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
  return new Promise((resolve) => {
    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      // Pure unity gain with a tiny 12ms fade-in to eliminate any start click/pop.
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(1.0, now + 0.012);

      source.connect(gain);
      gain.connect(ctx.destination);

      activeBufferSource = source;
      source.onended = () => {
        if (activeBufferSource === source) {
          activeBufferSource = null;
        }
        resolve();
      };
      source.start(0);
    } catch {
      resolve();
    }
  });
}

async function playViaBlobAudioEl(bytes: ArrayBuffer, mimeType: string): Promise<boolean> {
  const el = getSharedAudioEl();
  if (!el) return false;
  try {
    if (activeBlobUrl) {
      URL.revokeObjectURL(activeBlobUrl);
      activeBlobUrl = null;
    }
    const blob = new Blob([bytes.slice(0)], { type: mimeType });
    activeBlobUrl = URL.createObjectURL(blob);
    el.src = activeBlobUrl;
    el.volume = 1;
    el.muted = false;
    el.currentTime = 0;

    return await new Promise<boolean>((resolve) => {
      const done = (ok: boolean) => {
        el.onended = null;
        el.onerror = null;
        resolve(ok);
      };
      el.onended = () => done(true);
      el.onerror = () => done(false);
      el.play().catch(() => done(false));
    });
  } catch {
    return false;
  }
}

async function playSingleClip(
  options: QueuedVoiceItem['options'],
  reqId: number
): Promise<VoicePlayResult> {
  const voice: AmharicVoiceId = options.voice ?? DEFAULT_AMHARIC_VOICE;
  const key =
    options.kind === 'number'
      ? `v3:${voice}:num:${options.number}`
      : `v3:${voice}:event:${options.kind}`;

  const ctx = getAudioCtx();

  // 1. Check decoded AudioBuffer cache first for instant playback
  const cachedBuf = decodedBufferCache.get(key);
  if (cachedBuf && ctx) {
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    if (reqId !== latestRequestId) return 'muted';
    await playViaWebAudio(ctx, cachedBuf);
    return 'gemini';
  }

  // 2. Fetch or read cached raw WAV bytes
  let rawBytes = rawBytesCache.get(key) ?? null;
  let mimeType = 'audio/wav';
  let quotaHit = false;
  if (!rawBytes) {
    try {
      const fetched = await fetchAudioBytes(options.kind, voice, options.number);
      if (fetched && 'quotaHit' in fetched && fetched.quotaHit) {
        quotaHit = true;
      } else if (fetched && 'bytes' in fetched) {
        rawBytes = fetched.bytes;
        mimeType = fetched.mimeType;
        rawBytesCache.set(key, rawBytes);
      }
    } catch {
      rawBytes = null;
    }
  }

  if (reqId !== latestRequestId) return 'muted';

  if (!rawBytes) {
    if (quotaHit && !hasInstalledAmharicVoice()) {
      return 'quota';
    }
    const ok = await speakBrowserFallback(options.fallbackPhrase);
    if (quotaHit) return ok ? 'fallback' : 'quota';
    return ok ? 'fallback' : 'muted';
  }

  // 3. Primary: decode & play through unlocked Web Audio API
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      // decodeAudioData detaches the passed buffer, so always hand it a copy
      const decoded = await ctx.decodeAudioData(rawBytes.slice(0));
      decodedBufferCache.set(key, decoded);
      if (reqId !== latestRequestId) return 'muted';
      await playViaWebAudio(ctx, decoded);
      return 'gemini';
    } catch {
      // Fall through to HTMLAudioElement Blob fallback
    }
  }

  // 4. Secondary: Blob-backed HTMLAudioElement
  if (reqId !== latestRequestId) return 'muted';
  const played = await playViaBlobAudioEl(rawBytes, mimeType);
  if (played) return 'gemini';

  // 5. Final fallback: browser speechSynthesis
  const ok = await speakBrowserFallback(options.fallbackPhrase);
  return ok ? 'fallback' : 'muted';
}

async function processQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (voiceQueue.length > 0) {
      const next = voiceQueue.shift();
      if (!next) continue;
      const result = await playSingleClip(next.options, latestRequestId);
      next.resolve(result);
    }
  } finally {
    queueRunning = false;
  }
}

export function playAmharicVoice(options: {
  kind: 'number' | 'winner' | 'start';
  number?: number;
  voice?: AmharicVoiceId;
  fallbackPhrase: string;
}): Promise<VoicePlayResult> {
  return new Promise((resolve) => {
    // Keep at most 2 pending calls so the caller stays live if a device pauses briefly.
    while (voiceQueue.length >= 2) {
      const dropped = voiceQueue.shift();
      dropped?.resolve('muted');
    }
    voiceQueue.push({ options, resolve });
    void processQueue();
  });
}
