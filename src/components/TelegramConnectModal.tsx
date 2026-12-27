import { useEffect, useState } from 'react';
import { Copy, Check, Send, X, ExternalLink } from 'lucide-react';
import { shareViaTelegram, type TelegramContextInfo } from '../lib/telegram';

interface TelegramConnectModalProps {
  isOpen: boolean;
  roomId: string;
  telegramCtx: TelegramContextInfo;
  onClose: () => void;
}

export function TelegramConnectModal({
  isOpen,
  roomId,
  telegramCtx,
  onClose,
}: TelegramConnectModalProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [botUsername, setBotUsername] = useState('');
  const [verificationEnabled, setVerificationEnabled] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/telegram/config')
      .then((r) => r.json())
      .then((data: { botUsername?: string; verificationEnabled?: boolean }) => {
        setBotUsername(data.botUsername || '');
        setVerificationEnabled(Boolean(data.verificationEnabled));
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const directRoomUrl = `${currentOrigin}?room=${encodeURIComponent(roomId)}`;
  const tgDeepLink = botUsername
    ? `https://t.me/${botUsername}?startapp=${encodeURIComponent(roomId)}`
    : '';

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API fallback ignored silently
    }
  };

  const handleShare = () => {
    const shareTarget = tgDeepLink || directRoomUrl;
    const ok = shareViaTelegram(
      shareTarget,
      `አሃዱ ቢንጎ (AHADU BINGO) — Room ${roomId} ላይ ይቀላቀሉ! እስከ 200 ተጫዋቾች በአንድ ጊዜ።`
    );
    if (!ok) {
      copyText(shareTarget, 'share');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tg-modal-title"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#10472E] border border-white/15 shadow-2xl p-5 sm:p-6 max-h-[88vh] overflow-y-auto ahadu-scroll">
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-4 sm:hidden" />

        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 id="tg-modal-title" className="text-xl font-bold text-[#FBF9F5]">
              Telegram Mini App ግንኙነት
            </h2>
            <p className="text-xs text-[#FBF9F5]/65 mt-1">
              {telegramCtx.isTelegram
                ? `Connected inside Telegram (${telegramCtx.platform})${
                    telegramCtx.user?.username ? ` · @${telegramCtx.user.username}` : ''
                  }`
                : 'Ready to launch inside Telegram or share room invites'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Telegram dialog"
            className="h-11 w-11 rounded-xl bg-white/5 hover:bg-white/10 text-[#FBF9F5]/80 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5">
          {/* Room Invite URL */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[#FBF9F5]/80 block">
              የአዳራሽ መጋበዣ ሊንክ (Room {roomId})
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={directRoomUrl}
                className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#0B3D26] border border-white/15 text-xs text-[#FBF9F5]/90 font-mono truncate focus:outline-none"
              />
              <button
                type="button"
                onClick={() => copyText(directRoomUrl, 'url')}
                className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-[#FBF9F5] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === 'url' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                {copiedKey === 'url' ? 'ተቀድቷል' : 'Copy'}
              </button>
            </div>
          </div>

          {/* Telegram Share CTA */}
          <button
            type="button"
            onClick={handleShare}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-sm font-bold text-white flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Send className="h-4 w-4" />
            {copiedKey === 'share' ? 'ሊንኩ ተቀድቷል — Telegram ላይ ይለጥፉ' : 'በ Telegram አጋራ / Share Room'}
          </button>

          {tgDeepLink && (
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#FBF9F5]/80 block">
                Telegram Deep Link
              </label>
              <div className="flex items-center gap-2">
                <a
                  href={tgDeepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#0B3D26] border border-white/15 text-xs text-[#93C5FD] font-mono flex items-center gap-2 truncate hover:border-[#93C5FD]/40"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tgDeepLink}</span>
                </a>
                <button
                  type="button"
                  onClick={() => copyText(tgDeepLink, 'deep')}
                  className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-[#FBF9F5] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'deep' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          {/* Setup Guide */}
          <div className="pt-4 border-t border-white/10 space-y-2.5 text-xs text-[#FBF9F5]/75 leading-relaxed">
            <p className="font-semibold text-[#FBF9F5]">
              BotFather ላይ ለማገናኘት (3 ቀላል እርምጃዎች)
            </p>
            <ol className="space-y-1.5 list-decimal list-inside">
              <li>
                Telegram ላይ <span className="text-[#FBF9F5] font-semibold">@BotFather</span> ይክፈቱና{' '}
                <span className="font-mono text-[#F2B705]">/newapp</span> ይላኩ።
              </li>
              <li>
                የ Mini App Web URL ላይ <span className="font-mono text-[#FBF9F5] break-all">{currentOrigin}</span> ያስገቡ።
              </li>
              <li>
                በተጨማሪም ለአስተማማኝ ማረጋገጫ{' '}
                <span className="font-mono text-[#FBF9F5]">TELEGRAM_BOT_TOKEN</span> እና{' '}
                <span className="font-mono text-[#FBF9F5]">TELEGRAM_BOT_USERNAME</span> በ Environment ያስቀምጡ
                {verificationEnabled ? ' (Signature verification active)' : ''}።
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
