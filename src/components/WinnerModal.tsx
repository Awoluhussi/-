import { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Trophy, RotateCcw, X } from 'lucide-react';
import {
  WIN_PATTERN_LABELS,
  getAmharicCallPhrase,
  type WinnerEntry,
} from '../shared/bingo';
import { BingoBall } from './BingoBall';
import { BingoCardView } from './BingoCardView';

interface WinnerModalProps {
  winners: WinnerEntry[];
  calledSet: Set<number>;
  yourPlayerId: string;
  isHost: boolean;
  onNextRound: () => void;
  onClose: () => void;
}

export function WinnerModal({
  winners,
  calledSet,
  yourPlayerId,
  isHost,
  onNextRound,
  onClose,
}: WinnerModalProps) {
  const isYouWinner = winners.some((w) => w.playerId === yourPlayerId);

  useEffect(() => {
    if (winners.length === 0) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const end = Date.now() + 1800;
    const colors = ['#F2B705', '#E11D48', '#7C3AED', '#059669', '#2563EB'];

    const frame = () => {
      confetti({
        particleCount: 4,
        angle: 60,
        spread: 60,
        origin: { x: 0, y: 0.7 },
        colors,
      });
      confetti({
        particleCount: 4,
        angle: 120,
        spread: 60,
        origin: { x: 1, y: 0.7 },
        colors,
      });
      if (Date.now() < end) {
        requestAnimationFrame(frame);
      }
    };
    frame();
  }, [winners]);

  if (winners.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="winner-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto ahadu-scroll rounded-3xl bg-[#10472E] border border-[#F2B705]/35 shadow-2xl shadow-black/60 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-[#F2B705] text-[#16141F] flex items-center justify-center shrink-0">
              <Trophy className="h-6 w-6" />
            </div>
            <div>
              <h2
                id="winner-modal-title"
                className="text-2xl sm:text-3xl font-black text-[#FBF9F5] tracking-tight"
              >
                {isYouWinner ? 'ቢንጎ! አሸንፈዋል!' : 'ቢንጎ! አሸናፊ አለ!'}
              </h2>
              <p className="text-sm text-[#FBF9F5]/70">
                Round {winners[0].roundNumber} · {WIN_PATTERN_LABELS[winners[0].pattern].am} ·{' '}
                <span className="tabular-nums">{winners[0].totalCalled}</span>/75 calls
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close winner showcase"
            className="h-11 w-11 rounded-xl bg-white/5 hover:bg-white/10 text-[#FBF9F5]/80 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Winners & their exact winning cards */}
        <div className={`grid gap-5 ${winners.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1 max-w-md mx-auto'}`}>
          {winners.map((winner) => (
            <div key={winner.playerId} className="space-y-3">
              <div className="flex items-center justify-between gap-3 px-1">
                <div className="min-w-0">
                  <p className="text-lg font-extrabold text-[#F2B705] truncate">
                    {winner.playerName}
                    {winner.playerId === yourPlayerId ? ' (You)' : ''}
                  </p>
                  <p className="text-xs text-[#FBF9F5]/65 truncate">
                    ካርቴላ #{winner.cardNumber}
                    {winner.username ? ` · @${winner.username}` : ''} ·{' '}
                    {getAmharicCallPhrase(winner.winningNumber)}
                  </p>
                </div>
                {winner.winningNumber > 0 && <BingoBall number={winner.winningNumber} size="sm" />}
              </div>

              <BingoCardView
                card={winner.card}
                calledSet={calledSet}
                markedSet={calledSet}
                winningCells={winner.winningCells}
                interactive={false}
                compact={winners.length > 1}
              />
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-col sm:flex-row items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-sm font-semibold text-[#FBF9F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            ቦርዱን እይ / View Board
          </button>
          {isHost ? (
            <button
              type="button"
              onClick={onNextRound}
              className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] text-sm font-extrabold text-[#16141F] flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
              አዲስ ዙር / New Round
            </button>
          ) : (
            <span className="text-xs text-[#FBF9F5]/60">
              አስተናጋጁ አዲስ ዙር እስኪጀምር ይጠብቁ...
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
