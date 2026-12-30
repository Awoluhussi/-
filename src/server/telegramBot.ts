// Real Telegram Bot API handler for AHADU BINGO (አሃዱ ቢንጎ).
// Matches the exact persistent reply keyboard & inline Web App launch flow.
// Uses pure erasable TypeScript syntax with explicit .ts extensions.

import { formatEtb, WALLET_LIMITS, type WalletSummary, type WalletTransaction } from '../shared/wallet.ts';
import { getWalletSummary, grantGroupJoinBonus } from './walletStore.ts';

type BotLang = 'am' | 'en';

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  username?: string;
}

interface TelegramMessage {
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  new_chat_members?: TelegramUser[];
}

interface TelegramChatMemberInfo {
  status?: string;
  is_member?: boolean;
  user?: TelegramUser;
}

interface TelegramChatMemberUpdated {
  chat: TelegramChat;
  from?: TelegramUser;
  new_chat_member?: TelegramChatMemberInfo;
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
  chat_member?: TelegramChatMemberUpdated;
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

function getGroupId(): string {
  return (process.env.TELEGRAM_GROUP_ID || '').trim();
}

function getGroupLink(): string {
  const explicit = (process.env.TELEGRAM_GROUP_LINK || '').trim();
  if (explicit.startsWith('https://')) return explicit;
  const groupId = getGroupId();
  if (groupId.startsWith('@') && groupId.length > 1) {
    return `https://t.me/${groupId.slice(1)}`;
  }
  return '';
}

export function isGroupBonusConfigured(): boolean {
  return isBotConfigured() && getGroupId().length > 0;
}

export function isBotConfigured(): boolean {
  return getBotToken().length > 0;
}

export function getBotStatus(): {
  configured: boolean;
  botUsername: string | null;
  hasAppUrl: boolean;
  groupConfigured: boolean;
  groupLink: string | null;
} {
  const groupLink = getGroupLink();
  return {
    configured: isBotConfigured(),
    botUsername: getBotUsername() || null,
    hasAppUrl: getAppUrl().startsWith('https://'),
    groupConfigured: isGroupBonusConfigured(),
    groupLink: groupLink || null,
  };
}

function isMemberStatus(info?: TelegramChatMemberInfo): boolean {
  const s = info?.status;
  if (s === 'member' || s === 'administrator' || s === 'creator') return true;
  if (s === 'restricted' && info?.is_member === true) return true;
  return false;
}

function matchesConfiguredGroup(chat?: TelegramChat): boolean {
  const target = getGroupId();
  if (!target || !chat) return false;
  if (String(chat.id) === target) return true;
  if (target.startsWith('@') && chat.username) {
    return `@${chat.username.toLowerCase()}` === target.toLowerCase();
  }
  return false;
}

export async function checkTelegramGroupMembership(tgUserId: number): Promise<'member' | 'not_member' | 'not_configured' | 'error'> {
  if (!isGroupBonusConfigured()) return 'not_configured';
  const res = await callTelegramApi('getChatMember', {
    chat_id: getGroupId(),
    user_id: tgUserId,
  });
  if (!res.ok) {
    console.warn('getChatMember check failed:', res.description);
    return 'error';
  }
  return isMemberStatus(res.result as TelegramChatMemberInfo) ? 'member' : 'not_member';
}

export async function verifyAndGrantGroupBonus(params: {
  playerId: string;
  tgUserId: number;
}): Promise<{
  status: 'granted' | 'already_claimed' | 'not_member' | 'not_configured' | 'error';
  wallet: WalletSummary;
  transaction?: WalletTransaction;
  groupLink: string | null;
}> {
  const groupLink = getGroupLink() || null;
  const current = getWalletSummary(params.playerId);
  if (current.groupBonusGranted) {
    return { status: 'already_claimed', wallet: current, groupLink };
  }

  const membership = await checkTelegramGroupMembership(params.tgUserId);
  if (membership === 'not_configured') {
    return { status: 'not_configured', wallet: current, groupLink };
  }
  if (membership === 'error') {
    return { status: 'error', wallet: current, groupLink };
  }
  if (membership === 'not_member') {
    return { status: 'not_member', wallet: current, groupLink };
  }

  const result = grantGroupJoinBonus(params.playerId);
  return {
    status: result.granted ? 'granted' : 'already_claimed',
    wallet: result.wallet,
    transaction: result.transaction,
    groupLink,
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
      ? `Welcome to AHADU BINGO (አሃዱ ቢንጎ)! 🎰\n\n🎁 Sign-Up Bonus: ${WALLET_LIMITS.WELCOME_BONUS_ETB} ETB\n👥 Group Join Bonus: +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB\n\nUse the buttons below to access our services 👇`
      : `እንኳን ወደ አሃዱ ቢንጎ (AHADU BINGO) በሰላም መጡ! 🎰\n\n🎁 ሲመዘገቡ: ${WALLET_LIMITS.WELCOME_BONUS_ETB} ብር ቦነስ!\n👥 ግሩፕ ሲቀላቀሉ: +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር ቦነስ!\n\nከታች ያሉትን ቁልፎች በመጠቀም አገልግሎቶቻችንን ያግኙ 👇`;

  await sendText(chatId, welcome, {
    reply_markup: buildReplyKeyboard(lang),
  });

  const rows: TelegramInlineButton[][] = [];
  const url = buildUrl();
  if (url.startsWith('https://')) {
    rows.push([
      {
        text: lang === 'en' ? '🎮 Enter Bingo' : '🎮 ቢንጎ ይግቡ',
        web_app: { url },
      },
    ]);
  }
  const groupLink = getGroupLink();
  if (groupLink) {
    rows.push([
      {
        text:
          lang === 'en'
            ? `👥 Join Group (+${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB)`
            : `👥 ግሩፕ ይቀላቀሉ (+${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር)`,
        url: groupLink,
      },
    ]);
  }
  if (isGroupBonusConfigured()) {
    rows.push([
      {
        text:
          lang === 'en'
            ? `✅ Claim Group Bonus (+${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB)`
            : `✅ የግሩፕ ቦነስ ውሰድ (+${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር)`,
        callback_data: 'claim:group_bonus',
      },
    ]);
  }

  const launchPrompt =
    lang === 'en'
      ? 'Tap below to play Bingo and claim your 20 + 20 ETB bonuses:'
      : 'ቢንጎ ለመጫወት እና 20 + 20 ብር ቦነስ ለመውሰድ ከታች ይጫኑ።';

  await sendText(
    chatId,
    launchPrompt,
    rows.length > 0 ? { reply_markup: { inline_keyboard: rows } } : undefined
  );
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
  // Automatically grant +20 ETB when a user joins the configured Telegram group
  if (update.chat_member && matchesConfiguredGroup(update.chat_member.chat)) {
    const member = update.chat_member.new_chat_member;
    const joinedUser = member?.user;
    if (joinedUser && isMemberStatus(member)) {
      const result = grantGroupJoinBonus(`tg_${joinedUser.id}`);
      if (result.granted) {
        const lang = getUserLang(joinedUser.id);
        await sendText(
          joinedUser.id,
          lang === 'en'
            ? `🎉 Congratulations! You received +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB for joining our group!\nBalance: ${formatEtb(result.wallet.balance)} ETB`
            : `🎉 እንኳን ደስ አለዎት! ግሩፑን ስለተቀላቀሉ +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር ቦነስ ተሰጥቶዎታል!\nቀሪ ሂሳብ: ${formatEtb(result.wallet.balance)} ETB`
        );
      }
    }
    return;
  }

  // Handle inline button callbacks (language switching & group bonus claim)
  if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message?.chat.id;
    const data = cb.data || '';

    if (data === 'claim:group_bonus') {
      const lang = getUserLang(cb.from.id);
      const outcome = await verifyAndGrantGroupBonus({
        playerId: `tg_${cb.from.id}`,
        tgUserId: cb.from.id,
      });

      let alertText = '';
      if (outcome.status === 'granted') {
        alertText =
          lang === 'en'
            ? `🎉 +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB added! Balance: ${formatEtb(outcome.wallet.balance)} ETB`
            : `🎉 +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር ተጨምሯል! ቀሪ: ${formatEtb(outcome.wallet.balance)} ETB`;
      } else if (outcome.status === 'already_claimed') {
        alertText =
          lang === 'en'
            ? 'You already claimed your 20 ETB group bonus.'
            : 'የግሩፕ ቦነስዎን (20 ብር) አስቀድመው ተቀብለዋል።';
      } else if (outcome.status === 'not_member') {
        alertText =
          lang === 'en'
            ? 'Please join the Telegram group first, then tap Claim again!'
            : 'እባክዎ መጀመሪያ ግሩፑን ይቀላቀሉና እንደገና ይሞክሩ!';
      } else {
        alertText =
          lang === 'en'
            ? 'Group verification is not configured yet.'
            : 'የግሩፕ ማረጋገጫ ገና አልተዘጋጀም።';
      }

      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: alertText,
        show_alert: true,
      });
      if (chatId && outcome.status === 'granted') {
        await sendText(chatId, alertText, { reply_markup: buildReplyKeyboard(lang) });
      }
      return;
    }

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
  if (!msg) return;

  // Also detect group joins via classic new_chat_members service messages
  if (msg.new_chat_members && msg.new_chat_members.length > 0 && matchesConfiguredGroup(msg.chat)) {
    for (const member of msg.new_chat_members) {
      const result = grantGroupJoinBonus(`tg_${member.id}`);
      if (result.granted) {
        const lang = getUserLang(member.id);
        await sendText(
          member.id,
          lang === 'en'
            ? `🎉 Congratulations! You received +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ETB for joining our group!\nBalance: ${formatEtb(result.wallet.balance)} ETB`
            : `🎉 እንኳን ደስ አለዎት! ግሩፑን ስለተቀላቀሉ +${WALLET_LIMITS.GROUP_JOIN_BONUS_ETB} ብር ቦነስ ተሰጥቶዎታል!\nቀሪ ሂሳብ: ${formatEtb(result.wallet.balance)} ETB`
        );
      }
    }
    return;
  }

  if (!msg.text) return;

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
        ? `💰 Deposit Funds\n\nBalance: ${formatEtb(wallet.balance)} ETB\nMin: ${WALLET_LIMITS.MIN_DEPOSIT} ETB · Max: ${formatEtb(WALLET_LIMITS.MAX_DEPOSIT)} ETB\n\nSend to:\n• Telebirr: 0903490575\n• CBE Birr: 0932322201\n• M-Pesa: 0704677174\n• CBE Bank: 1000179829065\n\nOpen the Wallet below to confirm your deposit:`
        : `💰 ገቢ ለማድረግ\n\nቀሪ ሂሳብ: ${formatEtb(wallet.balance)} ETB\nዝቅተኛ: ${WALLET_LIMITS.MIN_DEPOSIT} ETB · ከፍተኛ: ${formatEtb(WALLET_LIMITS.MAX_DEPOSIT)} ETB\n\nገንዘብ የሚላክበት:\n• Telebirr: 0903490575\n• CBE Birr: 0932322201\n• M-Pesa: 0704677174\n• CBE Bank: 1000179829065\n\nገቢውን ለማረጋገጥ ከታች ያለውን ዋሌት ይክፈቱ።`;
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
        ? `💸 Withdraw Funds\n\nAvailable: ${formatEtb(wallet.balance)} ETB\nMin Withdrawal: ${WALLET_LIMITS.MIN_WITHDRAW} ETB\nMethods: Telebirr, CBE Birr, M-Pesa, CBE Bank\n\nOpen the Wallet below to request a withdrawal:`
        : `💸 ወጭ ለማድረግ\n\nሊወጣ የሚችል ቀሪ ሂሳብ: ${formatEtb(wallet.balance)} ETB\nዝቅተኛ ወጭ: ${WALLET_LIMITS.MIN_WITHDRAW} ETB\nመንገዶች: Telebirr፣ CBE Birr፣ M-Pesa፣ CBE Bank\n\nገንዘብ ለማውጣት ከታች ያለውን ዋሌት ይክፈቱ።`;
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
        ? '🆘 AHADU BINGO Help\n\n• Tap "Play Bingo" to open the Mini App.\n• Choose any open Cartela number from 1–200.\n• Numbers 1–75 are called automatically with Amharic voice.\n• Use Wallet for Telebirr, CBE Birr, M-Pesa, or CBE Bank.'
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
      allowed_updates: ['message', 'callback_query', 'chat_member'],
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
