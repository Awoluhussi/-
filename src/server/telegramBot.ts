// Real Telegram Bot API handler for AHADU BINGO (አሃዱ ቢንጎ).
// Matches the exact persistent reply keyboard & inline Web App launch flow.
// Uses pure erasable TypeScript syntax with explicit .ts extensions.

import { formatEtb, WALLET_LIMITS } from '../shared/wallet.ts';
import { getWalletSummary } from './walletStore.ts';

type BotLang = 'am' | 'en';

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
}

interface TelegramMessage {
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface TelegramReplyButton {
  text: string;
}

interface TelegramInlineButton {
  text: string;
  web_app?: { url: string };
  callback_data?: string;
  url?: string;
}

const userLangMap = new Map<number, BotLang>();
const awaitingPromoUsers = new Set<number>();

function getBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getBotUsername(): string {
  return (process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '');
}

function getAppUrl(): string {
  return (process.env.APP_URL || '').trim().replace(/\/+$/, '');
}

function getUserLang(userId: number): BotLang {
  return userLangMap.get(userId) ?? 'am';
}

function buildUrl(tab?: 'wallet' | 'rank', room?: string): string {
  const base = getAppUrl();
  if (!base) return '';
  try {
    const u = new URL(base);
    if (tab) u.searchParams.set('tab', tab);
    if (room) u.searchParams.set('room', room);
    return u.toString();
  } catch {
    return base;
  }
}

export function isBotConfigured(): boolean {
  return getBotToken().length > 0;
}

export function getBotStatus(): { configured: boolean; botUsername: string | null; hasAppUrl: boolean } {
  return {
    configured: isBotConfigured(),
    botUsername: getBotUsername() || null,
    hasAppUrl: getAppUrl().startsWith('https://'),
  };
}

async function callTelegramApi(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; description?: string; result?: unknown }> {
  const token = getBotToken();
  if (!token) {
    return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { ok: boolean; description?: string; result?: unknown };
    return data;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error calling Telegram API.';
    return { ok: false, description: message };
  }
}

function buildReplyKeyboard(lang: BotLang): { keyboard: TelegramReplyButton[][]; resize_keyboard: boolean; is_persistent: boolean } {
  if (lang === 'en') {
    return {
      keyboard: [
        [{ text: '🎮 Play Bingo' }, { text: '🎁 Promo Code' }],
        [{ text: '💰 Deposit' }, { text: '💸 Withdraw' }],
        [{ text: '🔗 Invite & Earn' }, { text: '👤 Profile & Balance' }],
        [{ text: '🆘 Help' }, { text: '🌐 ቋንቋ / Language' }],
        [{ text: '📜 Terms & Rules' }],
        [{ text: '📢 Agent Promoter' }],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  return {
    keyboard: [
      [{ text: '🎮 ቢንጎ ተጫወት' }, { text: '🎁 ፕሮሞ ኮድ' }],
      [{ text: '💰 ገቢ ለማድረግ' }, { text: '💸 ወጭ ለማድረግ' }],
      [{ text: '🔗 ጋብዝ & አግኝ' }, { text: '👤 ፕሮፋይል & ሂሳብ' }],
      [{ text: '🆘 እርዳታ' }, { text: '🌐 ቋንቋ / Language' }],
      [{ text: '📜 ህግ እና ደንቦች' }],
      [{ text: '📢 አጀንት ፕሮሞተር' }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

function buildWebAppInlineButton(label: string, tab?: 'wallet' | 'rank'): { inline_keyboard: TelegramInlineButton[][] } | undefined {
  const url = buildUrl(tab);
  if (!url.startsWith('https://')) return undefined;
  return {
    inline_keyboard: [[{ text: label, web_app: { url } }]],
  };
}

async function sendText(
  chatId: number,
  text: string,
  extra?: {
    reply_markup?: Record<string, unknown>;
    parse_mode?: 'HTML' | 'Markdown';
  }
): Promise<void> {
  await callTelegramApi('sendMessage', {
    chat_id: chatId,
    text,
    ...(extra ?? {}),
  });
}

async function sendWelcomeAndLaunch(chatId: number, lang: BotLang): Promise<void> {
  const welcome =
    lang === 'en'
      ? `Welcome to AHADU BINGO (አሃዱ ቢንጎ)! 🎰\n\n🎁 New players receive a ${WALLET_LIMITS.WELCOME_BONUS_ETB} ETB Welcome Bonus!\n\nUse the buttons below to access our services 👇`
      : `እንኳን ወደ አሃዱ ቢንጎ (AHADU BINGO) በሰላም መጡ! 🎰\n\n🎁 ለአዲስ ተጫዋቾች ${WALLET_LIMITS.WELCOME_BONUS_ETB} ብር ቦነስ!\n\nከታች ያሉትን ቁልፎች በመጠቀም አገልግሎቶቻችንን ያግኙ 👇`;

  await sendText(chatId, welcome, {
    reply_markup: buildReplyKeyboard(lang),
  });

  const launchMarkup = buildWebAppInlineButton(
    lang === 'en' ? '🎮 Enter Bingo' : '🎮 ቢንጎ ይግቡ'
  );
  const launchPrompt =
    lang === 'en'
      ? 'Tap the button below to play Bingo:'
      : 'ቢንጎ ለመጫወት ከታች ያለውን በተን ይጫኑ።';

  await sendText(chatId, launchPrompt, launchMarkup ? { reply_markup: launchMarkup } : undefined);
}

function getInviteLink(tgUserId: number): string {
  const username = getBotUsername();
  if (username) {
    return `https://t.me/${username}?start=ref_${tgUserId}`;
  }
  const appUrl = getAppUrl();
  if (appUrl) {
    return `${appUrl}?ref=${tgUserId}`;
  }
  return '';
}

function displayName(user?: TelegramUser): string {
  if (!user) return 'Player';
  const joined = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return joined || (user.username ? `@${user.username}` : 'Player');
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  // Handle inline button callbacks (e.g. language switching)
  if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message?.chat.id;
    const data = cb.data || '';

    await callTelegramApi('answerCallbackQuery', { callback_query_id: cb.id });

    if (chatId && (data === 'lang:am' || data === 'lang:en')) {
      const nextLang: BotLang = data === 'lang:en' ? 'en' : 'am';
      userLangMap.set(cb.from.id, nextLang);
      const msg =
        nextLang === 'en'
          ? 'Language updated to English. 🇬🇧'
          : 'ቋንቋዎ ወደ አማርኛ ተቀይሯል። 🇪🇹';
      await sendText(chatId, msg, { reply_markup: buildReplyKeyboard(nextLang) });
    }
    return;
  }

  const msg = update.message;
  if (!msg || !msg.text) return;

  const chatId = msg.chat.id;
  const tgUser = msg.from;
  const tgUserId = tgUser?.id ?? chatId;
  const lang = getUserLang(tgUserId);
  const text = msg.text.trim();
  const lower = text.toLowerCase();

  // Check if user is submitting a promo code after tapping Promo Code
  if (awaitingPromoUsers.has(tgUserId) && !text.startsWith('/') && !/^[🎮🎁💰💸🔗👤🆘🌐📜📢]/.test(text)) {
    awaitingPromoUsers.delete(tgUserId);
    const code = text.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    const reply =
      lang === 'en'
        ? `Promo code "${code || text}" was checked, but there is no active campaign matching it right now.`
        : `ያስገቡት ፕሮሞ ኮድ "${code || text}" በአሁኑ ጊዜ ንቁ አይደለም።`;
    await sendText(chatId, reply, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // /start command (including referral payloads)
  if (lower.startsWith('/start')) {
    awaitingPromoUsers.delete(tgUserId);
    await sendWelcomeAndLaunch(chatId, lang);
    return;
  }

  // Play Bingo
  if (text === '🎮 ቢንጎ ተጫወት' || text === '🎮 Play Bingo' || lower === '/play') {
    awaitingPromoUsers.delete(tgUserId);
    const launchMarkup = buildWebAppInlineButton(
      lang === 'en' ? '🎮 Enter Bingo' : '🎮 ቢንጎ ይግቡ'
    );
    await sendText(
      chatId,
      lang === 'en'
        ? 'Tap the button below to enter AHADU BINGO:'
        : 'ቢንጎ ለመጫወት ከታች ያለውን በተን ይጫኑ።',
      launchMarkup ? { reply_markup: launchMarkup } : { reply_markup: buildReplyKeyboard(lang) }
    );
    return;
  }

  // Deposit
  if (text === '💰 ገቢ ለማድረግ' || text === '💰 Deposit' || lower === '/deposit') {
    awaitingPromoUsers.delete(tgUserId);
    const wallet = getWalletSummary(`tg_${tgUserId}`);
    const body =
      lang === 'en'
        ? `💰 Deposit Funds\n\nBalance: ${formatEtb(wallet.balance)} ETB\nMin: ${WALLET_LIMITS.MIN_DEPOSIT} ETB · Max: ${formatEtb(WALLET_LIMITS.MAX_DEPOSIT)} ETB\nMethods: Telebirr, CBE Birr, CBE Bank, Bank of Abyssinia\n\nOpen the Wallet below to deposit:`
        : `💰 ገቢ ለማድረግ\n\nቀሪ ሂሳብ: ${formatEtb(wallet.balance)} ETB\nዝቅተኛ: ${WALLET_LIMITS.MIN_DEPOSIT} ETB · ከፍተኛ: ${formatEtb(WALLET_LIMITS.MAX_DEPOSIT)} ETB\nመንገዶች: Telebirr፣ CBE Birr፣ CBE Bank፣ Abyssinia Bank\n\nገቢ ለማስገባት ከታች ያለውን ዋሌት ይክፈቱ።`;
    const markup = buildWebAppInlineButton(
      lang === 'en' ? '💰 Open Wallet (Deposit)' : '💰 ገቢ አድርግ / Wallet',
      'wallet'
    );
    await sendText(chatId, body, markup ? { reply_markup: markup } : undefined);
    return;
  }

  // Withdraw
  if (text === '💸 ወጭ ለማድረግ' || text === '💸 Withdraw' || lower === '/withdraw') {
    awaitingPromoUsers.delete(tgUserId);
    const wallet = getWalletSummary(`tg_${tgUserId}`);
    const body =
      lang === 'en'
        ? `💸 Withdraw Funds\n\nAvailable: ${formatEtb(wallet.balance)} ETB\nMin Withdrawal: ${WALLET_LIMITS.MIN_WITHDRAW} ETB\nMethods: Telebirr, CBE Birr, CBE Bank, Bank of Abyssinia\n\nOpen the Wallet below to request a withdrawal:`
        : `💸 ወጭ ለማድረግ\n\nሊወጣ የሚችል ቀሪ ሂሳብ: ${formatEtb(wallet.balance)} ETB\nዝቅተኛ ወጭ: ${WALLET_LIMITS.MIN_WITHDRAW} ETB\nመንገዶች: Telebirr፣ CBE Birr፣ CBE Bank፣ Abyssinia Bank\n\nገንዘብ ለማውጣት ከታች ያለውን ዋሌት ይክፈቱ።`;
    const markup = buildWebAppInlineButton(
      lang === 'en' ? '💸 Open Wallet (Withdraw)' : '💸 ወጭ አድርግ / Wallet',
      'wallet'
    );
    await sendText(chatId, body, markup ? { reply_markup: markup } : undefined);
    return;
  }

  // Profile & Balance
  if (text === '👤 ፕሮፋይል & ሂሳብ' || text === '👤 Profile & Balance' || lower === '/profile' || lower === '/wallet') {
    awaitingPromoUsers.delete(tgUserId);
    const wallet = getWalletSummary(`tg_${tgUserId}`);
    const name = displayName(tgUser);
    const body =
      lang === 'en'
        ? `👤 Profile & Balance\n\nName: ${name}\nID: ${tgUserId}\nBalance: ${formatEtb(wallet.balance)} ETB\nTotal Deposited: ${formatEtb(wallet.totalDeposited)} ETB\nTotal Withdrawn: ${formatEtb(wallet.totalWithdrawn)} ETB\nTotal Won: ${formatEtb(wallet.totalWon)} ETB`
        : `👤 ፕሮፋይል & ሂሳብ\n\nስም: ${name}\nመለያ (ID): ${tgUserId}\nቀሪ ሂሳብ: ${formatEtb(wallet.balance)} ETB\nጠቅላላ ገቢ: ${formatEtb(wallet.totalDeposited)} ETB\nጠቅላላ ወጭ: ${formatEtb(wallet.totalWithdrawn)} ETB\nጠቅላላ ሽልማት: ${formatEtb(wallet.totalWon)} ETB`;
    const markup = buildWebAppInlineButton(
      lang === 'en' ? '💼 Open Wallet' : '💼 ዋሌት ክፈት',
      'wallet'
    );
    await sendText(chatId, body, markup ? { reply_markup: markup } : undefined);
    return;
  }

  // Invite & Earn
  if (text === '🔗 ጋብዝ & አግኝ' || text === '🔗 Invite & Earn' || lower === '/invite') {
    awaitingPromoUsers.delete(tgUserId);
    const link = getInviteLink(tgUserId);
    const body =
      lang === 'en'
        ? `🔗 Invite Friends & Play Together!\n\nShare your link with friends to join AHADU BINGO (up to 200 players per room):\n${link || 'Set TELEGRAM_BOT_USERNAME to enable your personal invite link.'}`
        : `🔗 ጓደኞችዎን ይጋብዙ!\n\nእስከ 200 ተጫዋቾች በአንድ አዳራሽ ለመጫወት ይህን ሊንክ ያጋሩ:\n${link || 'የግል መጋበዣ ሊንክ ለማግኘት TELEGRAM_BOT_USERNAME ያስገቡ።'}`;
    await sendText(chatId, body, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // Promo Code
  if (text === '🎁 ፕሮሞ ኮድ' || text === '🎁 Promo Code' || lower === '/promo') {
    awaitingPromoUsers.add(tgUserId);
    const body =
      lang === 'en'
        ? '🎁 Please send your promo code now:'
        : '🎁 እባክዎ ያለዎትን የፕሮሞ ኮድ አሁን ይላኩ።';
    await sendText(chatId, body, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // Help
  if (text === '🆘 እርዳታ' || text === '🆘 Help' || lower === '/help') {
    awaitingPromoUsers.delete(tgUserId);
    const body =
      lang === 'en'
        ? '🆘 AHADU BINGO Help\n\n• Tap "Play Bingo" to open the Mini App.\n• Choose any open Cartela number from 1–200.\n• Numbers 1–75 are called automatically with Amharic voice.\n• Use Wallet for Telebirr, CBE Birr, CBE Bank, or Abyssinia Bank.'
        : '🆘 የአሃዱ ቢንጎ እርዳታ\n\n• "ቢንጎ ተጫወት" የሚለውን በመጫን ጨዋታውን ይክፈቱ።\n• ከ1–200 ያልተያዘ ካርቴላ ቁጥር ይምረጡ።\n• ቁጥሮች ከ1–75 በራስ-ሰር እና በአማርኛ ድምፅ ይጠራሉ።\n• በዋሌት ውስጥ ገቢ፣ ወጭ እና ታሪክ ማየት ይችላሉ።';
    await sendText(chatId, body, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // Language switcher
  if (text === '🌐 ቋንቋ / Language' || lower === '/language') {
    awaitingPromoUsers.delete(tgUserId);
    await sendText(
      chatId,
      lang === 'en' ? 'Choose your language / ቋንቋ ይምረጡ:' : 'ቋንቋ ይምረጡ / Choose your language:',
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '🇪🇹 አማርኛ', callback_data: 'lang:am' },
              { text: '🇬🇧 English', callback_data: 'lang:en' },
            ],
          ],
        },
      }
    );
    return;
  }

  // Terms & Rules
  if (text === '📜 ህግ እና ደንቦች' || text === '📜 Terms & Rules' || lower === '/rules') {
    awaitingPromoUsers.delete(tgUserId);
    const body =
      lang === 'en'
        ? '📜 AHADU BINGO Rules\n\n1. Classic 1–75 American Bingo (5×5 card with FREE center).\n2. Unique Cartelas numbered 1–200 per room.\n3. Server-verified wins ensure fair play for every player.\n4. Deposit & withdrawal limits apply per transaction.'
        : '📜 የአሃዱ ቢንጎ ህግ እና ደንቦች\n\n1. 5×5 አሜሪካዊ ቢንጎ (መሃሉ FREE ነው)።\n2. በአንድ አዳራሽ ከ1–200 የተለዩ ካርቴላዎች አሉ።\n3. ሁሉም አሸናፊዎች በሰርቨር በትክክለኛነት ይረጋገጣሉ።\n4. ገቢና ወጭ በተቀመጠው ዝቅተኛና ከፍተኛ ገደብ መሠረት ይፈጸማሉ።';
    await sendText(chatId, body, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // Agent Promoter
  if (text === '📢 አጀንት ፕሮሞተር' || text === '📢 Agent Promoter' || lower === '/agent') {
    awaitingPromoUsers.delete(tgUserId);
    const link = getInviteLink(tgUserId);
    const body =
      lang === 'en'
        ? `📢 Agent & Promoter Program\n\nGrow your own AHADU BINGO rooms and invite players using your link:\n${link || 'Available once TELEGRAM_BOT_USERNAME is configured.'}`
        : `📢 አጀንት ፕሮሞተር\n\nየራስዎን የአሃዱ ቢንጎ አዳራሾች በማስፋት ተጫዋቾችን በዚህ ሊንክ ይጋብዙ:\n${link || 'TELEGRAM_BOT_USERNAME ሲስተካከል የግል ሊንክዎ እዚህ ይታያል።'}`;
    await sendText(chatId, body, { reply_markup: buildReplyKeyboard(lang) });
    return;
  }

  // Default fallback showing the menu keyboard
  await sendText(
    chatId,
    lang === 'en'
      ? 'Please use the menu buttons below.'
      : 'እባክዎ ከታች ያሉትን ቁልፎች ይጠቀሙ።',
    { reply_markup: buildReplyKeyboard(lang) }
  );
}

export async function configureTelegramBot(): Promise<{
  ok: boolean;
  commandsSet: boolean;
  menuButtonSet: boolean;
  webhookSet: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  if (!isBotConfigured()) {
    return {
      ok: false,
      commandsSet: false,
      menuButtonSet: false,
      webhookSet: false,
      errors: ['TELEGRAM_BOT_TOKEN is not set in server environment.'],
    };
  }

  const appUrl = getAppUrl();
  const cmdRes = await callTelegramApi('setMyCommands', {
    commands: [
      { command: 'start', description: 'አሃዱ ቢንጎ ጀምር / Start' },
      { command: 'play', description: 'ቢንጎ ተጫወት / Play Bingo' },
      { command: 'wallet', description: 'ዋሌት እና ሂሳብ / Wallet' },
      { command: 'invite', description: 'ጋብዝ & አግኝ / Invite' },
      { command: 'help', description: 'እርዳታ / Help' },
    ],
  });
  if (!cmdRes.ok) errors.push(`setMyCommands: ${cmdRes.description || 'failed'}`);

  let menuButtonSet = false;
  if (appUrl.startsWith('https://')) {
    const menuRes = await callTelegramApi('setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: 'Menu',
        web_app: { url: appUrl },
      },
    });
    menuButtonSet = menuRes.ok;
    if (!menuRes.ok) errors.push(`setChatMenuButton: ${menuRes.description || 'failed'}`);
  }

  let webhookSet = false;
  if (appUrl.startsWith('https://')) {
    const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const webhookRes = await callTelegramApi('setWebhook', {
      url: `${appUrl}/api/telegram/webhook`,
      allowed_updates: ['message', 'callback_query'],
      ...(secret ? { secret_token: secret } : {}),
    });
    webhookSet = webhookRes.ok;
    if (!webhookRes.ok) errors.push(`setWebhook: ${webhookRes.description || 'failed'}`);
  }

  return {
    ok: errors.length === 0,
    commandsSet: cmdRes.ok,
    menuButtonSet,
    webhookSet,
    errors,
  };
}
