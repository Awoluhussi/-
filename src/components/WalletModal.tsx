import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  Check,
  Copy,
  CheckCircle2,
  AlertCircle,
  Trophy,
  Ticket,
  ChevronDown,
  ChevronUp,
  Gift,
  Users,
  ExternalLink,
} from 'lucide-react';
import {
  PAYMENT_METHODS,
  WALLET_LIMITS,
  formatEtb,
  getPaymentMethodInfo,
  maskAccount,
  validateAccountForMethod,
  type PaymentMethodId,
  type TransactionType,
  type WalletSummary,
  type WalletTransaction,
} from '../shared/wallet';
import { triggerHaptic } from '../lib/telegram';

type WalletTab = 'deposit' | 'withdraw' | 'history';
type HistoryFilter = 'ALL' | 'DEPOSIT' | 'WITHDRAWAL';

interface WalletModalProps {
  isOpen: boolean;
  playerId: string;
  playerName: string;
  initData?: string;
  wallet: WalletSummary | null;
  onWalletUpdate: (next: WalletSummary) => void;
  onClose: () => void;
  embedded?: boolean;
}

function formatDateTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function WalletModal({
  isOpen,
  playerId,
  playerName,
  initData,
  wallet,
  onWalletUpdate,
  onClose,
  embedded = false,
}: WalletModalProps) {
  const [tab, setTab] = useState<WalletTab>('deposit');
  const [method, setMethod] = useState<PaymentMethodId>('telebirr');
  const [amountInput, setAmountInput] = useState('');
  const [accountInput, setAccountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<WalletTransaction | null>(null);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('ALL');
  const [expandedTxId, setExpandedTxId] = useState<string | null>(null);
  const [groupLink, setGroupLink] = useState<string | null>(null);
  const [groupConfigured, setGroupConfigured] = useState(false);
  const [claimingGroup, setClaimingGroup] = useState(false);
  const [bonusFeedback, setBonusFeedback] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setReceipt(null);
    setBonusFeedback(null);
    fetch(`/api/wallet/${encodeURIComponent(playerId)}`)
      .then((r) => r.json())
      .then((data: { wallet?: WalletSummary }) => {
        if (data.wallet) onWalletUpdate(data.wallet);
      })
      .catch(() => {});
    fetch('/api/telegram/bot-status')
      .then((r) => r.json())
      .then((data: { groupConfigured?: boolean; groupLink?: string | null }) => {
        setGroupConfigured(Boolean(data.groupConfigured));
        setGroupLink(data.groupLink || null);
      })
      .catch(() => {});
  }, [isOpen, playerId, onWalletUpdate]);

  const methodInfo = useMemo(() => getPaymentMethodInfo(method), [method]);
  const balance = wallet?.balance ?? 0;
  const welcomeGranted = Boolean(
    wallet?.welcomeBonusGranted || wallet?.transactions.some((tx) => tx.reference.startsWith('AH-BNS-'))
  );
  const groupGranted = Boolean(
    wallet?.groupBonusGranted || wallet?.transactions.some((tx) => tx.reference.startsWith('AH-GRP-'))
  );

  const filteredTransactions = useMemo(() => {
    const txs = wallet?.transactions ?? [];
    if (historyFilter === 'ALL') return txs;
    return txs.filter((tx) => tx.type === historyFilter);
  }, [wallet?.transactions, historyFilter]);

  if (!isOpen) return null;

  const handleTabSwitch = (next: WalletTab) => {
    triggerHaptic('tap');
    setTab(next);
    setErrorMsg(null);
    setReceipt(null);
  };

  const handleCopyRef = async (ref: string) => {
    try {
      await navigator.clipboard.writeText(ref);
      setCopiedRef(ref);
      triggerHaptic('tap');
      setTimeout(() => setCopiedRef(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleClaimGroupBonus = async () => {
    setBonusFeedback(null);
    setClaimingGroup(true);
    try {
      const resp = await fetch('/api/wallet/claim-group-bonus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, initData }),
      });
      const data = (await resp.json()) as {
        granted?: boolean;
        wallet?: WalletSummary;
        error?: string;
        errorAm?: string;
        groupLink?: string | null;
      };
      if (data.groupLink) setGroupLink(data.groupLink);
      if (data.wallet) onWalletUpdate(data.wallet);
      if (!resp.ok || !data.granted) {
        triggerHaptic('error');
        setBonusFeedback({
          text: data.errorAm || data.error || 'የግሩፕ ቦነስ ማረጋገጥ አልተቻለም።',
          tone: 'err',
        });
        return;
      }
      triggerHaptic('win');
      setBonusFeedback({
        text: `🎉 +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር የግሩፕ ቦነስ ተጨምሯል!`,
        tone: 'ok',
      });
    } catch {
      triggerHaptic('error');
      setBonusFeedback({
        text: 'ከሰርቨሩ ጋር መገናኘት አልተቻለም። እንደገና ይሞክሩ።',
        tone: 'err',
      });
    } finally {
      setClaimingGroup(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const parsedAmount = Number(amountInput.replace(/,/g, '').trim());
    const min = tab === 'deposit' ? WALLET_LIMITS.MIN_DEPOSIT : WALLET_LIMITS.MIN_WITHDRAW;
    const max = tab === 'deposit' ? WALLET_LIMITS.MAX_DEPOSIT : WALLET_LIMITS.MAX_WITHDRAW;

    if (!Number.isFinite(parsedAmount) || parsedAmount < min || parsedAmount > max) {
      setErrorMsg(`እባክዎ ከ ${min} እስከ ${max.toLocaleString()} ብር ያስገቡ።`);
      triggerHaptic('error');
      return;
    }

    if (tab === 'withdraw' && parsedAmount > balance) {
      setErrorMsg('በዋሌትዎ ውስጥ በቂ ቀሪ ሂሳብ የለም።');
      triggerHaptic('error');
      return;
    }

    if (!validateAccountForMethod(method, accountInput)) {
      setErrorMsg(
        methodInfo.kind === 'phone'
          ? 'ትክክለኛ ስልክ ቁጥር ያስገቡ (ምሳሌ: 0911223344)።'
          : 'ትክክለኛ የባንክ አካውንት ቁጥር ያስገቡ (6–18 ቁጥሮች)።'
      );
      triggerHaptic('error');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = tab === 'deposit' ? '/api/wallet/deposit' : '/api/wallet/withdraw';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId,
          amount: parsedAmount,
          method,
          account: accountInput.trim(),
          note: noteInput.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        wallet?: WalletSummary;
        transaction?: WalletTransaction;
        error?: string;
        errorAm?: string;
      };

      if (!resp.ok || !data.wallet || !data.transaction) {
        setErrorMsg(data.errorAm || data.error || 'ትዕዛዙን ማጠናቀቅ አልተቻለም።');
        triggerHaptic('error');
        return;
      }

      onWalletUpdate(data.wallet);
      setReceipt(data.transaction);
      setAmountInput('');
      setNoteInput('');
      triggerHaptic('win');
    } catch {
      setErrorMsg('ከሰርቨሩ ጋር መገናኘት አልተቻለም። እንደገና ይሞክሩ።');
      triggerHaptic('error');
    } finally {
      setSubmitting(false);
    }
  };

  const renderTxIcon = (type: TransactionType) => {
    if (type === 'DEPOSIT') {
      return (
        <div className="h-9 w-9 rounded-xl bg-emerald-400/18 text-emerald-300 flex items-center justify-center shrink-0">
          <ArrowDownLeft className="h-4 w-4" />
        </div>
      );
    }
    if (type === 'WITHDRAWAL') {
      return (
        <div className="h-9 w-9 rounded-xl bg-rose-400/18 text-rose-300 flex items-center justify-center shrink-0">
          <ArrowUpRight className="h-4 w-4" />
        </div>
      );
    }
    if (type === 'PRIZE') {
      return (
        <div className="h-9 w-9 rounded-xl bg-[#F2B705]/20 text-[#F2B705] flex items-center justify-center shrink-0">
          <Trophy className="h-4 w-4" />
        </div>
      );
    }
    return (
      <div className="h-9 w-9 rounded-xl bg-white/10 text-[#FBF9F5]/75 flex items-center justify-center shrink-0">
        <Ticket className="h-4 w-4" />
      </div>
    );
  };

  const txTypeLabel = (type: TransactionType): string => {
    if (type === 'DEPOSIT') return 'ገቢ / Deposit';
    if (type === 'WITHDRAWAL') return 'ወጪ / Withdraw';
    if (type === 'PRIZE') return 'ሽልማት / Prize';
    return 'ካርቴላ / Entry';
  };

  const statusText = (status: WalletTransaction['status']): { label: string; color: string } => {
    if (status === 'COMPLETED') return { label: 'ተጠናቋል', color: 'text-emerald-300' };
    if (status === 'PENDING') return { label: 'በሂደት ላይ', color: 'text-[#F2B705]' };
    return { label: 'አልተሳካም', color: 'text-rose-300' };
  };

  const cardBody = (
    <div
      className={
        embedded
          ? 'w-full max-w-lg mx-auto rounded-2xl bg-[#0A361E]/95 border border-emerald-400/20 flex flex-col overflow-hidden'
          : 'w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#0A361E] border border-white/15 shadow-2xl shadow-black/60 max-h-[92vh] flex flex-col overflow-hidden'
      }
    >
      {/* Top handle on mobile modal */}
      {!embedded && <div className="w-10 h-1 rounded-full bg-white/25 mx-auto mt-3 sm:hidden shrink-0" />}

      {/* Header */}
      <div className="px-4 sm:px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-[#FACC15] text-[#062615] flex items-center justify-center shrink-0">
            <Wallet className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <h2 id="wallet-modal-title" className="text-base sm:text-lg font-extrabold text-[#FBF9F5] truncate">
              ዋሌት / Wallet
            </h2>
            <p className="text-[11px] text-[#FBF9F5]/60 truncate">{playerName}</p>
          </div>
        </div>
        {!embedded && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wallet"
            className="h-10 w-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-[#FBF9F5]/85 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Scrollable Content */}
      <div className="px-4 sm:px-5 pb-6 overflow-y-auto ahadu-scroll space-y-4">
        {/* Balance Summary Surface */}
        <div className="rounded-2xl bg-[#062615] border border-emerald-400/20 p-4">
            <p className="text-xs font-medium text-[#FBF9F5]/60">ያለዎት ቀሪ ሂሳብ / Available Balance</p>
            <p className="text-3xl sm:text-4xl font-black text-[#FBF9F5] tabular-nums tracking-tight mt-1">
              {formatEtb(balance)}{' '}
              <span className="text-base font-bold text-[#F2B705]">{WALLET_LIMITS.CURRENCY}</span>
            </p>

            <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-white/[0.08] text-xs">
              <div>
                <p className="text-[#FBF9F5]/55">ገቢ / In</p>
                <p className="font-bold text-emerald-300 tabular-nums mt-0.5 truncate">
                  {formatEtb(wallet?.totalDeposited ?? 0)}
                </p>
              </div>
              <div>
                <p className="text-[#FBF9F5]/55">ወጪ / Out</p>
                <p className="font-bold text-rose-300 tabular-nums mt-0.5 truncate">
                  {formatEtb(wallet?.totalWithdrawn ?? 0)}
                </p>
              </div>
              <div>
                <p className="text-[#FBF9F5]/55">ሽልማት / Won</p>
                <p className="font-bold text-[#F2B705] tabular-nums mt-0.5 truncate">
                  {formatEtb(wallet?.totalWon ?? 0)}
                </p>
              </div>
            </div>
          </div>

          {/* 20 + 20 ETB Bonus Cards (Sign-Up & Telegram Group Join) */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#0B3D26] border border-emerald-400/25 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold text-[#FBF9F5]/80 flex items-center gap-1 truncate">
                  <Gift className="h-3.5 w-3.5 text-[#FACC15] shrink-0" />
                  <span>ምዝገባ</span>
                </span>
                <span className="text-[11px] font-black text-[#FACC15] tabular-nums shrink-0">
                  +{WALLET_LIMITS.WELCOME_BONUS_ETB}
                </span>
              </div>
              <p className="text-[10.5px] font-bold text-emerald-300 flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span>{welcomeGranted ? 'ተሰጥቷል ✓' : 'በምዝገባ ጊዜ'}</span>
              </p>
            </div>

            <div className="rounded-xl bg-[#0B3D26] border border-[#FACC15]/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold text-[#FBF9F5]/80 flex items-center gap-1 truncate">
                  <Users className="h-3.5 w-3.5 text-[#4ADE80] shrink-0" />
                  <span>ግሩፕ</span>
                </span>
                <span className="text-[11px] font-black text-[#FACC15] tabular-nums shrink-0">
                  +{WALLET_LIMITS.GROUP_JOIN_BONUS_ETB}
                </span>
              </div>

              {groupGranted ? (
                <p className="text-[10.5px] font-bold text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  <span>ተሰጥቷል ✓</span>
                </p>
              ) : (
                <div className="flex items-center gap-1">
                  {groupLink && (
                    <a
                      href={groupLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-6 px-2 rounded-md bg-white/10 hover:bg-white/15 text-[10px] font-bold text-[#FBF9F5] flex items-center gap-0.5 shrink-0"
                    >
                      <span>Join</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleClaimGroupBonus()}
                    disabled={claimingGroup}
                    className="flex-1 h-6 px-2 rounded-md bg-[#FACC15] hover:bg-[#FDE047] disabled:opacity-50 text-[10px] font-black text-[#062615] cursor-pointer truncate"
                  >
                    {claimingGroup ? '...' : groupConfigured ? 'ውሰድ' : '20 ብር'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {bonusFeedback && (
            <div
              role="status"
              className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
                bonusFeedback.tone === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
              }`}
            >
              {bonusFeedback.text}
            </div>
          )}

          {/* 3-Tab Segmented Switch */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0B3D26]">
            <button
              type="button"
              onClick={() => handleTabSwitch('deposit')}
              className={`min-h-[42px] px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'deposit'
                  ? 'bg-[#F2B705] text-[#16141F]'
                  : 'text-[#FBF9F5]/70 hover:text-[#FBF9F5]'
              }`}
            >
              <ArrowDownLeft className="h-3.5 w-3.5" />
              <span>ገቢ / Deposit</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('withdraw')}
              className={`min-h-[42px] px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'withdraw'
                  ? 'bg-[#F2B705] text-[#16141F]'
                  : 'text-[#FBF9F5]/70 hover:text-[#FBF9F5]'
              }`}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              <span>ወጪ / Withdraw</span>
            </button>
            <button
              type="button"
              onClick={() => handleTabSwitch('history')}
              className={`min-h-[42px] px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'history'
                  ? 'bg-[#F2B705] text-[#16141F]'
                  : 'text-[#FBF9F5]/70 hover:text-[#FBF9F5]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>ታሪክ</span>
            </button>
          </div>

          {/* Receipt Confirmation State */}
          {receipt && (tab === 'deposit' || tab === 'withdraw') ? (
            <div className="rounded-2xl bg-[#0B3D26] border border-[#F2B705]/40 p-5 text-center space-y-3">
              <div className="h-12 w-12 rounded-2xl bg-[#F2B705]/20 text-[#F2B705] flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-[#FBF9F5]">
                  {receipt.type === 'DEPOSIT' ? 'ገቢ በተሳካ ሁኔታ ተጨምሯል' : 'የወጪ ጥያቄ ተመዝግቧል'}
                </h3>
                <p className="text-2xl font-black text-[#F2B705] tabular-nums mt-1">
                  {receipt.type === 'DEPOSIT' ? '+' : '-'}{formatEtb(receipt.amount)} ETB
                </p>
              </div>
              <div className="text-xs text-[#FBF9F5]/75 space-y-1.5 pt-2 border-t border-white/10 text-left">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#FBF9F5]/55">ዘዴ / Method</span>
                  <span className="font-semibold text-[#FBF9F5]">
                    {getPaymentMethodInfo(receipt.method).labelAm} · {getPaymentMethodInfo(receipt.method).label}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#FBF9F5]/55">አካውንት / Account</span>
                  <span className="font-mono text-[#FBF9F5]">{maskAccount(receipt.account)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#FBF9F5]/55">ማጣቀሻ / Ref</span>
                  <button
                    type="button"
                    onClick={() => handleCopyRef(receipt.reference)}
                    className="font-mono font-bold text-[#F2B705] flex items-center gap-1 cursor-pointer"
                  >
                    <span>{receipt.reference}</span>
                    {copiedRef === receipt.reference ? (
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#FBF9F5]/55">አዲስ ቀሪ ሂሳብ</span>
                  <span className="font-bold text-[#FBF9F5] tabular-nums">
                    {formatEtb(receipt.balanceAfter)} ETB
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReceipt(null)}
                  className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#FBF9F5] cursor-pointer"
                >
                  ተመለስ / Done
                </button>
                <button
                  type="button"
                  onClick={() => handleTabSwitch('history')}
                  className="min-h-[44px] rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] text-xs font-extrabold text-[#16141F] cursor-pointer"
                >
                  ታሪክ እይ / History
                </button>
              </div>
            </div>
          ) : tab === 'deposit' || tab === 'withdraw' ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Payment Method Grid */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#FBF9F5]/80 block">
                  የክፍያ ዘዴ ይምረጡ / Payment Method
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENT_METHODS.map((pm) => {
                    const active = method === pm.id;
                    return (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => {
                          setMethod(pm.id);
                          setErrorMsg(null);
                          triggerHaptic('tap');
                        }}
                        className={`min-h-[52px] px-3 py-2 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer border ${
                          active
                            ? 'bg-[#165739] border-[#F2B705] text-[#FBF9F5]'
                            : 'bg-[#0B3D26] border-white/10 text-[#FBF9F5]/75 hover:border-white/25'
                        }`}
                      >
                        <span
                          className="h-8 w-8 rounded-lg text-[10px] font-black text-white flex items-center justify-center shrink-0"
                          style={{ backgroundColor: pm.accent }}
                        >
                          {pm.shortCode}
                        </span>
                        <span className="min-w-0 leading-tight">
                          <span className="block text-xs font-bold truncate">{pm.labelAm}</span>
                          <span className="block text-[10px] text-[#FBF9F5]/55 truncate">{pm.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Official Receiving Deposit Account Card */}
              {tab === 'deposit' && methodInfo.depositAccount && (
                <div className="rounded-xl bg-[#062615] border border-[#FACC15]/40 p-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-[#FBF9F5]/65">
                      ገንዘብ የሚላክበት ({methodInfo.labelAm})
                    </p>
                    <p className="text-base sm:text-lg font-black text-[#FACC15] font-mono tracking-wide tabular-nums mt-0.5 truncate">
                      {methodInfo.depositAccount}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyRef(methodInfo.depositAccount!)}
                    className="h-9 px-3 rounded-lg bg-[#FACC15] hover:bg-[#FDE047] text-[#062615] text-xs font-black flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-transform"
                  >
                    {copiedRef === methodInfo.depositAccount ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>ተቀድቷል</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>ኮፒ</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Amount Input + Quick Preset Buttons */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="wallet-amount-input" className="text-xs font-semibold text-[#FBF9F5]/80">
                    መጠን (ETB) / Amount
                  </label>
                  {tab === 'withdraw' && balance > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAmountInput(String(balance));
                        setErrorMsg(null);
                      }}
                      className="text-xs font-bold text-[#F2B705] hover:text-[#FFD03B] cursor-pointer"
                    >
                      ሁሉንም / Max ({formatEtb(balance)})
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#FBF9F5]/50 tabular-nums">
                      Min {tab === 'deposit' ? WALLET_LIMITS.MIN_DEPOSIT : WALLET_LIMITS.MIN_WITHDRAW} ETB
                    </span>
                  )}
                </div>
                <input
                  id="wallet-amount-input"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={tab === 'deposit' ? WALLET_LIMITS.MIN_DEPOSIT : WALLET_LIMITS.MIN_WITHDRAW}
                  max={tab === 'deposit' ? WALLET_LIMITS.MAX_DEPOSIT : WALLET_LIMITS.MAX_WITHDRAW}
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder={tab === 'deposit' ? '100' : '50'}
                  className="w-full h-12 px-4 rounded-xl bg-[#0B3D26] border border-white/15 text-base font-bold text-[#FBF9F5] tabular-nums placeholder:text-[#FBF9F5]/30 focus:outline-none focus:border-[#F2B705]"
                />
                <div className="grid grid-cols-5 gap-1.5">
                  {WALLET_LIMITS.QUICK_AMOUNTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setAmountInput(String(preset));
                        setErrorMsg(null);
                        triggerHaptic('tap');
                      }}
                      className="min-h-[38px] rounded-lg bg-[#0B3D26] hover:bg-[#165739] border border-white/10 text-xs font-bold text-[#FBF9F5] tabular-nums transition-colors cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Account / Phone Input */}
              <div className="space-y-1.5">
                <label htmlFor="wallet-account-input" className="text-xs font-semibold text-[#FBF9F5]/80 block">
                  {methodInfo.accountLabel}
                </label>
                <input
                  id="wallet-account-input"
                  type={methodInfo.kind === 'phone' ? 'tel' : 'text'}
                  inputMode={methodInfo.kind === 'phone' ? 'tel' : 'numeric'}
                  value={accountInput}
                  onChange={(e) => {
                    setAccountInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder={methodInfo.accountPlaceholder}
                  className="w-full h-12 px-4 rounded-xl bg-[#0B3D26] border border-white/15 text-sm font-semibold text-[#FBF9F5] font-mono placeholder:text-[#FBF9F5]/30 focus:outline-none focus:border-[#F2B705]"
                />
              </div>

              {/* Optional Reference / Note */}
              <div className="space-y-1.5">
                <label htmlFor="wallet-note-input" className="text-xs font-semibold text-[#FBF9F5]/75 block">
                  {tab === 'deposit' ? 'ማጣቀሻ ኮድ / Receipt Ref (አማራጭ)' : 'ማስታወሻ / Note (አማራጭ)'}
                </label>
                <input
                  id="wallet-note-input"
                  type="text"
                  maxLength={60}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder={tab === 'deposit' ? 'ምሳሌ: FT261227...' : 'ለምሳሌ: Fast payout'}
                  className="w-full h-11 px-4 rounded-xl bg-[#0B3D26] border border-white/12 text-xs text-[#FBF9F5] placeholder:text-[#FBF9F5]/30 focus:outline-none focus:border-[#F2B705]"
                />
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs font-semibold text-rose-200 flex items-center gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[50px] rounded-xl bg-[#F2B705] hover:bg-[#FFD03B] disabled:opacity-50 text-sm font-black text-[#16141F] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {tab === 'deposit' ? (
                  <>
                    <ArrowDownLeft className="h-4 w-4" />
                    <span>{submitting ? 'በመፈጸም ላይ...' : 'ገቢ አረጋግጥ / Confirm Deposit'}</span>
                  </>
                ) : (
                  <>
                    <ArrowUpRight className="h-4 w-4" />
                    <span>{submitting ? 'በመላክ ላይ...' : 'ወጪ ጠይቅ / Request Withdraw'}</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-[#FBF9F5]/50 leading-relaxed text-center">
                {tab === 'deposit'
                  ? 'ሁሉም ግብይቶች በሰርቨር ተመዝግበው በታሪክ ውስጥ ይቀመጣሉ።'
                  : 'የወጪ ጥያቄዎች ወዲያውኑ ከቀሪ ሂሳብ ተቀንሰው በሂደት ላይ (Pending) ይመዘገባሉ።'}
              </p>
            </form>
          ) : (
            /* History Tab */
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: 'ሁሉም' },
                    { id: 'DEPOSIT', label: 'ገቢ' },
                    { id: 'WITHDRAWAL', label: 'ወጪ' },
                  ] as Array<{ id: HistoryFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setHistoryFilter(f.id)}
                    className={`h-9 px-3.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      historyFilter === f.id
                        ? 'bg-[#165739] text-[#F2B705] border border-[#F2B705]/40'
                        : 'bg-[#0B3D26] text-[#FBF9F5]/65 border border-white/10 hover:text-[#FBF9F5]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredTransactions.length === 0 ? (
                <div className="py-10 text-center space-y-2 rounded-2xl bg-[#0B3D26] border border-white/[0.06]">
                  <Clock className="h-7 w-7 text-[#FBF9F5]/30 mx-auto" />
                  <p className="text-sm font-semibold text-[#FBF9F5]/75">
                    እስካሁን ምንም ግብይት የለም
                  </p>
                  <p className="text-xs text-[#FBF9F5]/50">
                    የመጀመሪያ ገቢዎን ወይም ወጪዎን እዚህ ያገኛሉ።
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl bg-[#0B3D26] border border-white/[0.08] divide-y divide-white/[0.07]">
                  {filteredTransactions.map((tx) => {
                    const isPositive = tx.type === 'DEPOSIT' || tx.type === 'PRIZE';
                    const pm = getPaymentMethodInfo(tx.method);
                    const st = statusText(tx.status);
                    const expanded = expandedTxId === tx.id;

                    return (
                      <div key={tx.id} className="px-3.5 py-3">
                        <button
                          type="button"
                          onClick={() => setExpandedTxId(expanded ? null : tx.id)}
                          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {renderTxIcon(tx.type)}
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#FBF9F5] truncate">
                                {tx.reference.startsWith('AH-BNS-')
                                  ? 'የምዝገባ ቦነስ / Welcome Bonus'
                                  : tx.reference.startsWith('AH-GRP-')
                                    ? 'የግሩፕ ቦነስ / Group Bonus'
                                    : `${txTypeLabel(tx.type)} · ${pm.labelAm}`}
                              </p>
                              <p className="text-[11px] text-[#FBF9F5]/55 truncate">
                                {formatDateTime(tx.createdAt)} ·{' '}
                                <span className={st.color}>{st.label}</span>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right">
                              <p
                                className={`text-xs font-black tabular-nums ${
                                  isPositive ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {isPositive ? '+' : '-'}{formatEtb(tx.amount)}
                              </p>
                              <p className="text-[10px] text-[#FBF9F5]/45 tabular-nums">
                                ቀሪ {formatEtb(tx.balanceAfter)}
                              </p>
                            </div>
                            {expanded ? (
                              <ChevronUp className="h-4 w-4 text-[#FBF9F5]/40" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-[#FBF9F5]/40" />
                            )}
                          </div>
                        </button>

                        {expanded && (
                          <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] text-[11px] text-[#FBF9F5]/75 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#FBF9F5]/50">ማጣቀሻ / Reference</span>
                              <button
                                type="button"
                                onClick={() => handleCopyRef(tx.reference)}
                                className="font-mono font-bold text-[#F2B705] flex items-center gap-1 cursor-pointer"
                              >
                                <span>{tx.reference}</span>
                                {copiedRef === tx.reference ? (
                                  <Check className="h-3 w-3 text-emerald-300" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#FBF9F5]/50">አካውንት / Account</span>
                              <span className="font-mono">{maskAccount(tx.account)}</span>
                            </div>
                            {tx.note && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#FBF9F5]/50">ማስታወሻ / Note</span>
                                <span className="truncate max-w-[60%] text-right">{tx.note}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
  );

  if (embedded) return cardBody;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
    >
      {cardBody}
    </div>
  );
}
