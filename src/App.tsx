import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipForward,
  RotateCcw,
  Trophy,
  Sparkles,
  CheckCircle2,
  Search,
  Radio,
  Wallet,
  Gamepad2,
  LayoutGrid,
  Eye,
  X,
} from 'lucide-react';
import {
  AMHARIC_EVENT_PHRASES,
  DEFAULT_AMHARIC_VOICE,
  FREE_CELL_VALUE,
  WIN_PATTERN_LABELS,
  evaluateCardWin,
  getAmharicCallPhrase,
  getCardNumbers,
  type BingoCard,
  type ClientMessage,
  type PublicPlayer,
  type RoomSnapshot,
  type ServerMessage,
  type TakenCard,
  type WinnerEntry,
} from './shared/bingo';
import { formatEtb, type WalletSummary } from './shared/wallet';
import { initTelegramMiniApp, triggerHaptic, type TelegramContextInfo } from './lib/telegram';
import { playAmharicVoice, playChime, stopAllAudio, unlockAudio } from './lib/audio';
import { BingoBall } from './components/BingoBall';
import { BingoCardView } from './components/BingoCardView';
import { MasterBoard } from './components/MasterBoard';
import { CartelaBoard } from './components/CartelaBoard';
import { WinnerModal } from './components/WinnerModal';
import { LobbyRoomsModal } from './components/LobbyRoomsModal';
import { WalletModal } from './components/WalletModal';

type BottomTab = 'bingo' | 'wallet' | 'rank';

const CARD_STAKE_ETB = 10;
const STORAGE_PLAYER_ID = 'ahadu_bingo_player_id';
const STORAGE_PLAYER_NAME = 'ahadu_bingo_player_name';
const STORAGE_VOICE_ON = 'ahadu_bingo_voice_on';
const STORAGE_AUTO_MARK = 'ahadu_bingo_auto_mark';

function getOrCreatePlayerId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_PLAYER_ID);
    if (existing) return existing;
    const generated = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(STORAGE_PLAYER_ID, generated);
    return generated;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function getInitialRoomId(tgStartParam?: string): string {
  if (tgStartParam) {
    const cleanTg = tgStartParam.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    if (cleanTg) return cleanTg;
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const qRoom = params.get('room');
    if (qRoom) {
      const cleanQ = qRoom.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
      if (cleanQ) return cleanQ;
    }
  }
  return 'AHADU-1';
}

export default function App() {
  const telegramCtx = useMemo<TelegramContextInfo>(() => initTelegramMiniApp(), []);
  const playerId = useMemo(
    () => telegramCtx.user?.id || getOrCreatePlayerId(),
    [telegramCtx.user?.id]
  );

  const [roomId, setRoomId] = useState<string>(() => getInitialRoomId(telegramCtx.startParam));
  const [playerName, setPlayerName] = useState<string>(() => {
    if (telegramCtx.user?.name) return telegramCtx.user.name;
    try {
      return localStorage.getItem(STORAGE_PLAYER_NAME) || '';
    } catch {
      return '';
    }
  });

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [cardNumber, setCardNumber] = useState<number | null>(null);
  const [card, setCard] = useState<BingoCard | null>(null);
  const [takenCards, setTakenCards] = useState<TakenCard[]>([]);
  const [calledNumbers, setCalledNumbers] = useState<number[]>([]);
  const [markedNumbers, setMarkedNumbers] = useState<Set<number>>(() => new Set());
  const [players, setPlayers] = useState<PublicPlayer[]>([]);
  const [winners, setWinners] = useState<WinnerEntry[]>([]);
  const [recentWinners, setRecentWinners] = useState<RoomSnapshot['recentWinners']>([]);
  const [showWinnerModal, setShowWinnerModal] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' | 'gold' } | null>(null);

  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_VOICE_ON);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [autoMark, setAutoMark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_AUTO_MARK);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [voiceTesting, setVoiceTesting] = useState(false);
  const [shakeNumber, setShakeNumber] = useState<number | null>(null);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);

  const [bottomTab, setBottomTab] = useState<BottomTab>(() => {
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab === 'wallet' || qTab === 'rank') return qTab;
    }
    return 'bingo';
  });
  const [showCardPreview, setShowCardPreview] = useState(false);
  const [playerQuery, setPlayerQuery] = useState('');
  const [showRoomsModal, setShowRoomsModal] = useState(false);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const voiceEnabledRef = useRef(voiceEnabled);
  const autoMarkRef = useRef(autoMark);
  const cardRef = useRef<BingoCard | null>(card);
  const playerNameRef = useRef(playerName);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quotaNoticeShownRef = useRef(false);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    if (!voiceEnabled) {
      stopAllAudio();
    }
    try {
      localStorage.setItem(STORAGE_VOICE_ON, String(voiceEnabled));
    } catch {
      // ignore
    }
  }, [voiceEnabled]);

  useEffect(() => {
    autoMarkRef.current = autoMark;
    try {
      localStorage.setItem(STORAGE_AUTO_MARK, String(autoMark));
    } catch {
      // ignore
    }
  }, [autoMark]);

  useEffect(() => {
    cardRef.current = card;
  }, [card]);

  useEffect(() => {
    playerNameRef.current = playerName;
  }, [playerName]);

  // Unlock Web Audio on the very first user tap anywhere so live ball calls always have sound
  useEffect(() => {
    const unlockOnGesture = () => {
      unlockAudio();
    };
    window.addEventListener('pointerdown', unlockOnGesture, { passive: true, once: true });
    window.addEventListener('touchstart', unlockOnGesture, { passive: true, once: true });
    window.addEventListener('click', unlockOnGesture, { passive: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('touchstart', unlockOnGesture);
      window.removeEventListener('click', unlockOnGesture);
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch(`/api/wallet/${encodeURIComponent(playerId)}`)
      .then((r) => r.json())
      .then((data: { wallet?: WalletSummary }) => {
        if (active && data.wallet) {
          setWallet(data.wallet);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [playerId]);

  const showToast = useCallback((text: string, tone: 'info' | 'error' | 'gold' = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const sendMessage = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    const nextCallAt = snapshot?.nextCallAt;
    const status = snapshot?.status;
    if (!nextCallAt || status !== 'PLAYING') {
      setCountdownSec(null);
      return;
    }

    const update = () => {
      const diff = Math.max(0, nextCallAt - Date.now());
      setCountdownSec(diff / 1000);
    };
    update();
    const id = setInterval(update, 120);
    return () => clearInterval(id);
  }, [snapshot?.nextCallAt, snapshot?.status]);

  useEffect(() => {
    let closedByEffect = false;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (closedByEffect) {
          ws.close();
          return;
        }
        attempt = 0;
        setWsConnected(true);

        const defaultName =
          playerNameRef.current ||
          telegramCtx.user?.name ||
          `ተጫዋች ${playerId.slice(-4).toUpperCase()}`;

        if (!playerNameRef.current) {
          setPlayerName(defaultName);
        }

        const joinMsg: ClientMessage = {
          type: 'join',
          roomId,
          playerId,
          name: defaultName,
          username: telegramCtx.user?.username,
          photoUrl: telegramCtx.user?.photoUrl,
          isTelegram: telegramCtx.isTelegram,
          initData: telegramCtx.initData,
        };
        ws.send(JSON.stringify(joinMsg));
      };

      ws.onmessage = (event) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'room:state': {
            const s = msg.snapshot;
            setSnapshot(s);
            setCardNumber(s.you.cardNumber);
            setCard(s.you.card);
            setTakenCards(s.takenCards || []);
            setCalledNumbers(s.calledNumbers);
            setPlayers(s.players);
            setWinners(s.winners);
            setRecentWinners(s.recentWinners);
            setShowWinnerModal(s.status === 'WINNER' && s.winners.length > 0);
            setPlayerName(s.you.name);

            const initialMarked = new Set<number>(s.you.markedNumbers);
            if (autoMarkRef.current) {
              const cardNums = getCardNumbers(s.you.card);
              for (const n of s.calledNumbers) {
                if (cardNums.has(n)) initialMarked.add(n);
              }
            }
            setMarkedNumbers(initialMarked);
            break;
          }

          case 'room:cards': {
            setTakenCards(msg.takenCards);
            break;
          }

          case 'player:card': {
            setCardNumber(msg.cardNumber);
            setCard(msg.card);
            setMarkedNumbers(new Set(msg.markedNumbers));
            break;
          }

          case 'player:roster': {
            setPlayers(msg.players);
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    playerCount: msg.playerCount,
                    hostId: msg.hostId,
                    you: { ...prev.you, isHost: prev.you.id === msg.hostId },
                  }
                : prev
            );
            break;
          }

          case 'game:status': {
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    status: msg.status,
                    roundNumber: msg.roundNumber,
                    nextCallAt: msg.nextCallAt,
                    settings: msg.settings,
                  }
                : prev
            );
            if (msg.status === 'LOBBY') {
              setCalledNumbers([]);
              setMarkedNumbers(new Set());
              setWinners([]);
              setShowWinnerModal(false);
              setShowCardPreview(false);
            }
            break;
          }

          case 'game:number_called': {
            setCalledNumbers(msg.calledNumbers);
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    calledNumbers: msg.calledNumbers,
                    currentNumber: msg.number,
                    nextCallAt: msg.nextCallAt,
                  }
                : prev
            );

            if (autoMarkRef.current && cardRef.current) {
              const cardNums = getCardNumbers(cardRef.current);
              if (cardNums.has(msg.number)) {
                setMarkedNumbers((prev) => {
                  const next = new Set(prev);
                  next.add(msg.number);
                  return next;
                });
                triggerHaptic('ball');
              }
            }

            if (voiceEnabledRef.current) {
              void playAmharicVoice({
                kind: 'number',
                number: msg.number,
                voice: DEFAULT_AMHARIC_VOICE,
                fallbackPhrase: getAmharicCallPhrase(msg.number),
              }).then((result) => {
                if (result === 'quota' && !quotaNoticeShownRef.current) {
                  quotaNoticeShownRef.current = true;
                  showToast('የዛሬው ነፃ የአማርኛ ድምፅ ገደብ ተሞልቷል።', 'error');
                }
              });
            }
            break;
          }

          case 'game:winner': {
            setWinners(msg.winners);
            setRecentWinners(msg.recentWinners);
            setShowWinnerModal(true);
            triggerHaptic('win');
            if (voiceEnabledRef.current) {
              void playAmharicVoice({
                kind: 'winner',
                voice: DEFAULT_AMHARIC_VOICE,
                fallbackPhrase: AMHARIC_EVENT_PHRASES.winner,
              });
            }
            break;
          }

          case 'error': {
            triggerHaptic('error');
            if (voiceEnabledRef.current) playChime('error');
            showToast(msg.messageAm || msg.message, 'error');
            break;
          }

          case 'notice': {
            showToast(msg.messageAm || msg.message, 'gold');
            break;
          }
        }
      };

      ws.onclose = () => {
        if (closedByEffect) return;
        setWsConnected(false);
        const delay = Math.min(5000, 800 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimerRef.current = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) wsRef.current.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, playerId, telegramCtx.isTelegram, telegramCtx.initData]);

  const handleSelectRoom = (nextRoomId: string) => {
    const clean = nextRoomId.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    if (!clean || clean === roomId) return;
    setRoomId(clean);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', clean);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  };

  const toggleAutoMark = () => {
    unlockAudio();
    const next = !autoMark;
    setAutoMark(next);
    if (next && card) {
      const cardNums = getCardNumbers(card);
      setMarkedNumbers((prev) => {
        const updated = new Set(prev);
        for (const n of calledNumbers) {
          if (cardNums.has(n)) updated.add(n);
        }
        return updated;
      });
    }
  };

  const handleToggleVoice = () => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      if (next) {
        unlockAudio();
      } else {
        stopAllAudio();
      }
      return next;
    });
  };

  const handleTestVoice = async () => {
    unlockAudio();
    if (!voiceEnabled) setVoiceEnabled(true);
    setVoiceTesting(true);
    const targetNum = currentNumber || 15;
    const result = await playAmharicVoice({
      kind: 'number',
      number: targetNum,
      voice: DEFAULT_AMHARIC_VOICE,
      fallbackPhrase: getAmharicCallPhrase(targetNum),
    });
    if (result === 'quota') {
      showToast('የዛሬው ነፃ የአማርኛ ድምፅ ገደብ ተሞልቷል።', 'error');
    } else if (result === 'muted') {
      showToast('እባክዎ የስልክዎን ድምፅ ይክፈቱና እንደገና ይሞክሩ።', 'error');
    } else {
      showToast(`🔊 ${getAmharicCallPhrase(targetNum)}`, 'gold');
    }
    setVoiceTesting(false);
  };

  const calledSet = useMemo(() => new Set(calledNumbers), [calledNumbers]);
  const currentNumber =
    calledNumbers.length > 0 ? calledNumbers[calledNumbers.length - 1] : null;
  const recentBalls = useMemo(
    () => calledNumbers.slice(0, -1).slice(-4).reverse(),
    [calledNumbers]
  );

  const cardEval = useMemo(() => {
    if (!card || !snapshot) {
      return {
        won: false,
        winningCells: [] as Array<[number, number]>,
        oneAwayCells: [] as Array<[number, number]>,
      };
    }
    return evaluateCardWin(card, calledSet, snapshot.settings.winPattern);
  }, [card, calledSet, snapshot]);

  const handleCellTap = (num: number) => {
    unlockAudio();
    if (num === FREE_CELL_VALUE) return;
    if (!calledSet.has(num)) {
      triggerHaptic('error');
      setShakeNumber(num);
      setTimeout(() => setShakeNumber((prev) => (prev === num ? null : prev)), 260);
      showToast(`${getAmharicCallPhrase(num)} ገና አልተጠራም`, 'error');
      return;
    }

    triggerHaptic('tap');
    if (voiceEnabled) playChime('daub');
    setMarkedNumbers((prev) => {
      const next = new Set(prev);
      next.add(num);
      return next;
    });
    sendMessage({ type: 'mark_number', number: num });
  };

  const rankedPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    const sorted = [...players].sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.markedCount - a.markedCount;
    });
    if (!q) return sorted;
    return sorted.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.username && p.username.toLowerCase().includes(q)) ||
        String(p.cardNumber).includes(q)
    );
  }, [players, playerQuery]);

  const isHost = Boolean(snapshot?.you.isHost);
  const status = snapshot?.status ?? 'LOBBY';
  const callIntervalSec = snapshot?.settings.callIntervalSec ?? 5;
  const countdownPct =
    countdownSec !== null && callIntervalSec > 0
      ? Math.max(0, Math.min(100, (countdownSec / callIntervalSec) * 100))
      : 0;
  const potAmount = takenCards.length * CARD_STAKE_ETB;
  const badgeValue =
    status === 'PLAYING'
      ? currentNumber ?? (countdownSec !== null ? Math.ceil(countdownSec) : '•')
      : cardNumber ?? '—';

  return (
    <div className="ahadu-canvas min-h-screen flex flex-col">
      {/* Sticky Top Header: 3 Tactile Stat Boxes + Slim Brand Strip */}
      <header className="sticky top-0 z-30 bg-[#062615]/95 backdrop-blur-md px-2 pt-2 pb-1.5 border-b border-white/[0.06]">
        <div className="max-w-[780px] mx-auto space-y-1.5">
          {/* 3-Box HUD Row (PLAY | ደራሽ Pot | WIN) */}
          <div className="grid grid-cols-[1fr_1.48fr_1fr] gap-2 items-stretch">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setBottomTab('wallet');
              }}
              className="hud-box rounded-2xl border border-[#84CC16]/35 px-2.5 py-1.5 text-left flex flex-col justify-center cursor-pointer active:scale-[0.98] transition-transform min-w-0"
            >
              <div className="flex items-center gap-1 text-[11px] font-black tracking-wide text-[#FBF9F5]/95">
                <Gamepad2 className="h-3.5 w-3.5 text-[#4ADE80] shrink-0" />
                <span>PLAY</span>
              </div>
              <span className="text-[15px] sm:text-base font-black text-[#FBF9F5] tabular-nums leading-tight truncate mt-0.5">
                {formatEtb(wallet?.balance ?? 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowRoomsModal(true)}
              className="hud-box rounded-2xl border border-[#FACC15]/80 px-2.5 py-1.5 text-center flex flex-col items-center justify-center cursor-pointer active:scale-[0.98] transition-transform min-w-0"
            >
              <span className="text-xs font-extrabold text-[#FBF9F5] leading-none">
                ደራሽ
              </span>
              <span className="text-base sm:text-lg font-black text-[#FBF9F5] tabular-nums leading-tight mt-0.5">
                {formatEtb(potAmount)}
              </span>
              <span className="text-[10.5px] sm:text-[11px] font-bold text-[#FBF9F5]/90 tabular-nums leading-tight truncate">
                የተያዙ ካርዶች: {takenCards.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                setBottomTab('rank');
              }}
              className="hud-box rounded-2xl border border-[#84CC16]/35 px-2.5 py-1.5 text-right flex flex-col items-end justify-center cursor-pointer active:scale-[0.98] transition-transform min-w-0"
            >
              <div className="flex items-center gap-1 text-[11px] font-black tracking-wide text-[#FBF9F5]/95">
                <Trophy className="h-3.5 w-3.5 text-[#FACC15] shrink-0" />
                <span>WIN</span>
              </div>
              <span className="text-[15px] sm:text-base font-black text-[#FBF9F5] tabular-nums leading-tight truncate mt-0.5">
                {formatEtb(wallet?.totalWon ?? 0)}
              </span>
            </button>
          </div>

          {/* Slim Brand Bar: Mute Icon | አሃዱ · ቢንጎ | Gold-Bordered Number Badge */}
          <div className="flex items-center justify-between gap-2 px-0.5 pt-0.5">
            <button
              type="button"
              onClick={handleToggleVoice}
              aria-label={voiceEnabled ? 'Mute Amharic voice' : 'Unmute Amharic voice'}
              aria-pressed={voiceEnabled}
              className={`h-8 w-8 rounded-lg flex items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                voiceEnabled
                  ? 'bg-[#0D3B22] border-[#4ADE80]/40 text-[#4ADE80]'
                  : 'bg-[#0B1D14] border-rose-400/50 text-rose-400'
              }`}
            >
              {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <span className="text-[15px] sm:text-base font-black tracking-[0.14em] uppercase whitespace-nowrap select-none">
              <span className="text-[#FACC15]">አሃዱ</span>
              <span className="text-white/40 mx-1.5">•</span>
              <span className="text-[#4ADE80]">ቢንጎ</span>
            </span>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('tap');
                if (status === 'LOBBY') {
                  setShowCardPreview(true);
                } else {
                  setBottomTab('bingo');
                }
              }}
              aria-label="Current number or selected card"
              className="min-w-[40px] h-8 px-2 rounded-lg border-2 border-[#FACC15] bg-[#072616] text-sm font-black text-[#FBF9F5] tabular-nums flex items-center justify-center shadow-[0_0_8px_rgba(250,204,21,0.3)] cursor-pointer shrink-0"
            >
              {badgeValue}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area (padded for fixed bottom nav) */}
      <main className="flex-1 w-full max-w-[780px] mx-auto px-2 pt-2 pb-28">
        {toast && (
          <div
            role="status"
            className={`mb-2 px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              toast.tone === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                : toast.tone === 'gold'
                  ? 'bg-[#FACC15]/15 border-[#FACC15]/40 text-[#FEF08A]'
                  : 'bg-white/10 border-white/15 text-[#FBF9F5]'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* TAB 1: BINGO (Lobby 1-200 Grid OR Live Play Arena) */}
        {bottomTab === 'bingo' && status === 'LOBBY' && (
          <>
            <CartelaBoard
              takenCards={takenCards}
              yourPlayerId={playerId}
              yourCardNumber={cardNumber}
              selectable={true}
              onSelectCard={(num) => {
                triggerHaptic('tap');
                sendMessage({ type: 'select_card', cardNumber: num });
              }}
            />

            {/* Floating Slim Action Bar Above Bottom Nav */}
            <div className="fixed bottom-[64px] left-0 right-0 z-20 px-2 pb-1.5 pointer-events-none">
              <div className="max-w-[780px] mx-auto flex items-center justify-between gap-2 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => setShowCardPreview(true)}
                  className="h-10 px-3.5 rounded-xl bg-[#0B331D]/95 backdrop-blur-md border border-emerald-400/35 text-xs font-extrabold text-[#FBF9F5] flex items-center gap-1.5 shadow-lg cursor-pointer"
                >
                  <Eye className="h-4 w-4 text-[#FACC15]" />
                  <span className="tabular-nums">ካርድ #{cardNumber ?? '—'}</span>
                </button>

                {isHost && (
                  <button
                    type="button"
                    onClick={() => {
                      unlockAudio();
                      sendMessage({ type: 'start_game' });
                    }}
                    className="h-10 px-5 rounded-xl bg-gradient-to-b from-[#FDE047] to-[#EAB308] text-[#062615] text-xs font-black tracking-wide flex items-center gap-1.5 shadow-lg shadow-black/50 cursor-pointer active:scale-95 transition-transform"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>ጨዋታ ጀምር</span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {bottomTab === 'bingo' && status !== 'LOBBY' && (
          <div className="space-y-2.5">
            {/* Compact Live Ball Caller Strip */}
            <section className="rounded-2xl bg-[#0A361E]/95 border border-emerald-400/25 p-2.5">
              <div className="flex items-center gap-2.5">
                {currentNumber ? (
                  <BingoBall key={currentNumber} number={currentNumber} size="lg" animate />
                ) : (
                  <div className="h-12 w-12 rounded-full border-2 border-dashed border-[#FACC15]/50 flex items-center justify-center text-xs font-black text-[#FACC15] shrink-0">
                    1–75
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#FBF9F5]/75 tabular-nums">
                      {calledNumbers.length}/75 · {status === 'PAUSED' ? 'ቆሟል' : status === 'WINNER' ? 'ተጠናቋል' : `${callIntervalSec}s`}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={toggleAutoMark}
                        aria-pressed={autoMark}
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border flex items-center gap-1 cursor-pointer ${
                          autoMark
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                            : 'bg-white/5 border-white/15 text-white/60'
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Auto</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleTestVoice}
                        disabled={voiceTesting}
                        className="text-[11px] font-bold text-[#FACC15] flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                      >
                        <Radio className="h-3 w-3" />
                        <span>Test</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-base sm:text-lg font-black text-[#FBF9F5] truncate leading-tight mt-0.5">
                    {currentNumber ? getAmharicCallPhrase(currentNumber) : 'አሃዱ ቢንጎ'}
                  </p>

                  <div className="mt-1 h-1 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-[#FACC15] transition-[width] duration-100 ease-linear"
                      style={{ width: status === 'PLAYING' ? `${countdownPct}%` : '0%' }}
                    />
                  </div>
                </div>
              </div>

              {recentBalls.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5 overflow-x-auto ahadu-scroll">
                  {recentBalls.map((n) => (
                    <BingoBall key={n} number={n} size="xs" />
                  ))}
                </div>
              )}

              {isHost && (
                <div className="mt-2 pt-2 border-t border-white/10 flex items-center gap-2">
                  {status === 'PLAYING' && (
                    <>
                      <button
                        type="button"
                        onClick={() => sendMessage({ type: 'pause_game' })}
                        className="flex-1 h-9 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#FBF9F5] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio();
                          sendMessage({ type: 'call_now' });
                        }}
                        className="flex-1 h-9 rounded-xl bg-[#FACC15] text-[#062615] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        አሁን ጥራ
                      </button>
                    </>
                  )}
                  {status === 'PAUSED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio();
                          sendMessage({ type: 'resume_game' });
                        }}
                        className="flex-1 h-9 rounded-xl bg-[#FACC15] text-[#062615] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        ቀጥል
                      </button>
                      <button
                        type="button"
                        onClick={() => sendMessage({ type: 'next_round' })}
                        className="h-9 px-3.5 rounded-xl bg-white/10 text-xs font-bold text-[#FBF9F5] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset
                      </button>
                    </>
                  )}
                  {status === 'WINNER' && (
                    <button
                      type="button"
                      onClick={() => sendMessage({ type: 'next_round' })}
                      className="flex-1 h-9 rounded-xl bg-[#FACC15] text-[#062615] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      አዲስ ዙር / New Round
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* One-Away Alert */}
            {status === 'PLAYING' && cardEval.oneAwayCells.length > 0 && !cardEval.won && (
              <div className="px-3 py-2 rounded-xl bg-[#FACC15]/15 border border-[#FACC15]/45 flex items-center justify-between text-xs font-bold text-[#FEF08A]">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-[#FACC15]" />
                  አንድ ቁጥር ብቻ ቀርቷል!
                </span>
                <span className="tabular-nums">{cardEval.oneAwayCells.length}</span>
              </div>
            )}

            {/* 1-75 Master Caller Board (on top) */}
            <section className="rounded-2xl bg-[#0A361E]/95 border border-emerald-400/20 p-2.5 overflow-x-auto ahadu-scroll">
              <div className="min-w-[330px]">
                <MasterBoard calledSet={calledSet} currentNumber={currentNumber} />
              </div>
            </section>

            {/* Claim BINGO Button (middle) */}
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                sendMessage({ type: 'claim_bingo' });
              }}
              className={`w-full h-12 rounded-2xl font-black text-base tracking-wide flex items-center justify-center gap-2 transition-transform active:scale-[0.98] cursor-pointer ${
                cardEval.won
                  ? 'bg-gradient-to-b from-[#FDE047] to-[#EAB308] text-[#062615] shadow-lg shadow-[#FACC15]/30'
                  : 'bg-[#0E4427] border border-emerald-400/35 text-[#FBF9F5]'
              }`}
            >
              <Trophy className="h-5 w-5" />
              <span>{cardEval.won ? 'ቢንጎ! (CLAIM BINGO!)' : 'ቢንጎ! / BINGO'}</span>
            </button>

            {/* 5x5 American Bingo Card (below) */}
            {card ? (
              <BingoCardView
                card={card}
                calledSet={calledSet}
                markedSet={markedNumbers}
                winningCells={cardEval.winningCells}
                oneAwayCells={cardEval.oneAwayCells}
                lastCalled={currentNumber}
                autoMark={autoMark}
                interactive={status === 'PLAYING' || status === 'PAUSED'}
                shakeNumber={shakeNumber}
                onCellTap={handleCellTap}
              />
            ) : (
              <div className="aspect-square w-full rounded-2xl bg-[#0A361E] border border-white/10 flex items-center justify-center text-sm text-[#FBF9F5]/60">
                {wsConnected ? 'Preparing card...' : 'Connecting...'}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: WALLET (Inline Deposit / Withdraw / History) */}
        {bottomTab === 'wallet' && (
          <WalletModal
            isOpen={true}
            embedded={true}
            playerId={playerId}
            playerName={playerName || 'Player'}
            initData={telegramCtx.initData}
            wallet={wallet}
            onWalletUpdate={setWallet}
            onClose={() => setBottomTab('bingo')}
          />
        )}

        {/* TAB 3: RANK (Recent Winners + Live Players Leaderboard) */}
        {bottomTab === 'rank' && (
          <div className="space-y-3 max-w-lg mx-auto">
            {winners.length > 0 && (
              <button
                type="button"
                onClick={() => setShowWinnerModal(true)}
                className="w-full h-11 rounded-2xl bg-gradient-to-b from-[#FDE047] to-[#EAB308] text-[#062615] text-sm font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <Trophy className="h-4 w-4" />
                የአሸናፊውን ካርድ እይ
              </button>
            )}

            <section className="rounded-2xl bg-[#0A361E]/95 border border-emerald-400/20 p-3.5 space-y-2.5">
              <h2 className="text-sm font-extrabold text-[#FACC15] flex items-center gap-1.5">
                <Trophy className="h-4 w-4" />
                የቅርብ አሸናፊዎች / Winners
              </h2>
              {recentWinners.length === 0 ? (
                <p className="text-xs text-[#FBF9F5]/55 py-4 text-center">
                  በዚህ አዳራሽ ገና አሸናፊ አልተመዘገበም።
                </p>
              ) : (
                <div className="divide-y divide-white/[0.07] max-h-[220px] overflow-y-auto ahadu-scroll">
                  {recentWinners.map((w, idx) => (
                    <div
                      key={`${w.roundNumber}-${w.wonAt}-${idx}`}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[#FBF9F5] truncate">{w.playerName}</p>
                        <p className="text-[11px] text-[#FBF9F5]/55 tabular-nums">
                          R{w.roundNumber} · #{w.cardNumber} · {WIN_PATTERN_LABELS[w.pattern].en}
                        </p>
                      </div>
                      <span className="font-black text-[#4ADE80] tabular-nums shrink-0">
                        {w.totalCalled} calls
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-[#0A361E]/95 border border-emerald-400/20 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-[#FBF9F5]">
                  ተጫዋቾች ({players.length}/200)
                </h2>
                <button
                  type="button"
                  onClick={() => setShowRoomsModal(true)}
                  className="text-[11px] font-bold text-[#4ADE80] cursor-pointer"
                >
                  {roomId}
                </button>
              </div>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-[#FBF9F5]/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={playerQuery}
                  onChange={(e) => setPlayerQuery(e.target.value)}
                  placeholder="ተጫዋች ወይም ካርድ # ፈልግ..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#062615] border border-white/10 text-xs text-[#FBF9F5] placeholder:text-[#FBF9F5]/35 focus:outline-none focus:border-[#FACC15]"
                />
              </div>
              <div className="divide-y divide-white/[0.06] max-h-[340px] overflow-y-auto ahadu-scroll">
                {rankedPlayers.map((p, idx) => (
                  <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 text-center font-bold text-[#FBF9F5]/50 tabular-nums shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-[#FBF9F5] truncate">
                          {p.name}
                          {p.id === playerId ? ' (You)' : ''}
                          {p.isHost ? ' · Host' : ''}
                        </p>
                        <p className="text-[10.5px] text-[#FBF9F5]/55 tabular-nums truncate">
                          #{p.cardNumber} · {p.markedCount} marked
                        </p>
                      </div>
                    </div>
                    <span className="font-black text-[#FACC15] tabular-nums shrink-0">
                      {p.wins > 0 ? `${p.wins}W` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Fixed 3-Tab Bottom Navigation Bar (BINGO | WALLET | RANK) */}
      <nav
        aria-label="Main navigation"
        className="fixed bottom-0 left-0 right-0 z-30 bg-[#041D10]/95 backdrop-blur-md border-t border-white/[0.08] pb-[env(safe-area-inset-bottom,0px)]"
      >
        <div className="max-w-[780px] mx-auto grid grid-cols-3 h-[58px]">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('tap');
              setBottomTab('bingo');
            }}
            className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              bottomTab === 'bingo' ? 'text-[#FACC15]' : 'text-[#FBF9F5]/55 hover:text-[#FBF9F5]/80'
            }`}
          >
            <LayoutGrid className="h-5 w-5" />
            <span className="text-[10px] font-black tracking-wider">BINGO</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('tap');
              setBottomTab('wallet');
            }}
            className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              bottomTab === 'wallet' ? 'text-[#FACC15]' : 'text-[#FBF9F5]/55 hover:text-[#FBF9F5]/80'
            }`}
          >
            <Wallet className="h-5 w-5" />
            <span className="text-[10px] font-black tracking-wider">WALLET</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('tap');
              setBottomTab('rank');
            }}
            className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
              bottomTab === 'rank' ? 'text-[#FACC15]' : 'text-[#FBF9F5]/55 hover:text-[#FBF9F5]/80'
            }`}
          >
            <Trophy className="h-5 w-5" />
            <span className="text-[10px] font-black tracking-wider">RANK</span>
          </button>
        </div>
      </nav>

      {/* Quick 5x5 Card Preview Drawer when in Lobby */}
      {showCardPreview && card && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-[#0A361E] border border-emerald-400/30 p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-[#FACC15] tabular-nums">
                ካርቴላ #{cardNumber ?? '—'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCardPreview(false)}
                aria-label="Close card preview"
                className="h-9 w-9 rounded-xl bg-white/10 text-[#FBF9F5] flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <BingoCardView
              card={card}
              calledSet={calledSet}
              markedSet={markedNumbers}
              winningCells={cardEval.winningCells}
              oneAwayCells={cardEval.oneAwayCells}
              lastCalled={currentNumber}
              autoMark={autoMark}
              interactive={false}
              shakeNumber={null}
              onCellTap={() => {}}
            />
          </div>
        </div>
      )}

      {/* Winner Modal */}
      {showWinnerModal && winners.length > 0 && (
        <WinnerModal
          winners={winners}
          calledSet={calledSet}
          yourPlayerId={playerId}
          isHost={isHost}
          onNextRound={() => sendMessage({ type: 'next_round' })}
          onClose={() => setShowWinnerModal(false)}
        />
      )}

      {/* Rooms Modal */}
      <LobbyRoomsModal
        isOpen={showRoomsModal}
        currentRoomId={roomId}
        onSelectRoom={handleSelectRoom}
        onClose={() => setShowRoomsModal(false)}
      />
    </div>
  );
}
