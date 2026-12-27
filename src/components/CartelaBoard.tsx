import { TOTAL_CARTELAS, type TakenCard } from '../shared/bingo';

interface CartelaBoardProps {
  takenCards: TakenCard[];
  yourPlayerId: string;
  yourCardNumber: number | null;
  selectable: boolean;
  onSelectCard: (cardNumber: number) => void;
}

const ALL_NUMBERS: number[] = Array.from({ length: TOTAL_CARTELAS }, (_, i) => i + 1);

export function CartelaBoard({
  takenCards,
  yourPlayerId,
  yourCardNumber,
  selectable,
  onSelectCard,
}: CartelaBoardProps) {
  const takenMap = new Map<number, TakenCard>();
  for (const item of takenCards) {
    takenMap.set(item.cardNumber, item);
  }

  return (
    <div aria-label="1 to 200 Cartela number selection grid">
      <div className="grid grid-cols-7 sm:grid-cols-10 gap-1.5 sm:gap-2">
        {ALL_NUMBERS.map((num) => {
          const owner = takenMap.get(num);
          const isYours = yourCardNumber === num || owner?.playerId === yourPlayerId;
          const isTakenByOther = Boolean(owner && !isYours);
          const disabled = !selectable || isTakenByOther;

          return (
            <button
              key={num}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (!disabled) onSelectCard(num);
              }}
              title={
                isYours
                  ? `Your Cartela #${num}`
                  : isTakenByOther
                    ? `#${num} — Taken by ${owner?.playerName}`
                    : `Select Cartela #${num}`
              }
              aria-label={
                isYours
                  ? `Cartela ${num}, selected by you`
                  : isTakenByOther
                    ? `Cartela ${num}, taken by ${owner?.playerName}`
                    : `Select Cartela ${num}`
              }
              className={`h-[46px] sm:h-[44px] rounded-[10px] text-[15px] sm:text-sm font-extrabold tabular-nums flex items-center justify-center transition-transform duration-100 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] ${
                isYours
                  ? 'tile-selected font-black'
                  : isTakenByOther
                    ? 'tile-taken cursor-not-allowed'
                    : selectable
                      ? 'tile-free text-[#FBF9F5] cursor-pointer active:scale-95'
                      : 'tile-free text-[#FBF9F5]/50 cursor-default'
              }`}
            >
              {num}
            </button>
          );
        })}
      </div>
    </div>
  );
}
