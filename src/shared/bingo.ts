// Shared American 1-75 Bingo rules, types, and Amharic number dictionary.
// Uses pure erasable TypeScript syntax so it runs directly in Node and Vite.

export type BingoLetter = 'B' | 'I' | 'N' | 'G' | 'O';
export type WinPattern = 'LINE' | 'FOUR_CORNERS' | 'FULL_HOUSE';
export type RoomStatus = 'LOBBY' | 'PLAYING' | 'PAUSED' | 'WINNER';

export const BINGO_LETTERS: BingoLetter[] = ['B', 'I', 'N', 'G', 'O'];
export const MAX_PLAYERS_PER_ROOM = 200;
export const TOTAL_CARTELAS = 200;
export const FREE_CELL_VALUE = 0;

export const BINGO_RANGES: Record<BingoLetter, [number, number]> = {
  B: [1, 15],
  I: [16, 30],
  N: [31, 45],
  G: [46, 60],
  O: [61, 75],
};

// 5x5 matrix indexed as card[row][col], where card[2][2] === 0 (FREE)
export type BingoCard = number[][];

export interface TakenCard {
  cardNumber: number;
  playerId: string;
  playerName: string;
}

export interface PublicPlayer {
  id: string;
  name: string;
  username?: string;
  photoUrl?: string;
  isTelegram: boolean;
  isHost: boolean;
  cardNumber: number;
  markedCount: number;
  oneAway: boolean;
  wins: number;
  joinedAt: number;
}

export interface WinnerEntry {
  playerId: string;
  playerName: string;
  username?: string;
  cardNumber: number;
  card: BingoCard;
  winningCells: Array<[number, number]>;
  pattern: WinPattern;
  winningNumber: number;
  totalCalled: number;
  roundNumber: number;
  wonAt: number;
}

export interface RoomSettings {
  callIntervalSec: number; // 3 | 5 | 7
  winPattern: WinPattern;
  autoMarkDefault: boolean;
  autoClaimBingo: boolean;
}

export interface RoomSnapshot {
  roomId: string;
  roomName: string;
  status: RoomStatus;
  roundNumber: number;
  playerCount: number;
  maxPlayers: number;
  hostId: string | null;
  settings: RoomSettings;
  calledNumbers: number[];
  currentNumber: number | null;
  nextCallAt: number | null;
  players: PublicPlayer[];
  takenCards: TakenCard[];
  winners: WinnerEntry[];
  recentWinners: Array<{
    roundNumber: number;
    playerName: string;
    username?: string;
    cardNumber: number;
    pattern: WinPattern;
    totalCalled: number;
    wonAt: number;
  }>;
  you: {
    id: string;
    name: string;
    username?: string;
    isHost: boolean;
    cardNumber: number;
    card: BingoCard;
    markedNumbers: number[];
    wins: number;
  };
}

export type ClientMessage =
  | {
      type: 'join';
      roomId: string;
      playerId: string;
      name: string;
      username?: string;
      photoUrl?: string;
      isTelegram?: boolean;
      initData?: string;
    }
  | { type: 'select_card'; cardNumber: number }
  | { type: 'reroll_card' }
  | { type: 'update_settings'; settings: Partial<RoomSettings> }
  | { type: 'start_game' }
  | { type: 'pause_game' }
  | { type: 'resume_game' }
  | { type: 'next_round' }
  | { type: 'call_now' }
  | { type: 'mark_number'; number: number }
  | { type: 'claim_bingo' }
  | { type: 'rename_player'; name: string };

export type ServerMessage =
  | { type: 'room:state'; snapshot: RoomSnapshot }
  | { type: 'room:cards'; takenCards: TakenCard[] }
  | {
      type: 'game:number_called';
      number: number;
      calledNumbers: number[];
      nextCallAt: number | null;
      playersOneAway: number;
    }
  | {
      type: 'game:status';
      status: RoomStatus;
      roundNumber: number;
      nextCallAt: number | null;
      settings: RoomSettings;
    }
  | {
      type: 'game:winner';
      winners: WinnerEntry[];
      recentWinners: RoomSnapshot['recentWinners'];
    }
  | { type: 'player:card'; cardNumber: number; card: BingoCard; markedNumbers: number[] }
  | { type: 'player:roster'; players: PublicPlayer[]; playerCount: number; hostId: string | null }
  | { type: 'error'; code: string; message: string; messageAm: string }
  | { type: 'notice'; message: string; messageAm: string };

export function getLetterForNumber(n: number): BingoLetter {
  if (n >= 1 && n <= 15) return 'B';
  if (n >= 16 && n <= 30) return 'I';
  if (n >= 31 && n <= 45) return 'N';
  if (n >= 46 && n <= 60) return 'G';
  return 'O';
}

export function formatBallLabel(n: number): string {
  return `${getLetterForNumber(n)}-${n}`;
}

const AMHARIC_LETTERS: Record<BingoLetter, string> = {
  B: 'ቢ',
  I: 'አይ',
  N: 'ኤን',
  G: 'ጂ',
  O: 'ኦ',
};

const AMHARIC_UNITS: Record<number, string> = {
  1: 'አንድ',
  2: 'ሁለት',
  3: 'ሶስት',
  4: 'አራት',
  5: 'አምስት',
  6: 'ስድስት',
  7: 'ሰባት',
  8: 'ስምንት',
  9: 'ዘጠኝ',
  10: 'አስር',
  11: 'አስራ አንድ',
  12: 'አስራ ሁለት',
  13: 'አስራ ሶስት',
  14: 'አስራ አራት',
  15: 'አስራ አምስት',
  16: 'አስራ ስድስት',
  17: 'አስራ ሰባት',
  18: 'አስራ ስምንት',
  19: 'አስራ ዘጠኝ',
};

const AMHARIC_TENS: Record<number, string> = {
  20: 'ሃያ',
  30: 'ሰላሳ',
  40: 'አርባ',
  50: 'ሃምሳ',
  60: 'ስልሳ',
  70: 'ሰባ',
};

export function numberToAmharic(n: number): string {
  if (n <= 19) return AMHARIC_UNITS[n] ?? String(n);
  const tens = Math.floor(n / 10) * 10;
  const rem = n % 10;
  const tensWord = AMHARIC_TENS[tens] ?? '';
  if (rem === 0) return tensWord;
  return `${tensWord} ${AMHARIC_UNITS[rem] ?? String(rem)}`;
}

export function getAmharicCallPhrase(n: number): string {
  const letter = getLetterForNumber(n);
  return `${AMHARIC_LETTERS[letter]} ${numberToAmharic(n)}`;
}

export function getAmharicLetter(letter: BingoLetter): string {
  return AMHARIC_LETTERS[letter];
}

export const WIN_PATTERN_LABELS: Record<WinPattern, { en: string; am: string }> = {
  LINE: { en: 'Any Line', am: 'መስመር (አግድም/ቁም/ሰያፍ)' },
  FOUR_CORNERS: { en: 'Four Corners', am: 'አራት ማዕዘኖች' },
  FULL_HOUSE: { en: 'Full House', am: 'ሙሉ ካርድ (Full)' },
};

export function generateBingoCard(): BingoCard {
  return generateCardForNumber(Math.floor(Math.random() * 1_000_000) + 1);
}

// Deterministic seeded PRNG (mulberry32) so cartela #1–#200 always map to the same 5x5 card.
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateCardForNumber(cardNumber: number): BingoCard {
  const safeNum = Math.max(1, Math.floor(cardNumber));
  const rand = createSeededRandom(safeNum * 2654435761);

  const cols: number[][] = BINGO_LETTERS.map((letter) => {
    const [min, max] = BINGO_RANGES[letter];
    const pool: number[] = [];
    for (let i = min; i <= max; i++) {
      pool.push(i);
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return pool.slice(0, 5);
  });

  const card: BingoCard = [];
  for (let r = 0; r < 5; r++) {
    const row: number[] = [];
    for (let c = 0; c < 5; c++) {
      if (r === 2 && c === 2) {
        row.push(FREE_CELL_VALUE);
      } else {
        row.push(cols[c][r]);
      }
    }
    card.push(row);
  }
  return card;
}

export function getCardNumbers(card: BingoCard): Set<number> {
  const nums = new Set<number>();
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const val = card[r][c];
      if (val !== FREE_CELL_VALUE) nums.add(val);
    }
  }
  return nums;
}

function getPatternLines(pattern: WinPattern): Array<Array<[number, number]>> {
  if (pattern === 'FOUR_CORNERS') {
    return [
      [
        [0, 0],
        [0, 4],
        [4, 0],
        [4, 4],
      ],
    ];
  }

  if (pattern === 'FULL_HOUSE') {
    const all: Array<[number, number]> = [];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        all.push([r, c]);
      }
    }
    return [all];
  }

  // LINE: 5 rows + 5 columns + 2 diagonals
  const lines: Array<Array<[number, number]>> = [];
  for (let r = 0; r < 5; r++) {
    lines.push([
      [r, 0],
      [r, 1],
      [r, 2],
      [r, 3],
      [r, 4],
    ]);
  }
  for (let c = 0; c < 5; c++) {
    lines.push([
      [0, c],
      [1, c],
      [2, c],
      [3, c],
      [4, c],
    ]);
  }
  lines.push([
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
  ]);
  lines.push([
    [0, 4],
    [1, 3],
    [2, 2],
    [3, 1],
    [4, 0],
  ]);
  return lines;
}

export function evaluateCardWin(
  card: BingoCard,
  calledOrMarked: Set<number>,
  pattern: WinPattern
): { won: boolean; winningCells: Array<[number, number]>; oneAwayCells: Array<[number, number]> } {
  const lines = getPatternLines(pattern);
  const winningSet = new Set<string>();
  const winningCells: Array<[number, number]> = [];
  const oneAwaySet = new Set<string>();
  const oneAwayCells: Array<[number, number]> = [];
  let won = false;

  for (const line of lines) {
    const missing: Array<[number, number]> = [];
    for (const [r, c] of line) {
      const value = card[r][c];
      if (value !== FREE_CELL_VALUE && !calledOrMarked.has(value)) {
        missing.push([r, c]);
      }
    }
    if (missing.length === 0) {
      won = true;
      for (const [r, c] of line) {
        const key = `${r},${c}`;
        if (!winningSet.has(key)) {
          winningSet.add(key);
          winningCells.push([r, c]);
        }
      }
    } else if (missing.length === 1) {
      const [mr, mc] = missing[0];
      const key = `${mr},${mc}`;
      if (!oneAwaySet.has(key)) {
        oneAwaySet.add(key);
        oneAwayCells.push([mr, mc]);
      }
    }
  }

  return {
    won,
    winningCells,
    oneAwayCells: won ? [] : oneAwayCells,
  };
}
