import { BINGO_LETTERS, BINGO_RANGES, type BingoLetter } from '../shared/bingo';

interface MasterBoardProps {
  calledSet: Set<number>;
  currentNumber: number | null;
}

const LETTER_ACCENT: Record<BingoLetter, { label: string; active: string }> = {
  B: { label: 'text-[#FB7185]', active: 'bg-[#E11D48] text-white' },
  I: { label: 'text-[#FCD34D]', active: 'bg-[#D97706] text-white' },
  N: { label: 'text-[#C4B5FD]', active: 'bg-[#7C3AED] text-white' },
  G: { label: 'text-[#6EE7B7]', active: 'bg-[#059669] text-white' },
  O: { label: 'text-[#93C5FD]', active: 'bg-[#2563EB] text-white' },
};

export function MasterBoard({ calledSet, currentNumber }: MasterBoardProps) {
  return (
    <div className="space-y-1.5" aria-label="1 to 75 called numbers board">
      {BINGO_LETTERS.map((letter) => {
        const [min, max] = BINGO_RANGES[letter];
        const nums: number[] = [];
        for (let n = min; n <= max; n++) nums.push(n);
        const accent = LETTER_ACCENT[letter];

        return (
          <div key={letter} className="grid grid-cols-[24px_1fr] items-center gap-1.5">
            <span className={`text-sm font-black text-center ${accent.label}`}>{letter}</span>
            <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1">
              {nums.map((num) => {
                const isCalled = calledSet.has(num);
                const isCurrent = currentNumber === num;
                return (
                  <div
                    key={num}
                    className={`h-7 rounded-md flex items-center justify-center text-[11px] font-bold tabular-nums transition-colors duration-150 select-none ${
                      isCurrent
                        ? `${accent.active} ring-2 ring-[#F2B705]`
                        : isCalled
                          ? accent.active
                          : 'bg-white/[0.04] text-[#FBF9F5]/30'
                    }`}
                  >
                    {num}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
