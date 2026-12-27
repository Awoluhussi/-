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
    outer: 'h-9 w-9',
    inner: 'h-6 w-6',
    letter: 'text-[7px] leading-none',
    num: 'text-[11px] leading-none',
  },
  sm: {
    outer: 'h-12 w-12',
    inner: 'h-8 w-8',
    letter: 'text-[8px] leading-none',
    num: 'text-sm leading-none',
  },
  md: {
    outer: 'h-16 w-16',
    inner: 'h-11 w-11',
    letter: 'text-[10px] leading-none',
    num: 'text-lg leading-none',
  },
  lg: {
    outer: 'h-24 w-24 sm:h-28 sm:w-28',
    inner: 'h-16 w-16 sm:h-[74px] sm:w-[74px]',
    letter: 'text-[11px] sm:text-xs leading-none tracking-wider',
    num: 'text-3xl sm:text-4xl leading-none',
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
