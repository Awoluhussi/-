import { getLetterForNumber, type BingoLetter } from '../shared/bingo';

interface BingoBallProps {
  number: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  animate?: boolean;
}

const LETTER_CLASS: Record<BingoLetter, string> = {
  B: 'bingo-ball-b',
  I: 'bingo-ball-i',
  N: 'bingo-ball-n',
  G: 'bingo-ball-g',
  O: 'bingo-ball-o',
};

const SIZE_CLASSES: Record<NonNullable<BingoBallProps['size']>, { outer: string; inner: string; letter: string; num: string }> = {
  xs: {
    outer: 'h-7 w-7 sm:h-8 sm:w-8',
    inner: 'h-[19px] w-[19px] sm:h-5 sm:w-5',
    letter: 'text-[6px] leading-none',
    num: 'text-[9px] sm:text-[10px] leading-none',
  },
  sm: {
    outer: 'h-11 w-11',
    inner: 'h-7 w-7',
    letter: 'text-[8px] leading-none',
    num: 'text-xs leading-none',
  },
  md: {
    outer: 'h-14 w-14',
    inner: 'h-9 w-9',
    letter: 'text-[9px] leading-none',
    num: 'text-base leading-none',
  },
  lg: {
    outer: 'h-12 w-12 sm:h-20 sm:w-20',
    inner: 'h-8 w-8 sm:h-14 sm:w-14',
    letter: 'text-[7px] sm:text-[10px] leading-none tracking-wider',
    num: 'text-sm sm:text-2xl leading-none',
  },
};

export function BingoBall({ number, size = 'md', animate = false }: BingoBallProps) {
  const letter = getLetterForNumber(number);
  const s = SIZE_CLASSES[size];

  return (
    <div
      className={`bingo-ball ${LETTER_CLASS[letter]} ${s.outer} flex items-center justify-center shrink-0 select-none ${
        animate ? 'animate-ball-drop' : ''
      }`}
      aria-label={`${letter} ${number}`}
    >
      <div
        className={`${s.inner} rounded-full bg-[#FBF9F5] text-[#16141F] flex flex-col items-center justify-center shadow-inner`}
      >
        <span className={`${s.letter} font-bold text-[#16141F]/70`}>{letter}</span>
        <span className={`${s.num} font-black tabular-nums tracking-tight`}>{number}</span>
      </div>
    </div>
  );
}
