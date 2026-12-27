import { Star, Check } from 'lucide-react';
import {
  BINGO_LETTERS,
  FREE_CELL_VALUE,
  type BingoCard,
  type BingoLetter,
} from '../shared/bingo';

interface BingoCardViewProps {
  card: BingoCard;
  calledSet: Set<number>;
  markedSet: Set<number>;
  winningCells?: Array<[number, number]>;
  oneAwayCells?: Array<[number, number]>;
  lastCalled?: number | null;
  autoMark?: boolean;
  interactive?: boolean;
  compact?: boolean;
  shakeNumber?: number | null;
  onCellTap?: (num: number) => void;
}

const HEADER_BG: Record<BingoLetter, string> = {
  B: 'bg-[#E11D48] text-white',
  I: 'bg-[#D97706] text-white',
  N: 'bg-[#7C3AED] text-white',
  G: 'bg-[#059669] text-white',
  O: 'bg-[#2563EB] text-white',
};

const DAUB_BG: Record<BingoLetter, string> = {
  B: 'bg-[#E11D48] text-white shadow-[#E11D48]/35',
  I: 'bg-[#D97706] text-white shadow-[#D97706]/35',
  N: 'bg-[#7C3AED] text-white shadow-[#7C3AED]/35',
  G: 'bg-[#059669] text-white shadow-[#059669]/35',
  O: 'bg-[#2563EB] text-white shadow-[#2563EB]/35',
};

export function BingoCardView({
  card,
  calledSet,
  markedSet,
  winningCells = [],
  oneAwayCells = [],
  lastCalled = null,
  autoMark = true,
  interactive = true,
  compact = false,
  shakeNumber = null,
  onCellTap,
}: BingoCardViewProps) {
  const winningKeySet = new Set(winningCells.map(([r, c]) => `${r},${c}`));
  const oneAwayKeySet = new Set(oneAwayCells.map(([r, c]) => `${r},${c}`));

  return (
    <div
      className={`w-full rounded-2xl bg-[#FBF9F5] text-[#16141F] shadow-2xl shadow-black/40 border border-white/60 ${
        compact ? 'p-2' : 'p-3 sm:p-4'
      }`}
    >
      {/* B-I-N-G-O Header Row */}
      <div className={`grid grid-cols-5 ${compact ? 'gap-1 mb-1' : 'gap-1.5 sm:gap-2 mb-2'}`}>
        {BINGO_LETTERS.map((letter) => (
          <div
            key={letter}
            className={`${HEADER_BG[letter]} rounded-xl flex items-center justify-center font-black tracking-wider select-none ${
              compact ? 'h-8 text-sm' : 'h-10 sm:h-12 text-lg sm:text-2xl'
            }`}
          >
            {letter}
          </div>
        ))}
      </div>

      {/* 5x5 Number Grid */}
      <div className={`grid grid-cols-5 ${compact ? 'gap-1' : 'gap-1.5 sm:gap-2'}`}>
        {card.map((row, rIdx) =>
          row.map((num, cIdx) => {
            const letter = BINGO_LETTERS[cIdx];
            const isFree = num === FREE_CELL_VALUE;
            const key = `${rIdx},${cIdx}`;
            const isWinning = winningKeySet.has(key);
            const isOneAway = !isWinning && oneAwayKeySet.has(key);
            const isCalled = !isFree && calledSet.has(num);
            const isMarked = isFree || markedSet.has(num);
            const isJustCalled = !isFree && num === lastCalled;
            const isShaking = !isFree && shakeNumber === num;

            const showUnmarkedHighlight = !autoMark && isCalled && !isMarked && !isWinning;

            return (
              <button
                key={key}
                type="button"
                disabled={!interactive || isFree}
                onClick={() => {
                  if (interactive && !isFree && onCellTap) {
                    onCellTap(num);
                  }
                }}
                aria-label={
                  isFree
                    ? 'FREE center space'
                    : `${letter} ${num}${isMarked ? ', marked' : isCalled ? ', called' : ''}`
                }
                className={`relative aspect-square rounded-xl flex items-center justify-center transition-transform duration-150 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F2B705] ${
                  compact ? 'min-h-[40px]' : 'min-h-[48px] sm:min-h-[58px]'
                } ${
                  isWinning
                    ? 'bg-[#F2B705] text-[#16141F] ring-2 ring-[#FFF3B0] shadow-lg shadow-[#F2B705]/40'
                    : isFree
                      ? 'bg-gradient-to-br from-[#FCD34D] to-[#F2B705] text-[#16141F]'
                      : isOneAway
                        ? 'bg-[#FEF3C7] text-[#16141F] ring-2 ring-amber-500'
                        : showUnmarkedHighlight
                          ? 'bg-[#EDE9FE] text-[#16141F] ring-2 ring-[#7C3AED]/70'
                          : 'bg-[#F2EDE4] text-[#16141F]'
                } ${interactive && !isFree ? 'active:scale-95 cursor-pointer hover:bg-[#EAE3D5]' : 'cursor-default'} ${
                  isShaking ? 'animate-card-shake ring-2 ring-rose-500' : ''
                }`}
              >
                {isFree ? (
                  <div className="flex flex-col items-center justify-center leading-none">
                    <Star
                      className={`${compact ? 'h-4 w-4' : 'h-5 w-5 sm:h-6 sm:w-6'} fill-[#16141F] text-[#16141F]`}
                    />
                    <span
                      className={`${compact ? 'text-[8px] mt-0.5' : 'text-[9px] sm:text-[10px] mt-0.5'} font-extrabold tracking-wide`}
                    >
                      FREE
                    </span>
                  </div>
                ) : isMarked ? (
                  <div
                    className={`animate-daub-pop flex flex-col items-center justify-center rounded-full shadow-md ${
                      isWinning ? 'bg-[#16141F] text-[#F2B705]' : DAUB_BG[letter]
                    } ${compact ? 'h-[82%] w-[82%]' : 'h-[84%] w-[84%]'} ${
                      isJustCalled && !isWinning ? 'ring-2 ring-[#F2B705] ring-offset-2 ring-offset-[#F2EDE4]' : ''
                    }`}
                  >
                    <span
                      className={`font-black tabular-nums leading-none ${
                        compact ? 'text-xs' : 'text-lg sm:text-2xl'
                      }`}
                    >
                      {num}
                    </span>
                    {!compact && (
                      <Check className="h-3 w-3 opacity-85 -mb-0.5 mt-0.5" strokeWidth={3} />
                    )}
                  </div>
                ) : (
                  <span
                    className={`font-extrabold tabular-nums leading-none ${
                      compact ? 'text-xs' : 'text-lg sm:text-2xl'
                    }`}
                  >
                    {num}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
