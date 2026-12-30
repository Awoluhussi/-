import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  MAX_PLAYERS_PER_ROOM,
  TOTAL_CARTELAS,
  generateCardForNumber,
  evaluateCardWin,
  getCardNumbers,
  getAmharicSpokenPhrase,
  AMHARIC_EVENT_PHRASES,
  DEFAULT_AMHARIC_VOICE,
  getAmharicVoiceOption,
  type AmharicVoiceId,
  type BingoCard,
  type ClientMessage,
  type PublicPlayer,
  type RoomSettings,
  type RoomSnapshot,
  type RoomStatus,
  type ServerMessage,
  type TakenCard,
  type WinnerEntry,
  type WinPattern,
} from './src/shared/bingo.ts';
import {
  WalletError,
  createDeposit,
  createWithdrawal,
  getWalletSummary,
} from './src/server/walletStore.ts';
import {
  configureTelegramBot,
  getBotStatus,
  handleTelegramUpdate,
  isBotConfigured,
  verifyAndGrantGroupBonus,
  type TelegramUpdate,
} from './src/server/telegramBot.ts';

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_ROOM_ID = 'AHADU-1';
const DISCONNECT_GRACE_MS = 45_000;
const VALID_INTERVALS = new Set([3, 5, 7]);
const VALID_PATTERNS = new Set<WinPattern>(['LINE', 'FOUR_CORNERS', 'FULL_HOUSE']);

// Dedicated v1beta client for Gemini TTS (speech_metadata & speech_config require v1beta).
const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
const audioAi = hasGeminiKey
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: 12000,
        retryOptions: { attempts: 1 },
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

// Memory + disk cache for generated Amharic WAV clips across all 200+ players and server restarts.
const TTS_CACHE_DIR = path.resolve(process.cwd(), 'data', 'tts-cache');
const TTS_PRIMARY_MODEL = 'gemini-3.8-flash-tts';
const TTS_FALLBACK_MODEL = 'gemini-3.8-flash-lite-tts';
const TTS_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const ttsCache = new Map<string, string>(); // key -> base64 wav
const ttsInFlight = new Map<string, Promise<string>>();
const ttsModelCooldownUntil = new Map<string, number>();

class TtsQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TtsQuotaError';
  }
}

function isQuotaError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('quota');
}

function isModelCoolingDown(model: string): boolean {
  const until = ttsModelCooldownUntil.get(model) ?? 0;
  return Date.now() < until;
}

function hasAvailableTtsModel(): boolean {
  return !isModelCoolingDown(TTS_PRIMARY_MODEL) || !isModelCoolingDown(TTS_FALLBACK_MODEL);
}

function getTtsDiskPath(cacheKey: string): string {
  const safeName = cacheKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(TTS_CACHE_DIR, `${safeName}.wav`);
}

function readTtsDiskCache(cacheKey: string): string | null {
  try {
    const filePath = getTtsDiskPath(cacheKey);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    if (buf.length < 100) return null;
    return buf.toString('base64');
  } catch {
    return null;
  }
}

function writeTtsDiskCache(cacheKey: string, base64Wav: string): void {
  try {
    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
    fs.writeFileSync(getTtsDiskPath(cacheKey), Buffer.from(base64Wav, 'base64'));
  } catch {
    // Non-fatal: keep serving from in-memory cache
  }
}

interface PlayerRecord {
  id: string;
  name: string;
  username?: string;
  photoUrl?: string;
  isTelegram: boolean;
  cardNumber: number;
  card: BingoCard;
  markedNumbers: Set<number>;
  wins: number;
  joinedAt: number;
  connected: boolean;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
  ws: WebSocket | null;
}

interface RoomState {
  id: string;
  name: string;
  status: RoomStatus;
  roundNumber: number;
  hostId: string | null;
  settings: RoomSettings;
  deck: number[];
  calledNumbers: number[];
  calledSet: Set<number>;
  nextCallAt: number | null;
  callTimer: ReturnType<typeof setTimeout> | null;
  players: Map<string, PlayerRecord>;
  winners: WinnerEntry[];
  recentWinners: RoomSnapshot['recentWinners'];
  createdAt: number;
}

const rooms = new Map<string, RoomState>();

function sanitizeRoomId(raw: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 20);
  return cleaned || DEFAULT_ROOM_ID;
}

function sanitizePlayerName(raw: string, fallback: string): string {
  const trimmed = String(raw || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 28);
  return trimmed || fallback;
}

function createShuffledDeck(): number[] {
  const nums: number[] = [];
  for (let i = 1; i <= 75; i++) nums.push(i);
  for (let i = nums.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = nums[i];
    nums[i] = nums[j];
    nums[j] = tmp;
  }
  return nums;
}

function getOrCreateRoom(roomId: string): RoomState {
  const id = sanitizeRoomId(roomId);
  const existing = rooms.get(id);
  if (existing) return existing;

  const room: RoomState = {
    id,
    name: id === DEFAULT_ROOM_ID ? 'አሃዱ ዋና አዳራሽ' : `Room ${id}`,
    status: 'LOBBY',
    roundNumber: 1,
    hostId: null,
    settings: {
      callIntervalSec: 5,
      winPattern: 'LINE',
      autoMarkDefault: true,
      autoClaimBingo: true,
    },
    deck: createShuffledDeck(),
    calledNumbers: [],
    calledSet: new Set(),
    nextCallAt: null,
    callTimer: null,
    players: new Map(),
    winners: [],
    recentWinners: [],
    createdAt: Date.now(),
  };
  rooms.set(id, room);
  return room;
}

// Seed default room so it is always visible in the room list.
getOrCreateRoom(DEFAULT_ROOM_ID);

function verifyTelegramInitData(initData?: string): {
  valid: boolean;
  user?: { id: number; first_name?: string; last_name?: string; username?: string; photo_url?: string };
} {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!initData || !botToken) return { valid: false };

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return { valid: false };
    params.delete('hash');

    const sortedPairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const expectedHash = crypto.createHmac('sha256', secretKey).update(sortedPairs).digest('hex');

    const hashBuf = Buffer.from(hash, 'hex');
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (hashBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(hashBuf, expectedBuf)) {
      return { valid: false };
    }

    const userRaw = params.get('user');
    const parsedUser = userRaw ? JSON.parse(userRaw) : undefined;
    return { valid: true, user: parsedUser };
  } catch {
    return { valid: false };
  }
}

function sendJson(ws: WebSocket | null, payload: ServerMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore transient closed socket writes
  }
}

function broadcast(room: RoomState, payload: ServerMessage): void {
  const serialized = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.connected && player.ws && player.ws.readyState === WebSocket.OPEN) {
      try {
        player.ws.send(serialized);
      } catch {
        // Ignore transient write failures
      }
    }
  }
}

function buildTakenCards(room: RoomState): TakenCard[] {
  const taken: TakenCard[] = [];
  for (const player of room.players.values()) {
    if (!player.connected) continue;
    taken.push({
      cardNumber: player.cardNumber,
      playerId: player.id,
      playerName: player.name,
    });
  }
  taken.sort((a, b) => a.cardNumber - b.cardNumber);
  return taken;
}

function getTakenCardNumberSet(room: RoomState, excludePlayerId?: string): Set<number> {
  const used = new Set<number>();
  for (const p of room.players.values()) {
    if (!p.connected) continue;
    if (excludePlayerId && p.id === excludePlayerId) continue;
    used.add(p.cardNumber);
  }
  return used;
}

function findAvailableCardNumber(room: RoomState, preferRandom = false): number {
  const used = getTakenCardNumberSet(room);
  const available: number[] = [];
  for (let n = 1; n <= TOTAL_CARTELAS; n++) {
    if (!used.has(n)) available.push(n);
  }
  if (available.length === 0) return 1;
  if (preferRandom) {
    return available[Math.floor(Math.random() * available.length)];
  }
  return available[0];
}

function broadcastCards(room: RoomState): void {
  broadcast(room, {
    type: 'room:cards',
    takenCards: buildTakenCards(room),
  });
}

function buildPublicPlayers(room: RoomState): PublicPlayer[] {
  const list: PublicPlayer[] = [];
  for (const player of room.players.values()) {
    if (!player.connected) continue;
    const cardEval = evaluateCardWin(player.card, room.calledSet, room.settings.winPattern);
    list.push({
      id: player.id,
      name: player.name,
      username: player.username,
      photoUrl: player.photoUrl,
      isTelegram: player.isTelegram,
      isHost: player.id === room.hostId,
      cardNumber: player.cardNumber,
      markedCount: player.markedNumbers.size,
      oneAway: room.status === 'PLAYING' && cardEval.oneAwayCells.length > 0,
      wins: player.wins,
      joinedAt: player.joinedAt,
    });
  }
  list.sort((a, b) => {
    if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
    if (a.wins !== b.wins) return b.wins - a.wins;
    return a.joinedAt - b.joinedAt;
  });
  return list;
}

function getActivePlayerCount(room: RoomState): number {
  let count = 0;
  for (const p of room.players.values()) {
    if (p.connected) count++;
  }
  return count;
}

function buildSnapshot(room: RoomState, player: PlayerRecord): RoomSnapshot {
  const players = buildPublicPlayers(room);
  return {
    roomId: room.id,
    roomName: room.name,
    status: room.status,
    roundNumber: room.roundNumber,
    playerCount: players.length,
    maxPlayers: MAX_PLAYERS_PER_ROOM,
    hostId: room.hostId,
    settings: { ...room.settings },
    calledNumbers: [...room.calledNumbers],
    currentNumber: room.calledNumbers.length > 0 ? room.calledNumbers[room.calledNumbers.length - 1] : null,
    nextCallAt: room.nextCallAt,
    players,
    takenCards: buildTakenCards(room),
    winners: room.winners.map((w) => ({ ...w })),
    recentWinners: room.recentWinners.slice(0, 10),
    you: {
      id: player.id,
      name: player.name,
      username: player.username,
      isHost: player.id === room.hostId,
      cardNumber: player.cardNumber,
      card: player.card,
      markedNumbers: Array.from(player.markedNumbers),
      wins: player.wins,
    },
  };
}

function broadcastRoster(room: RoomState): void {
  const players = buildPublicPlayers(room);
  broadcast(room, {
    type: 'player:roster',
    players,
    playerCount: players.length,
    hostId: room.hostId,
  });
}

function clearRoomTimer(room: RoomState): void {
  if (room.callTimer) {
    clearTimeout(room.callTimer);
    room.callTimer = null;
  }
  room.nextCallAt = null;
}

function ensureHost(room: RoomState): void {
  if (room.hostId) {
    const current = room.players.get(room.hostId);
    if (current && current.connected) return;
  }
  let nextHost: PlayerRecord | null = null;
  for (const p of room.players.values()) {
    if (p.connected) {
      if (!nextHost || p.joinedAt < nextHost.joinedAt) {
        nextHost = p;
      }
    }
  }
  room.hostId = nextHost ? nextHost.id : null;
}

function finalizeWinners(room: RoomState, winners: WinnerEntry[]): void {
  clearRoomTimer(room);
  room.status = 'WINNER';
  room.winners = winners;

  for (const w of winners) {
    const player = room.players.get(w.playerId);
    if (player) player.wins += 1;
    room.recentWinners.unshift({
      roundNumber: w.roundNumber,
      playerName: w.playerName,
      username: w.username,
      cardNumber: w.cardNumber,
      pattern: w.pattern,
      totalCalled: w.totalCalled,
      wonAt: w.wonAt,
    });
  }
  if (room.recentWinners.length > 20) {
    room.recentWinners = room.recentWinners.slice(0, 20);
  }

  broadcast(room, {
    type: 'game:status',
    status: room.status,
    roundNumber: room.roundNumber,
    nextCallAt: null,
    settings: { ...room.settings },
  });
  broadcast(room, {
    type: 'game:winner',
    winners: room.winners,
    recentWinners: room.recentWinners.slice(0, 10),
  });
  broadcastRoster(room);
}

function scheduleNextCall(room: RoomState): void {
  clearRoomTimer(room);
  if (room.status !== 'PLAYING') return;
  if (room.deck.length === 0) {
    room.status = 'PAUSED';
    broadcast(room, {
      type: 'game:status',
      status: room.status,
      roundNumber: room.roundNumber,
      nextCallAt: null,
      settings: { ...room.settings },
    });
    return;
  }

  const delayMs = room.settings.callIntervalSec * 1000;
  room.nextCallAt = Date.now() + delayMs;
  room.callTimer = setTimeout(() => {
    callNextNumber(room);
  }, delayMs);

  prefetchUpcomingBall(room);
}

function prefetchUpcomingBall(room: RoomState): void {
  if (!hasGeminiKey || !hasAvailableTtsModel()) return;
  const upcoming = room.deck[0];
  if (upcoming === undefined) return;
  const voiceId = DEFAULT_AMHARIC_VOICE;
  const cacheKey = `v3:${voiceId}:num:${upcoming}`;
  if (ttsCache.has(cacheKey) || readTtsDiskCache(cacheKey) || ttsInFlight.has(cacheKey)) return;
  const phrase = getAmharicSpokenPhrase(upcoming);
  void synthesizeAmharicAudio(phrase, cacheKey, voiceId).catch(() => {
    // Cooldown state is already recorded inside synthesizeAmharicAudio.
  });
}

function callNextNumber(room: RoomState): void {
  if (room.status !== 'PLAYING') return;
  const next = room.deck.shift();
  if (next === undefined) {
    clearRoomTimer(room);
    room.status = 'PAUSED';
    broadcast(room, {
      type: 'game:status',
      status: room.status,
      roundNumber: room.roundNumber,
      nextCallAt: null,
      settings: { ...room.settings },
    });
    return;
  }

  room.calledNumbers.push(next);
  room.calledSet.add(next);

  // Evaluate all connected players for auto-marking / one-away count / auto-claim winners
  const autoWinners: WinnerEntry[] = [];
  let playersOneAway = 0;

  for (const p of room.players.values()) {
    if (!p.connected) continue;
    const cardNums = getCardNumbers(p.card);
    if (cardNums.has(next)) {
      // Server tracks automatic valid marks for players
      p.markedNumbers.add(next);
    }
    const ev = evaluateCardWin(p.card, room.calledSet, room.settings.winPattern);
    if (ev.oneAwayCells.length > 0) {
      playersOneAway++;
    }
    if (ev.won && room.settings.autoClaimBingo) {
      autoWinners.push({
        playerId: p.id,
        playerName: p.name,
        username: p.username,
        cardNumber: p.cardNumber,
        card: p.card,
        winningCells: ev.winningCells,
        pattern: room.settings.winPattern,
        winningNumber: next,
        totalCalled: room.calledNumbers.length,
        roundNumber: room.roundNumber,
        wonAt: Date.now(),
      });
    }
  }

  // Schedule next call before broadcasting so nextCallAt is accurate (unless winners found)
  if (autoWinners.length === 0 && room.deck.length > 0) {
    scheduleNextCall(room);
  } else {
    clearRoomTimer(room);
  }

  broadcast(room, {
    type: 'game:number_called',
    number: next,
    calledNumbers: [...room.calledNumbers],
    nextCallAt: room.nextCallAt,
    playersOneAway,
  });

  if (autoWinners.length > 0) {
    finalizeWinners(room, autoWinners);
  } else if (room.deck.length === 0) {
    room.status = 'PAUSED';
    broadcast(room, {
      type: 'game:status',
      status: room.status,
      roundNumber: room.roundNumber,
      nextCallAt: null,
      settings: { ...room.settings },
    });
    broadcast(room, {
      type: 'notice',
      message: 'All 75 numbers have been called. Start a new round when ready.',
      messageAm: 'ሁሉም 75 ቁጥሮች ተጠርተዋል። አዲስ ዙር ይጀምሩ።',
    });
  } else {
    // Periodically refresh roster so markedCount & oneAway badges stay live
    broadcastRoster(room);
  }
}

function resetRoomForNextRound(room: RoomState): void {
  clearRoomTimer(room);
  room.status = 'LOBBY';
  room.roundNumber += 1;
  room.deck = createShuffledDeck();
  room.calledNumbers = [];
  room.calledSet = new Set();
  room.winners = [];

  for (const p of room.players.values()) {
    p.markedNumbers = new Set();
    // Keep players on their selected 1-200 cartela number for the next round
    p.card = generateCardForNumber(p.cardNumber);
    if (p.connected) {
      sendJson(p.ws, {
        type: 'player:card',
        cardNumber: p.cardNumber,
        card: p.card,
        markedNumbers: [],
      });
    }
  }

  broadcast(room, {
    type: 'game:status',
    status: room.status,
    roundNumber: room.roundNumber,
    nextCallAt: null,
    settings: { ...room.settings },
  });
  broadcastCards(room);
  broadcastRoster(room);
}

async function synthesizeAmharicAudio(
  phrase: string,
  cacheKey: string,
  voiceId: AmharicVoiceId
): Promise<{ audioBase64: string; cached: boolean; modelUsed: string }> {
  const memCached = ttsCache.get(cacheKey);
  if (memCached) {
    return { audioBase64: memCached, cached: true, modelUsed: 'cache' };
  }

  const diskCached = readTtsDiskCache(cacheKey);
  if (diskCached) {
    ttsCache.set(cacheKey, diskCached);
    return { audioBase64: diskCached, cached: true, modelUsed: 'disk-cache' };
  }

  const existingPromise = ttsInFlight.get(cacheKey);
  if (existingPromise) {
    const audioBase64 = await existingPromise;
    return { audioBase64, cached: true, modelUsed: TTS_PRIMARY_MODEL };
  }

  if (!audioAi) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const voiceOpt = getAmharicVoiceOption(voiceId);

  const generateWithModel = async (model: string): Promise<string> => {
    const interaction = await audioAi.interactions.create({
      model,
      input: [
        {
          type: 'text',
          text: phrase,
          annotations: [
            {
              type: 'speech_metadata',
              style: voiceOpt.style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'am-ET',
            voice: voiceOpt.id,
          },
        ],
      },
      store: false,
    });

    const audioData = interaction.output_audio?.data;
    if (!audioData) {
      throw new Error(`TTS response from ${model} did not include audio data.`);
    }
    return audioData;
  };

  let modelUsed = TTS_PRIMARY_MODEL;
  const job = (async () => {
    let audioData: string | null = null;
    let lastErr: unknown = null;

    for (const candidateModel of [TTS_PRIMARY_MODEL, TTS_FALLBACK_MODEL]) {
      if (isModelCoolingDown(candidateModel)) continue;
      try {
        modelUsed = candidateModel;
        audioData = await generateWithModel(candidateModel);
        break;
      } catch (err) {
        lastErr = err;
        if (isQuotaError(err)) {
          ttsModelCooldownUntil.set(candidateModel, Date.now() + TTS_QUOTA_COOLDOWN_MS);
          console.warn(`TTS model ${candidateModel} hit 429 quota limit; cooling down for 15m.`);
        } else {
          console.warn(
            `TTS model ${candidateModel} failed:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    }

    if (!audioData) {
      if (!hasAvailableTtsModel() || isQuotaError(lastErr)) {
        throw new TtsQuotaError(
          'Daily Gemini TTS Free Tier limit reached (10 requests/day per model).'
        );
      }
      throw lastErr instanceof Error ? lastErr : new Error('All TTS models failed.');
    }

    // Keep memory cache bounded while disk retains all generated clips across restarts.
    if (ttsCache.size > 320) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, audioData);
    writeTtsDiskCache(cacheKey, audioData);
    return audioData;
  })();

  ttsInFlight.set(cacheKey, job);
  try {
    const audioBase64 = await job;
    return { audioBase64, cached: false, modelUsed };
  } finally {
    ttsInFlight.delete(cacheKey);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, ttsConfigured: hasGeminiKey });
  });

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .map((room) => ({
        roomId: room.id,
        roomName: room.name,
        status: room.status,
        roundNumber: room.roundNumber,
        playerCount: getActivePlayerCount(room),
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        calledCount: room.calledNumbers.length,
        winPattern: room.settings.winPattern,
      }))
      .sort((a, b) => b.playerCount - a.playerCount);
    res.json({ rooms: list });
  });

  // Server-authoritative Wallet API (balance, deposit, withdraw, history)
  app.get('/api/wallet/:playerId', (req, res) => {
    try {
      const summary = getWalletSummary(req.params.playerId);
      res.json({ wallet: summary });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load wallet.';
      res.status(400).json({ error: message, errorAm: 'ዋሌቱን መጫን አልተቻለም።' });
    }
  });

  app.post('/api/wallet/deposit', (req, res) => {
    try {
      const { playerId, amount, method, account, note } = req.body ?? {};
      const result = createDeposit({ playerId, amount, method, account, note });
      res.json(result);
    } catch (err) {
      if (err instanceof WalletError) {
        res.status(400).json({ code: err.code, error: err.message, errorAm: err.messageAm });
        return;
      }
      const message = err instanceof Error ? err.message : 'Deposit failed.';
      res.status(500).json({ error: message, errorAm: 'ገቢ ማስገባት አልተቻለም።' });
    }
  });

  app.post('/api/wallet/withdraw', (req, res) => {
    try {
      const { playerId, amount, method, account, note } = req.body ?? {};
      const result = createWithdrawal({ playerId, amount, method, account, note });
      res.json(result);
    } catch (err) {
      if (err instanceof WalletError) {
        res.status(400).json({ code: err.code, error: err.message, errorAm: err.messageAm });
        return;
      }
      const message = err instanceof Error ? err.message : 'Withdrawal failed.';
      res.status(500).json({ error: message, errorAm: 'ገንዘብ ማውጣት አልተቻለም።' });
    }
  });

  app.post('/api/wallet/claim-group-bonus', async (req, res) => {
    try {
      const { playerId, initData } = req.body ?? {};
      const tgCheck = verifyTelegramInitData(typeof initData === 'string' ? initData : undefined);
      const botStatus = getBotStatus();

      if (!botStatus.configured || !botStatus.groupConfigured) {
        res.status(503).json({
          code: 'GROUP_NOT_CONFIGURED',
          groupLink: botStatus.groupLink,
          error: 'Telegram group verification is not configured yet.',
          errorAm: 'የቴሌግራም ግሩፕ ማረጋገጫ ገና አልተዘጋጀም።',
        });
        return;
      }

      if (!tgCheck.valid || !tgCheck.user?.id) {
        res.status(403).json({
          code: 'TELEGRAM_REQUIRED',
          groupLink: botStatus.groupLink,
          error: 'Open AHADU BINGO inside Telegram to verify your group membership.',
          errorAm: 'የግሩፕ ቦነስ (20 ብር) ለመቀበል እባክዎ መተግበሪያውን በቴሌግራም ውስጥ ይክፈቱ።',
        });
        return;
      }

      const verifiedPlayerId = `tg_${tgCheck.user.id}`;
      // Always credit the cryptographically verified Telegram user's wallet.
      void playerId;
      const outcome = await verifyAndGrantGroupBonus({
        playerId: verifiedPlayerId,
        tgUserId: tgCheck.user.id,
      });

      if (outcome.status === 'granted') {
        res.json({
          granted: true,
          wallet: outcome.wallet,
          transaction: outcome.transaction,
          groupLink: outcome.groupLink,
        });
        return;
      }

      if (outcome.status === 'already_claimed') {
        res.status(400).json({
          code: 'ALREADY_CLAIMED',
          wallet: outcome.wallet,
          groupLink: outcome.groupLink,
          error: 'You already claimed your 20 ETB group bonus.',
          errorAm: 'የግሩፕ ቦነስዎን (20 ብር) አስቀድመው ተቀብለዋል።',
        });
        return;
      }

      if (outcome.status === 'not_member') {
        res.status(400).json({
          code: 'NOT_GROUP_MEMBER',
          groupLink: outcome.groupLink,
          error: 'Please join the Telegram group first, then tap Claim again.',
          errorAm: 'እባክዎ መጀመሪያ የቴሌግራም ግሩፑን ይቀላቀሉና እንደገና ይሞክሩ።',
        });
        return;
      }

      res.status(502).json({
        code: 'GROUP_CHECK_FAILED',
        groupLink: outcome.groupLink,
        error: 'Could not verify group membership right now.',
        errorAm: 'የግሩፕ አባልነትን ማረጋገጥ አልተቻለም። እባክዎ ቆይተው ይሞክሩ።',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to claim group bonus.';
      res.status(500).json({ error: message, errorAm: 'የግሩፕ ቦነስ መውሰድ አልተቻለም።' });
    }
  });

  // Telegram Bot API status, webhook registration, and incoming update handler
  app.get('/api/telegram/bot-status', (_req, res) => {
    res.json(getBotStatus());
  });

  app.post('/api/telegram/setup-webhook', async (_req, res) => {
    const result = await configureTelegramBot();
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (expectedSecret) {
      const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      if (provided !== expectedSecret) {
        res.status(401).json({ ok: false });
        return;
      }
    }

    res.status(200).json({ ok: true });
    try {
      await handleTelegramUpdate((req.body ?? {}) as TelegramUpdate);
    } catch (err) {
      console.error('Telegram webhook handler error:', err);
    }
  });

  // Server-side Amharic Voice TTS endpoint (memory + disk cached across all 200 players)
  app.post('/api/tts/amharic', async (req, res) => {
    try {
      const rawNumber = req.body?.number;
      const rawKind = req.body?.kind; // 'number' | 'winner' | 'start'
      // Locked to the single warm female Amharic AI voice (Kore).
      const voiceId: AmharicVoiceId = DEFAULT_AMHARIC_VOICE;

      let phrase = '';
      let cacheKey = '';

      if (rawKind === 'winner') {
        phrase = AMHARIC_EVENT_PHRASES.winner;
        cacheKey = `v3:${voiceId}:event:winner`;
      } else if (rawKind === 'start') {
        phrase = AMHARIC_EVENT_PHRASES.start;
        cacheKey = `v3:${voiceId}:event:start`;
      } else {
        const num = Number(rawNumber);
        if (!Number.isInteger(num) || num < 1 || num > 75) {
          res.status(400).json({ error: 'Invalid bingo number. Must be an integer between 1 and 75.' });
          return;
        }
        phrase = getAmharicSpokenPhrase(num);
        cacheKey = `v3:${voiceId}:num:${num}`;
      }

      if (!hasGeminiKey) {
        res.status(503).json({
          error: 'GEMINI_API_KEY is not configured for Amharic TTS.',
          fallbackPhrase: phrase,
        });
        return;
      }

      const { audioBase64, cached, modelUsed } = await synthesizeAmharicAudio(
        phrase,
        cacheKey,
        voiceId
      );
      res.json({
        audioBase64,
        mimeType: 'audio/wav',
        phrase,
        voice: voiceId,
        model: modelUsed,
        cached,
      });
    } catch (err) {
      if (err instanceof TtsQuotaError) {
        res.status(429).json({
          code: 'TTS_QUOTA_EXHAUSTED',
          error: err.message,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'TTS generation failed';
      console.error('Amharic TTS error:', message);
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/telegram/config', (_req, res) => {
    res.json({
      botUsername: process.env.TELEGRAM_BOT_USERNAME || '',
      verificationEnabled: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      appUrl: process.env.APP_URL || '',
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let activeRoom: RoomState | null = null;
    let activePlayer: PlayerRecord | null = null;

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        sendJson(ws, {
          type: 'error',
          code: 'BAD_JSON',
          message: 'Invalid message payload.',
          messageAm: 'ልክ ያልሆነ መልእክት።',
        });
        return;
      }

      if (msg.type === 'join') {
        const room = getOrCreateRoom(msg.roomId || DEFAULT_ROOM_ID);
        const tgCheck = verifyTelegramInitData(msg.initData);

        const resolvedId = tgCheck.valid && tgCheck.user
          ? `tg_${tgCheck.user.id}`
          : String(msg.playerId || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);

        const resolvedName = tgCheck.valid && tgCheck.user
          ? sanitizePlayerName(
              [tgCheck.user.first_name, tgCheck.user.last_name].filter(Boolean).join(' '),
              `Player ${room.players.size + 1}`
            )
          : sanitizePlayerName(msg.name, `ተጫዋች ${room.players.size + 1}`);

        const resolvedUsername = tgCheck.valid && tgCheck.user?.username
          ? tgCheck.user.username
          : msg.username
            ? String(msg.username).replace(/^@/, '').slice(0, 32)
            : undefined;

        const existingPlayer = room.players.get(resolvedId);
        if (!existingPlayer && getActivePlayerCount(room) >= MAX_PLAYERS_PER_ROOM) {
          sendJson(ws, {
            type: 'error',
            code: 'ROOM_FULL',
            message: `This room has reached the maximum capacity of ${MAX_PLAYERS_PER_ROOM} players.`,
            messageAm: `ይህ አዳራሽ ሙሉ ነው (${MAX_PLAYERS_PER_ROOM} ተጫዋቾች)።`,
          });
          return;
        }

        // Detach from any previous room if switching rooms
        if (activeRoom && activePlayer && activeRoom.id !== room.id) {
          activePlayer.connected = false;
          activePlayer.ws = null;
          ensureHost(activeRoom);
          broadcastRoster(activeRoom);
        }

        let player: PlayerRecord;
        if (existingPlayer) {
          if (existingPlayer.disconnectTimer) {
            clearTimeout(existingPlayer.disconnectTimer);
            existingPlayer.disconnectTimer = null;
          }
          existingPlayer.ws = ws;
          existingPlayer.connected = true;
          existingPlayer.name = resolvedName;
          existingPlayer.username = resolvedUsername;
          existingPlayer.photoUrl = tgCheck.user?.photo_url || msg.photoUrl;
          existingPlayer.isTelegram = Boolean(msg.isTelegram || tgCheck.valid);
          player = existingPlayer;
        } else {
          const assignedCardNumber = findAvailableCardNumber(room, false);
          player = {
            id: resolvedId,
            name: resolvedName,
            username: resolvedUsername,
            photoUrl: tgCheck.user?.photo_url || msg.photoUrl,
            isTelegram: Boolean(msg.isTelegram || tgCheck.valid),
            cardNumber: assignedCardNumber,
            card: generateCardForNumber(assignedCardNumber),
            markedNumbers: new Set(),
            wins: 0,
            joinedAt: Date.now(),
            connected: true,
            disconnectTimer: null,
            ws,
          };
          room.players.set(player.id, player);
        }

        activeRoom = room;
        activePlayer = player;
        ensureHost(room);

        sendJson(ws, { type: 'room:state', snapshot: buildSnapshot(room, player) });
        broadcastCards(room);
        broadcastRoster(room);
        return;
      }

      if (!activeRoom || !activePlayer) {
        sendJson(ws, {
          type: 'error',
          code: 'NOT_JOINED',
          message: 'Please join a room first.',
          messageAm: 'እባክዎ መጀመሪያ ወደ አዳራሽ ይግቡ።',
        });
        return;
      }

      const room = activeRoom;
      const player = activePlayer;

      switch (msg.type) {
        case 'rename_player': {
          player.name = sanitizePlayerName(msg.name, player.name);
          broadcastCards(room);
          broadcastRoster(room);
          break;
        }

        case 'select_card': {
          if (room.status !== 'LOBBY') {
            sendJson(ws, {
              type: 'error',
              code: 'GAME_ACTIVE',
              message: 'You can only change cartela numbers in the lobby before the round starts.',
              messageAm: 'ጨዋታው ከተጀመረ በኋላ ካርቴላ መቀየር አይቻልም።',
            });
            return;
          }
          const requested = Number(msg.cardNumber);
          if (!Number.isInteger(requested) || requested < 1 || requested > TOTAL_CARTELAS) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_CARD',
              message: `Please pick a card number between 1 and ${TOTAL_CARTELAS}.`,
              messageAm: `እባክዎ ከ 1 እስከ ${TOTAL_CARTELAS} ያለ ቁጥር ይምረጡ።`,
            });
            return;
          }
          const takenByOther = getTakenCardNumberSet(room, player.id).has(requested);
          if (takenByOther) {
            sendJson(ws, {
              type: 'error',
              code: 'CARD_TAKEN',
              message: `Cartela #${requested} is already taken by another player.`,
              messageAm: `ካርቴላ #${requested} በሌላ ተጫዋች ተይዟል።`,
            });
            return;
          }
          player.cardNumber = requested;
          player.card = generateCardForNumber(requested);
          player.markedNumbers = new Set();
          sendJson(ws, {
            type: 'player:card',
            cardNumber: player.cardNumber,
            card: player.card,
            markedNumbers: [],
          });
          broadcastCards(room);
          broadcastRoster(room);
          break;
        }

        case 'reroll_card': {
          if (room.status !== 'LOBBY') {
            sendJson(ws, {
              type: 'error',
              code: 'GAME_ACTIVE',
              message: 'You can only swap cards in the lobby before the round begins.',
              messageAm: 'ጨዋታው ከተጀመረ በኋላ ካርድ መቀየር አይቻልም።',
            });
            return;
          }
          const nextNum = findAvailableCardNumber(room, true);
          player.cardNumber = nextNum;
          player.card = generateCardForNumber(nextNum);
          player.markedNumbers = new Set();
          sendJson(ws, {
            type: 'player:card',
            cardNumber: player.cardNumber,
            card: player.card,
            markedNumbers: [],
          });
          broadcastCards(room);
          broadcastRoster(room);
          break;
        }

        case 'update_settings': {
          if (player.id !== room.hostId) {
            sendJson(ws, {
              type: 'error',
              code: 'HOST_ONLY',
              message: 'Only the room host can update game settings.',
              messageAm: 'ቅንብሮችን መቀየር የሚችለው የአዳራሹ አስተናጋጅ ብቻ ነው።',
            });
            return;
          }
          if (msg.settings.callIntervalSec && VALID_INTERVALS.has(msg.settings.callIntervalSec)) {
            room.settings.callIntervalSec = msg.settings.callIntervalSec;
          }
          if (msg.settings.winPattern && VALID_PATTERNS.has(msg.settings.winPattern)) {
            if (room.status === 'LOBBY') {
              room.settings.winPattern = msg.settings.winPattern;
            }
          }
          if (typeof msg.settings.autoMarkDefault === 'boolean') {
            room.settings.autoMarkDefault = msg.settings.autoMarkDefault;
          }
          if (typeof msg.settings.autoClaimBingo === 'boolean') {
            room.settings.autoClaimBingo = msg.settings.autoClaimBingo;
          }
          if (room.status === 'PLAYING') {
            scheduleNextCall(room);
          }
          broadcast(room, {
            type: 'game:status',
            status: room.status,
            roundNumber: room.roundNumber,
            nextCallAt: room.nextCallAt,
            settings: { ...room.settings },
          });
          broadcastRoster(room);
          break;
        }

        case 'start_game': {
          if (player.id !== room.hostId) {
            sendJson(ws, {
              type: 'error',
              code: 'HOST_ONLY',
              message: 'Only the host can start the round.',
              messageAm: 'ጨዋታውን መጀመር የሚችለው አስተናጋጁ ብቻ ነው።',
            });
            return;
          }
          if (room.status === 'WINNER') {
            resetRoomForNextRound(room);
          }
          if (room.status === 'LOBBY') {
            room.status = 'PLAYING';
            broadcast(room, {
              type: 'game:status',
              status: room.status,
              roundNumber: room.roundNumber,
              nextCallAt: Date.now() + 900,
              settings: { ...room.settings },
            });
            clearRoomTimer(room);
            room.nextCallAt = Date.now() + 900;
            room.callTimer = setTimeout(() => {
              callNextNumber(room);
            }, 900);
            prefetchUpcomingBall(room);
          }
          break;
        }

        case 'pause_game': {
          if (player.id !== room.hostId || room.status !== 'PLAYING') return;
          clearRoomTimer(room);
          room.status = 'PAUSED';
          broadcast(room, {
            type: 'game:status',
            status: room.status,
            roundNumber: room.roundNumber,
            nextCallAt: null,
            settings: { ...room.settings },
          });
          break;
        }

        case 'resume_game': {
          if (player.id !== room.hostId || room.status !== 'PAUSED') return;
          room.status = 'PLAYING';
          scheduleNextCall(room);
          broadcast(room, {
            type: 'game:status',
            status: room.status,
            roundNumber: room.roundNumber,
            nextCallAt: room.nextCallAt,
            settings: { ...room.settings },
          });
          break;
        }

        case 'call_now': {
          if (player.id !== room.hostId || room.status !== 'PLAYING') return;
          clearRoomTimer(room);
          callNextNumber(room);
          break;
        }

        case 'next_round': {
          if (player.id !== room.hostId) return;
          resetRoomForNextRound(room);
          break;
        }

        case 'mark_number': {
          const num = Number(msg.number);
          if (!room.calledSet.has(num)) return;
          const cardNums = getCardNumbers(player.card);
          if (!cardNums.has(num)) return;
          player.markedNumbers.add(num);
          break;
        }

        case 'claim_bingo': {
          if (room.status !== 'PLAYING' && room.status !== 'PAUSED') return;
          const ev = evaluateCardWin(player.card, room.calledSet, room.settings.winPattern);
          if (!ev.won) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_BINGO',
              message: 'No winning pattern verified yet. Keep watching the called numbers!',
              messageAm: 'ገና አሸናፊ መስመር አልተሟላም። እባክዎ ቁጥሮቹን ይከታተሉ!',
            });
            return;
          }
          const lastNum =
            room.calledNumbers.length > 0 ? room.calledNumbers[room.calledNumbers.length - 1] : 0;
          finalizeWinners(room, [
            {
              playerId: player.id,
              playerName: player.name,
              username: player.username,
              cardNumber: player.cardNumber,
              card: player.card,
              winningCells: ev.winningCells,
              pattern: room.settings.winPattern,
              winningNumber: lastNum,
              totalCalled: room.calledNumbers.length,
              roundNumber: room.roundNumber,
              wonAt: Date.now(),
            },
          ]);
          break;
        }
      }
    });

    ws.on('close', () => {
      if (!activeRoom || !activePlayer) return;
      const room = activeRoom;
      const player = activePlayer;
      if (player.ws !== ws) return;

      player.connected = false;
      player.ws = null;
      ensureHost(room);
      broadcastCards(room);
      broadcastRoster(room);

      if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
      player.disconnectTimer = setTimeout(() => {
        if (!player.connected) {
          room.players.delete(player.id);
          // Clean up empty non-default rooms after grace period
          if (room.id !== DEFAULT_ROOM_ID && room.players.size === 0) {
            clearRoomTimer(room);
            rooms.delete(room.id);
          } else {
            ensureHost(room);
            broadcastRoster(room);
          }
        }
      }, DISCONNECT_GRACE_MS);
    });
  });

  // Mount Vite middleware in development, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`AHADU BINGO server listening on http://localhost:${PORT}`);
    if (isBotConfigured()) {
      void configureTelegramBot().then((result) => {
        if (!result.ok) {
          console.warn('Telegram bot auto-setup warnings:', result.errors.join('; '));
        }
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start AHADU BINGO server:', err);
  process.exit(1);
});
