import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipForward,
  RotateCcw,
  Shuffle,
  Users,
  Grid3X3,
  Trophy,
  Send,
  Sparkles,
  CheckCircle2,
  Search,
  Edit3,
  Check,
  Radio,
} from 'lucide-react';
import {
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
  type WinPattern,
  type WinnerEntry,
} from './shared/bingo';
import { initTelegramMiniApp, triggerHaptic, type TelegramContextInfo } from './lib/telegram';
import { playAmharicVoice, playChime, unlockAudio } from './lib/audio';
import { BingoBall } from './components/BingoBall';
import { BingoCardView } from './components/BingoCardView';
import { MasterBoard } from './components/MasterBoard';
import { WinnerModal } from './components/WinnerModal';
import { TelegramConnectModal } from './components/TelegramConnectModal';
import { LobbyRoomsModal } from './components/LobbyRoomsModal';

type SideTab = 'board' | 'players' | 'winners';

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

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [card, setCard] = useState<BingoCard | null>(null);
  const [calledNumbers, setCalledNumbers] = useState<number[]>([]);
  const [markedNumbers, setMarkedNumbers] = useState<Set<number>>(() => new Set());
  const [players, setPlayers] = useState<PublicPlayer[]>([]);
  const [winners, setWinners] = useState<WinnerEntry[]>([]);
  const [recentWinners, setRecentWinners] = useState<RoomSnapshot['recentWinners']>([]);
  const [showWinnerModal, setShowWinnerModal] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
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
  const [sideTab, setSideTab] = useState<SideTab>('board');
  const [playerQuery, setPlayerQuery] = useState('');
  const [showTelegramModal, setShowTelegramModal] = useState(false);
  const [showRoomsModal, setShowRoomsModal] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const voiceEnabledRef = useRef(voiceEnabled);
  const autoMarkRef = useRef(autoMark);
  const cardRef = useRef<BingoCard | null>(card);
  const playerNameRef = useRef(playerName);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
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

  const showToast = useCallback((text: string, tone: 'info' | 'error' | 'gold' = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const sendMessage = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Live countdown ticker toward next automatic ball call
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

  // Connect WebSocket with automatic reconnection and room switching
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
        setReconnecting(false);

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
            setCard(s.you.card);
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

          case 'player:card': {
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

            // Auto-mark matching cell when enabled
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
              playChime('ball');
              void playAmharicVoice({
                kind: 'number',
                number: msg.number,
                fallbackPhrase: getAmharicCallPhrase(msg.number),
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
              playChime('win');
              void playAmharicVoice({
                kind: 'winner',
                fallbackPhrase: 'ቢንጎ! እንኳን ደስ አላችሁ!',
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
        setReconnecting(true);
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

  // Keep URL query param in sync when switching rooms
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

  // Sync newly enabled autoMark against already-called numbers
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
    unlockAudio();
    setVoiceEnabled((v) => !v);
  };

  const handleTestVoice = async () => {
    unlockAudio();
    setVoiceTesting(true);
    playChime('ball');
    const targetNum = currentNumber || 15;
    await playAmharicVoice({
      kind: 'number',
      number: targetNum,
      fallbackPhrase: getAmharicCallPhrase(targetNum),
    });
    setVoiceTesting(false);
  };

  const calledSet = useMemo(() => new Set(calledNumbers), [calledNumbers]);
  const currentNumber =
    calledNumbers.length > 0 ? calledNumbers[calledNumbers.length - 1] : null;
  const recentBalls = useMemo(
    () => calledNumbers.slice(0, -1).slice(-5).reverse(),
    [calledNumbers]
  );

  const cardEval = useMemo(() => {
    if (!card || !snapshot) {
      return { won: false, winningCells: [] as Array<[number, number]>, oneAwayCells: [] as Array<[number, number]> };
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

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameDraft.trim().slice(0, 28);
    if (!cleaned) {
      setEditingName(false);
      return;
    }
    setPlayerName(cleaned);
    try {
      localStorage.setItem(STORAGE_PLAYER_NAME, cleaned);
    } catch {
      // ignore
    }
    sendMessage({ type: 'rename_player', name: cleaned });
    setEditingName(false);
  };

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.username && p.username.toLowerCase().includes(q))
    );
  }, [players, playerQuery]);

  const isHost = Boolean(snapshot?.you.isHost);
  const status = snapshot?.status ?? 'LOBBY';
  const callIntervalSec = snapshot?.settings.callIntervalSec ?? 5;
  const countdownPct =
    countdownSec !== null && callIntervalSec > 0
      ? Math.max(0, Math.min(100, (countdownSec / callIntervalSec) * 100))
      : 0;

  return (
    <div className="ahadu-canvas min-h-screen flex flex-col">
      {/* Compact 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#13111C]/90 backdrop-blur-md border-b border-white/[0.07] flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#play"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="text-lg sm:text-xl font-black tracking-tight text-[#FBF9F5] whitespace-nowrap shrink-0"
        >
          አሀዱ <span className="text-[#F2B705]">ቢንጎ</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#FBF9F5]/75">
          <button
            type="button"
            onClick={() => setShowRoomsModal(true)}
            className="hover:text-[#FBF9F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Rooms
          </button>
          <button
            type="button"
            onClick={() => setSideTab('board')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sideTab === 'board' ? 'text-[#FBF9F5]' : 'hover:text-[#FBF9F5]'
            }`}
          >
            Board
          </button>
          <button
            type="button"
            onClick={() => setSideTab('players')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sideTab === 'players' ? 'text-[#FBF9F5]' : 'hover:text-[#FBF9F5]'
            }`}
          >
            Players
          </button>
          <button
            type="button"
            onClick={() => setSideTab('winners')}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sideTab === 'winners' ? 'text-[#FBF9F5]' : 'hover:text-[#FBF9F5]'
            }`}
          >
            Winners
          </button>
        </nav>

        <button
          type="button"
          onClick={() => setShowTelegramModal(true)}
          className="h-9 px-3.5 sm:px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-bold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          <span>Telegram</span>
        </button>
      </header>

      {/* Main Responsive Workspace */}
      <main className="flex-1 w-full max-w-[1220px] mx-auto px-3 sm:px-6 pt-3 sm:pt-5 pb-10">
        {/* Quiet Unboxed Room Context & Voice Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 pb-3 sm:pb-4 mb-4 border-b border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-[#FBF9F5]/75 min-w-0">
            <button
              type="button"
              onClick={() => setShowRoomsModal(true)}
              className="font-bold text-[#FBF9F5] hover:text-[#F2B705] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {roomId}
            </button>
            <span aria-hidden="true" className="text-[#FBF9F5]/30">·</span>
            <span className="tabular-nums whitespace-nowrap">
              {snapshot?.playerCount ?? 0}/200 ተጫዋቾች
            </span>
            <span aria-hidden="true" className="text-[#FBF9F5]/30">·</span>
            <span className="tabular-nums whitespace-nowrap">
              Round {snapshot?.roundNumber ?? 1}
            </span>
            <span aria-hidden="true" className="text-[#FBF9F5]/30 hidden sm:inline">·</span>
            <span className="hidden sm:inline whitespace-nowrap">
              {snapshot ? WIN_PATTERN_LABELS[snapshot.settings.winPattern].am : 'መስመር'}
            </span>
            {reconnecting && (
              <>
                <span aria-hidden="true" className="text-[#FBF9F5]/30">·</span>
                <span className="text-amber-400 whitespace-nowrap">Reconnecting...</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleVoice}
              className={`h-10 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                voiceEnabled
                  ? 'bg-[#F2B705]/18 text-[#F2B705] border border-[#F2B705]/35'
                  : 'bg-white/[0.05] text-[#FBF9F5]/65 border border-white/10 hover:bg-white/[0.09]'
              }`}
              aria-pressed={voiceEnabled}
            >
              {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              <span>የአማርኛ ድምፅ</span>
            </button>
            <button
              type="button"
              onClick={toggleAutoMark}
              className={`h-10 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoMark
                  ? 'bg-emerald-500/18 text-emerald-300 border border-emerald-500/35'
                  : 'bg-white/[0.05] text-[#FBF9F5]/65 border border-white/10 hover:bg-white/[0.09]'
              }`}
              aria-pressed={autoMark}
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>ራስ-ሰር</span>
            </button>
          </div>
        </div>

        {/* Inline Feedback Toast */}
        {toast && (
          <div
            role="status"
            className={`mb-4 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border ${
              toast.tone === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                : toast.tone === 'gold'
                  ? 'bg-[#F2B705]/15 border-[#F2B705]/35 text-[#FDE68A]'
                  : 'bg-white/10 border-white/15 text-[#FBF9F5]'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Active Ball Caller Banner (Always prominent on mobile & compact top of right column on desktop) */}
        <div className="lg:grid lg:grid-cols-[minmax(0,1.04fr)_minmax(0,0.96fr)] lg:gap-7 items-start space-y-5 lg:space-y-0">
          {/* RIGHT-ON-DESKTOP, TOP-ON-MOBILE: Caller Stage + Controls + Tabs */}
          <div className="lg:order-2 space-y-4">
            {/* Automatic Ball Caller Stage */}
            <section className="rounded-3xl bg-[#1C1928] border border-white/[0.08] p-4 sm:p-5">
              <div className="flex items-center gap-4">
                {/* Active Called Ball */}
                <div className="shrink-0">
                  {currentNumber ? (
                    <BingoBall key={currentNumber} number={currentNumber} size="lg" animate />
                  ) : (
                    <div className="h-24 w-24 sm:h-28 sm:w-28 rounded-full border-2 border-dashed border-white/20 bg-white/[0.03] flex flex-col items-center justify-center text-center px-2">
                      <span className="text-2xl font-black text-[#F2B705]">1–75</span>
                      <span className="text-[10px] text-[#FBF9F5]/55 mt-0.5 leading-tight">
                        ዝግጁ / Ready
                      </span>
                    </div>
                  )}
                </div>

                {/* Call Readout + Recent Balls Rail */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#FBF9F5]/60">
                      {status === 'PLAYING'
                        ? `የተጠራው · ${calledNumbers.length}/75`
                        : status === 'PAUSED'
                          ? `ቆሟል (Paused) · ${calledNumbers.length}/75`
                          : status === 'WINNER'
                            ? `ዙሩ ተጠናቋል · ${calledNumbers.length}/75`
                            : 'ጨዋታው እስኪጀምር ይጠብቁ'}
                    </span>
                    <button
                      type="button"
                      onClick={handleTestVoice}
                      disabled={voiceTesting}
                      className="text-xs font-semibold text-[#F2B705] hover:text-[#FFD03B] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      {voiceTesting ? 'Playing...' : 'Test ድምፅ'}
                    </button>
                  </div>

                  <p className="text-2xl sm:text-3xl font-black text-[#FBF9F5] tracking-tight mt-0.5 truncate">
                    {currentNumber ? getAmharicCallPhrase(currentNumber) : 'አሀዱ ቢንጎ'}
                  </p>

                  {/* Auto-call progress bar */}
                  <div className="mt-2.5 h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-[#F2B705] transition-[width] duration-100 ease-linear"
                      style={{
                        width: status === 'PLAYING' ? `${countdownPct}%` : '0%',
                      }}
                    />
                  </div>

                  {/* Last 5 balls rail */}
                  <div className="mt-3 flex items-center gap-1.5 overflow-x-auto ahadu-scroll pb-0.5">
                    {recentBalls.length > 0 ? (
                      recentBalls.map((n) => <BingoBall key={n} number={n} size="xs" />)
                    ) : (
                      <span className="text-[11px] text-[#FBF9F5]/40">
                        የመጨረሻ 5 ቁጥሮች እዚህ ይታያሉ
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Host Controls (Real server-authoritative commands) */}
              {isHost ? (
                <div className="mt-4 pt-4 border-t border-white/[0.08] space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {status === 'LOBBY' && (
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio();
                          sendMessage({ type: 'start_game' });
                        }}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] text-sm font-extrabold text-[#16141F] flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        ጨዋታ ጀምር / Start
                      </button>
                    )}

                    {status === 'PLAYING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => sendMessage({ type: 'pause_game' })}
                          className="flex-1 min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-bold text-[#FBF9F5] flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Pause className="h-4 w-4" />
                          Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            unlockAudio();
                            sendMessage({ type: 'call_now' });
                          }}
                          className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-sm font-bold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <SkipForward className="h-4 w-4" />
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
                          className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] text-sm font-extrabold text-[#16141F] flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Play className="h-4 w-4 fill-current" />
                          ቀጥል / Resume
                        </button>
                        <button
                          type="button"
                          onClick={() => sendMessage({ type: 'next_round' })}
                          className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-semibold text-[#FBF9F5] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <RotateCcw className="h-4 w-4" />
                          Reset
                        </button>
                      </>
                    )}

                    {status === 'WINNER' && (
                      <button
                        type="button"
                        onClick={() => sendMessage({ type: 'next_round' })}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] text-sm font-extrabold text-[#16141F] flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="h-4 w-4" />
                        አዲስ ዙር / New Round
                      </button>
                    )}
                  </div>

                  {/* Speed & Win Pattern Segmented Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-[#13111C]">
                      {[3, 5, 7].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            sendMessage({ type: 'update_settings', settings: { callIntervalSec: sec } })
                          }
                          className={`px-2.5 py-1.5 rounded-md font-semibold tabular-nums transition-colors whitespace-nowrap cursor-pointer ${
                            callIntervalSec === sec
                              ? 'bg-[#242033] text-[#F2B705]'
                              : 'text-[#FBF9F5]/60 hover:text-[#FBF9F5]'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>

                    {status === 'LOBBY' && (
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-[#13111C]">
                        {(['LINE', 'FOUR_CORNERS', 'FULL_HOUSE'] as WinPattern[]).map((pat) => (
                          <button
                            key={pat}
                            type="button"
                            onClick={() =>
                              sendMessage({ type: 'update_settings', settings: { winPattern: pat } })
                            }
                            className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              snapshot?.settings.winPattern === pat
                                ? 'bg-[#242033] text-[#FBF9F5]'
                                : 'text-[#FBF9F5]/55 hover:text-[#FBF9F5]'
                            }`}
                          >
                            {pat === 'LINE' ? 'Line' : pat === 'FOUR_CORNERS' ? 'Corners' : 'Full'}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-center justify-between text-xs text-[#FBF9F5]/55">
                  <span>Auto-calling speed: {callIntervalSec}s</span>
                  <span>
                    Host: {players.find((p) => p.isHost)?.name || 'Assigning...'}
                  </span>
                </div>
              )}
            </section>

            {/* Tabbed Panel: 1-75 Master Board | Players (X/200) | Recent Winners */}
            <section className="rounded-3xl bg-[#1C1928] border border-white/[0.08] p-4 sm:p-5">
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#13111C] mb-4">
                <button
                  type="button"
                  onClick={() => setSideTab('board')}
                  className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    sideTab === 'board'
                      ? 'bg-[#242033] text-[#FBF9F5]'
                      : 'text-[#FBF9F5]/60 hover:text-[#FBF9F5]'
                  }`}
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                  <span>1–75 Board</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('players')}
                  className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    sideTab === 'players'
                      ? 'bg-[#242033] text-[#FBF9F5]'
                      : 'text-[#FBF9F5]/60 hover:text-[#FBF9F5]'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span className="tabular-nums">{players.length}/200</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab('winners')}
                  className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    sideTab === 'winners'
                      ? 'bg-[#242033] text-[#FBF9F5]'
                      : 'text-[#FBF9F5]/60 hover:text-[#FBF9F5]'
                  }`}
                >
                  <Trophy className="h-3.5 w-3.5" />
                  <span>Winners</span>
                </button>
              </div>

              {sideTab === 'board' && (
                <div className="overflow-x-auto ahadu-scroll">
                  <div className="min-w-[330px]">
                    <MasterBoard calledSet={calledSet} currentNumber={currentNumber} />
                  </div>
                </div>
              )}

              {sideTab === 'players' && (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="h-4 w-4 text-[#FBF9F5]/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={playerQuery}
                      onChange={(e) => setPlayerQuery(e.target.value)}
                      placeholder="ተጫዋች ፈልግ..."
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#13111C] border border-white/10 text-xs text-[#FBF9F5] placeholder:text-[#FBF9F5]/35 focus:outline-none focus:border-[#F2B705]"
                    />
                  </div>
                  <div className="max-h-[268px] overflow-y-auto ahadu-scroll divide-y divide-white/[0.06]">
                    {filteredPlayers.length === 0 ? (
                      <p className="text-xs text-[#FBF9F5]/45 py-6 text-center">
                        No matching players found.
                      </p>
                    ) : (
                      filteredPlayers.map((p) => (
                        <div
                          key={p.id}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#FBF9F5] truncate">
                              {p.name}
                              {p.id === playerId ? ' (You)' : ''}
                              {p.isHost ? ' · Host' : ''}
                            </p>
                            <p className="text-[11px] text-[#FBF9F5]/50 truncate">
                              {p.username ? `@${p.username} · ` : p.isTelegram ? 'Telegram · ' : ''}
                              {p.markedCount} marked
                              {p.oneAway ? ' · 1 away' : ''}
                            </p>
                          </div>
                          <span className="tabular-nums font-bold text-[#F2B705] shrink-0">
                            {p.wins > 0 ? `${p.wins}W` : ''}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {sideTab === 'winners' && (
                <div className="max-h-[300px] overflow-y-auto ahadu-scroll divide-y divide-white/[0.06]">
                  {winners.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowWinnerModal(true)}
                      className="w-full mb-2 min-h-[42px] px-3 rounded-xl bg-[#F2B705]/15 hover:bg-[#F2B705]/25 text-xs font-bold text-[#F2B705] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Trophy className="h-4 w-4" />
                      የአሸናፊውን ካርድ እይ / Show Winning Card
                    </button>
                  )}
                  {recentWinners.length === 0 ? (
                    <p className="text-xs text-[#FBF9F5]/50 py-8 text-center">
                      በዚህ አዳራሽ ገና አሸናፊ አልተመዘገበም።
                    </p>
                  ) : (
                    recentWinners.map((w, idx) => (
                      <div
                        key={`${w.roundNumber}-${w.wonAt}-${idx}`}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#FBF9F5] truncate">
                            {w.playerName}
                            {w.username ? ` · @${w.username}` : ''}
                          </p>
                          <p className="text-[11px] text-[#FBF9F5]/55">
                            Round {w.roundNumber} · {WIN_PATTERN_LABELS[w.pattern].en}
                          </p>
                        </div>
                        <span className="tabular-nums font-bold text-[#F2B705] shrink-0">
                          {w.totalCalled} calls
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </section>
          </div>

          {/* LEFT-ON-DESKTOP, PRIMARY PLAY AREA: 5x5 American Bingo Card */}
          <div className="lg:order-1 space-y-4">
            {/* Player identity row + Reroll Card button */}
            <div className="flex items-center justify-between gap-3">
              {editingName ? (
                <form onSubmit={handleSaveName} className="flex items-center gap-2 flex-1 min-w-0">
                  <input
                    type="text"
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={28}
                    className="h-10 px-3 rounded-xl bg-[#1C1928] border border-[#F2B705]/60 text-sm font-semibold text-[#FBF9F5] flex-1 min-w-0 focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Save name"
                    className="h-10 w-10 rounded-xl bg-[#F2B705] text-[#16141F] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Check className="h-4 w-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2 min-w-0">
                  <h1 className="text-lg sm:text-xl font-extrabold text-[#FBF9F5] truncate">
                    የእርስዎ ካርድ · {playerName || 'Player'}
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(playerName);
                      setEditingName(true);
                    }}
                    aria-label="Edit player name"
                    className="h-8 w-8 rounded-lg hover:bg-white/10 text-[#FBF9F5]/55 hover:text-[#FBF9F5] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {status === 'LOBBY' && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    sendMessage({ type: 'reroll_card' });
                  }}
                  className="h-10 px-3.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-semibold text-[#FBF9F5] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5 text-[#F2B705]" />
                  <span>ካርድ ቀይር</span>
                </button>
              )}
            </div>

            {/* Tension Banner when 1 number away */}
            {status === 'PLAYING' && cardEval.oneAwayCells.length > 0 && !cardEval.won && (
              <div className="px-4 py-2.5 rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-between gap-2 text-xs sm:text-sm font-bold text-amber-200">
                <span className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#F2B705]" />
                  አንድ ቁጥር ብቻ ቀርቷል! (1 away from Bingo)
                </span>
                <span className="tabular-nums text-[#F2B705]">
                  {cardEval.oneAwayCells.length} line{cardEval.oneAwayCells.length > 1 ? 's' : ''}
                </span>
              </div>
            )}

            {/* 5x5 American Bingo Card */}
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
              <div className="aspect-square w-full rounded-2xl bg-[#1C1928] border border-white/10 flex items-center justify-center text-sm text-[#FBF9F5]/60">
                {wsConnected ? 'Preparing your 5×5 Bingo card...' : 'Connecting to Ahadu Bingo room...'}
              </div>
            )}

            {/* Primary Action: Claim BINGO! */}
            <button
              type="button"
              disabled={status !== 'PLAYING' && status !== 'PAUSED'}
              onClick={() => {
                unlockAudio();
                sendMessage({ type: 'claim_bingo' });
              }}
              className={`w-full min-h-[54px] rounded-2xl font-black text-lg tracking-wide flex items-center justify-center gap-2.5 transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                cardEval.won
                  ? 'bg-[#F2B705] hover:bg-[#FFD03B] text-[#16141F] shadow-xl shadow-[#F2B705]/30'
                  : 'bg-[#242033] hover:bg-[#2F2A42] text-[#FBF9F5] border border-white/15'
              }`}
            >
              <Trophy className="h-5 w-5" />
              <span>{cardEval.won ? 'ቢንጎ! (CLAIM BINGO!)' : 'ቢንጎ! / BINGO'}</span>
            </button>

            <p className="text-center text-xs text-[#FBF9F5]/50">
              {autoMark
                ? 'ራስ-ሰር ምልክት በርቷል — የተጠሩ ቁጥሮች በራሳቸው ምልክት ይደረጋሉ።'
                : 'የተጠሩ ቁጥሮችን በካርድዎ ላይ በመንካት ምልክት ያድርጉ።'}
            </p>
          </div>
        </div>
      </main>

      {/* Modals */}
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

      <TelegramConnectModal
        isOpen={showTelegramModal}
        roomId={roomId}
        telegramCtx={telegramCtx}
        onClose={() => setShowTelegramModal(false)}
      />

      <LobbyRoomsModal
        isOpen={showRoomsModal}
        currentRoomId={roomId}
        onSelectRoom={handleSelectRoom}
        onClose={() => setShowRoomsModal(false)}
      />
    </div>
  );
}
