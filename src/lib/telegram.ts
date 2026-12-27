// Client-side Telegram Mini App WebApp SDK helper with graceful browser fallback.

interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

interface TelegramHapticFeedback {
  impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
  notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
  selectionChanged: () => void;
}

interface TelegramWebAppInstance {
  initData: string;
  initDataUnsafe?: {
    user?: TelegramWebAppUser;
    start_param?: string;
  };
  platform?: string;
  version?: string;
  colorScheme?: 'light' | 'dark';
  HapticFeedback?: TelegramHapticFeedback;
  ready: () => void;
  expand: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  openTelegramLink?: (url: string) => void;
  switchInlineQuery?: (query: string, chooseChatTypes?: string[]) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppInstance;
    };
  }
}

export interface TelegramContextInfo {
  isTelegram: boolean;
  platform: string;
  initData: string;
  startParam?: string;
  user?: {
    id: string;
    name: string;
    username?: string;
    photoUrl?: string;
  };
}

export function initTelegramMiniApp(): TelegramContextInfo {
  const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  if (!tg || (!tg.initData && !tg.initDataUnsafe?.user)) {
    return {
      isTelegram: false,
      platform: 'web',
      initData: '',
    };
  }

  try {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.('#13111C');
    tg.setBackgroundColor?.('#13111C');
  } catch {
    // Ignore older Telegram client method errors
  }

  const u = tg.initDataUnsafe?.user;
  return {
    isTelegram: true,
    platform: tg.platform || 'telegram',
    initData: tg.initData || '',
    startParam: tg.initDataUnsafe?.start_param,
    user: u
      ? {
          id: `tg_${u.id}`,
          name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || 'Telegram Player',
          username: u.username,
          photoUrl: u.photo_url,
        }
      : undefined,
  };
}

export function triggerHaptic(kind: 'tap' | 'ball' | 'win' | 'error'): void {
  const h = typeof window !== 'undefined' ? window.Telegram?.WebApp?.HapticFeedback : undefined;
  if (!h) return;
  try {
    if (kind === 'tap') h.impactOccurred('light');
    else if (kind === 'ball') h.impactOccurred('medium');
    else if (kind === 'win') h.notificationOccurred('success');
    else if (kind === 'error') h.notificationOccurred('error');
  } catch {
    // Ignore unsupported platforms
  }
}

export function shareViaTelegram(shareUrl: string, text: string): boolean {
  const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  const telegramShareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`;
  if (tg?.openTelegramLink) {
    tg.openTelegramLink(telegramShareUrl);
    return true;
  }
  return false;
}
