import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  WALLET_LIMITS,
  getPaymentMethodInfo,
  validateAccountForMethod,
  type PaymentMethodId,
  type WalletSummary,
  type WalletTransaction,
} from '../shared/wallet.ts';

interface StoredWallet {
  playerId: string;
  balance: number;
  totalDeposited: number;
  totalWithdrawn: number;
  totalWon: number;
  welcomeBonusGranted?: boolean;
  groupBonusGranted?: boolean;
  transactions: WalletTransaction[];
  updatedAt: number;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const WALLET_FILE = path.join(DATA_DIR, 'wallets.json');
const MAX_TRANSACTIONS_PER_WALLET = 100;
const VALID_METHODS = new Set<PaymentMethodId>(['telebirr', 'cbe_birr', 'mpesa', 'cbe_bank', 'abyssinia']);

const wallets = new Map<string, StoredWallet>();

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizePlayerId(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
}

function makeReference(prefix: 'DEP' | 'WD' | 'WIN' | 'BNS' | 'GRP'): string {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `AH-${prefix}-${stamp}${rand}`;
}

function loadWalletsFromDisk(): void {
  try {
    if (!fs.existsSync(WALLET_FILE)) return;
    const raw = fs.readFileSync(WALLET_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredWallet>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.balance === 'number' && Array.isArray(entry.transactions)) {
        wallets.set(key, entry);
      }
    }
  } catch (err) {
    console.error('Could not load wallet ledger:', err instanceof Error ? err.message : err);
  }
}

function persistWalletsToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const obj: Record<string, StoredWallet> = {};
    for (const [k, v] of wallets.entries()) {
      obj[k] = v;
    }
    const tmpFile = `${WALLET_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmpFile, WALLET_FILE);
  } catch (err) {
    console.error('Could not save wallet ledger:', err instanceof Error ? err.message : err);
  }
}

loadWalletsFromDisk();

function grantWelcomeBonusIfEligible(wallet: StoredWallet): void {
  if (wallet.welcomeBonusGranted) return;
  const alreadyHasBonus = wallet.transactions.some((tx) => tx.reference.startsWith('AH-BNS-'));
  if (alreadyHasBonus) {
    wallet.welcomeBonusGranted = true;
    return;
  }

  const bonusAmount = WALLET_LIMITS.WELCOME_BONUS_ETB;
  wallet.balance = roundMoney(wallet.balance + bonusAmount);
  wallet.welcomeBonusGranted = true;
  wallet.updatedAt = Date.now();

  const bonusTx: WalletTransaction = {
    id: crypto.randomUUID(),
    reference: makeReference('BNS'),
    type: 'PRIZE',
    status: 'COMPLETED',
    amount: bonusAmount,
    balanceAfter: wallet.balance,
    method: 'telebirr',
    account: 'BONUS',
    note: 'የእንኳን ደህና መጡ ቦነስ / Welcome Bonus (20 ETB)',
    createdAt: Date.now(),
  };

  wallet.transactions.unshift(bonusTx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_WALLET) {
    wallet.transactions = wallet.transactions.slice(0, MAX_TRANSACTIONS_PER_WALLET);
  }
  persistWalletsToDisk();
}

function getOrCreateWallet(rawPlayerId: string): StoredWallet {
  const playerId = sanitizePlayerId(rawPlayerId);
  if (!playerId) {
    throw new Error('Invalid player identifier.');
  }
  const existing = wallets.get(playerId);
  if (existing) {
    grantWelcomeBonusIfEligible(existing);
    return existing;
  }

  const created: StoredWallet = {
    playerId,
    balance: 0,
    totalDeposited: 0,
    totalWithdrawn: 0,
    totalWon: 0,
    welcomeBonusGranted: false,
    transactions: [],
    updatedAt: Date.now(),
  };
  wallets.set(playerId, created);
  grantWelcomeBonusIfEligible(created);
  return created;
}

export function getWalletSummary(rawPlayerId: string): WalletSummary {
  const w = getOrCreateWallet(rawPlayerId);
  const hasGroupTx = w.transactions.some((tx) => tx.reference.startsWith('AH-GRP-'));
  return {
    playerId: w.playerId,
    currency: WALLET_LIMITS.CURRENCY,
    balance: roundMoney(w.balance),
    totalDeposited: roundMoney(w.totalDeposited),
    totalWithdrawn: roundMoney(w.totalWithdrawn),
    totalWon: roundMoney(w.totalWon),
    welcomeBonusGranted: Boolean(w.welcomeBonusGranted),
    groupBonusGranted: Boolean(w.groupBonusGranted || hasGroupTx),
    transactions: w.transactions.slice(0, MAX_TRANSACTIONS_PER_WALLET),
  };
}

export function grantGroupJoinBonus(rawPlayerId: string): {
  granted: boolean;
  wallet: WalletSummary;
  transaction?: WalletTransaction;
} {
  const wallet = getOrCreateWallet(rawPlayerId);
  const alreadyHasGroupBonus =
    Boolean(wallet.groupBonusGranted) ||
    wallet.transactions.some((tx) => tx.reference.startsWith('AH-GRP-'));
  if (alreadyHasGroupBonus) {
    if (!wallet.groupBonusGranted) {
      wallet.groupBonusGranted = true;
      persistWalletsToDisk();
    }
    return { granted: false, wallet: getWalletSummary(wallet.playerId) };
  }

  const bonusAmount = WALLET_LIMITS.GROUP_JOIN_BONUS_ETB;
  wallet.balance = roundMoney(wallet.balance + bonusAmount);
  wallet.groupBonusGranted = true;
  wallet.updatedAt = Date.now();

  const tx: WalletTransaction = {
    id: crypto.randomUUID(),
    reference: makeReference('GRP'),
    type: 'PRIZE',
    status: 'COMPLETED',
    amount: bonusAmount,
    balanceAfter: wallet.balance,
    method: 'telebirr',
    account: 'GROUP_BONUS',
    note: 'የግሩፕ መቀላቀያ ቦነስ / Group Join Bonus (20 ETB)',
    createdAt: Date.now(),
  };

  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_WALLET) {
    wallet.transactions = wallet.transactions.slice(0, MAX_TRANSACTIONS_PER_WALLET);
  }
  persistWalletsToDisk();
  return { granted: true, wallet: getWalletSummary(wallet.playerId), transaction: tx };
}

export function createDeposit(input: {
  playerId: string;
  amount: number;
  method: string;
  account: string;
  note?: string;
}): { wallet: WalletSummary; transaction: WalletTransaction } {
  const method = String(input.method) as PaymentMethodId;
  if (!VALID_METHODS.has(method)) {
    throw new WalletError('INVALID_METHOD', 'Please select a valid payment method.', 'እባክዎ ትክክለኛ የክፍያ ዘዴ ይምረጡ።');
  }

  const amount = roundMoney(Number(input.amount));
  if (!Number.isFinite(amount) || amount < WALLET_LIMITS.MIN_DEPOSIT || amount > WALLET_LIMITS.MAX_DEPOSIT) {
    throw new WalletError(
      'INVALID_AMOUNT',
      `Deposit must be between ${WALLET_LIMITS.MIN_DEPOSIT} and ${WALLET_LIMITS.MAX_DEPOSIT} ETB.`,
      `ገቢ መጠን ከ ${WALLET_LIMITS.MIN_DEPOSIT} እስከ ${WALLET_LIMITS.MAX_DEPOSIT} ብር መሆን አለበት።`
    );
  }

  const cleanAccount = String(input.account || '').replace(/[\s-]/g, '').slice(0, 24);
  if (!validateAccountForMethod(method, cleanAccount)) {
    const info = getPaymentMethodInfo(method);
    throw new WalletError(
      'INVALID_ACCOUNT',
      info.kind === 'phone'
        ? 'Enter a valid Ethiopian phone number (e.g. 0911223344).'
        : 'Enter a valid bank account number (6–18 digits).',
      info.kind === 'phone'
        ? 'ትክክለኛ ስልክ ቁጥር ያስገቡ (ምሳሌ: 0911223344)።'
        : 'ትክክለኛ የባንክ አካውንት ቁጥር ያስገቡ።'
    );
  }

  const wallet = getOrCreateWallet(input.playerId);
  wallet.balance = roundMoney(wallet.balance + amount);
  wallet.totalDeposited = roundMoney(wallet.totalDeposited + amount);
  wallet.updatedAt = Date.now();

  const tx: WalletTransaction = {
    id: crypto.randomUUID(),
    reference: makeReference('DEP'),
    type: 'DEPOSIT',
    status: 'COMPLETED',
    amount,
    balanceAfter: wallet.balance,
    method,
    account: cleanAccount,
    note: input.note ? String(input.note).trim().slice(0, 60) : undefined,
    createdAt: Date.now(),
  };

  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_WALLET) {
    wallet.transactions = wallet.transactions.slice(0, MAX_TRANSACTIONS_PER_WALLET);
  }

  persistWalletsToDisk();
  return { wallet: getWalletSummary(wallet.playerId), transaction: tx };
}

export function createWithdrawal(input: {
  playerId: string;
  amount: number;
  method: string;
  account: string;
  note?: string;
}): { wallet: WalletSummary; transaction: WalletTransaction } {
  const method = String(input.method) as PaymentMethodId;
  if (!VALID_METHODS.has(method)) {
    throw new WalletError('INVALID_METHOD', 'Please select a valid payment method.', 'እባክዎ ትክክለኛ የክፍያ ዘዴ ይምረጡ።');
  }

  const amount = roundMoney(Number(input.amount));
  if (!Number.isFinite(amount) || amount < WALLET_LIMITS.MIN_WITHDRAW || amount > WALLET_LIMITS.MAX_WITHDRAW) {
    throw new WalletError(
      'INVALID_AMOUNT',
      `Withdrawal must be between ${WALLET_LIMITS.MIN_WITHDRAW} and ${WALLET_LIMITS.MAX_WITHDRAW} ETB.`,
      `ወጪ መጠን ከ ${WALLET_LIMITS.MIN_WITHDRAW} እስከ ${WALLET_LIMITS.MAX_WITHDRAW} ብር መሆን አለበት።`
    );
  }

  const cleanAccount = String(input.account || '').replace(/[\s-]/g, '').slice(0, 24);
  if (!validateAccountForMethod(method, cleanAccount)) {
    const info = getPaymentMethodInfo(method);
    throw new WalletError(
      'INVALID_ACCOUNT',
      info.kind === 'phone'
        ? 'Enter a valid recipient phone number (e.g. 0911223344).'
        : 'Enter a valid recipient bank account number (6–18 digits).',
      info.kind === 'phone'
        ? 'ትክክለኛ ተቀባይ ስልክ ቁጥር ያስገቡ (ምሳሌ: 0911223344)።'
        : 'ትክክለኛ ተቀባይ የባንክ አካውንት ቁጥር ያስገቡ።'
    );
  }

  const wallet = getOrCreateWallet(input.playerId);
  if (amount > wallet.balance) {
    throw new WalletError(
      'INSUFFICIENT_BALANCE',
      'Insufficient wallet balance for this withdrawal.',
      'በዋሌትዎ ውስጥ በቂ ቀሪ ሂሳብ የለም።'
    );
  }

  wallet.balance = roundMoney(wallet.balance - amount);
  wallet.totalWithdrawn = roundMoney(wallet.totalWithdrawn + amount);
  wallet.updatedAt = Date.now();

  const tx: WalletTransaction = {
    id: crypto.randomUUID(),
    reference: makeReference('WD'),
    type: 'WITHDRAWAL',
    status: 'PENDING',
    amount,
    balanceAfter: wallet.balance,
    method,
    account: cleanAccount,
    note: input.note ? String(input.note).trim().slice(0, 60) : undefined,
    createdAt: Date.now(),
  };

  wallet.transactions.unshift(tx);
  if (wallet.transactions.length > MAX_TRANSACTIONS_PER_WALLET) {
    wallet.transactions = wallet.transactions.slice(0, MAX_TRANSACTIONS_PER_WALLET);
  }

  persistWalletsToDisk();
  return { wallet: getWalletSummary(wallet.playerId), transaction: tx };
}

export class WalletError extends Error {
  code: string;
  messageAm: string;
  constructor(code: string, message: string, messageAm: string) {
    super(message);
    this.code = code;
    this.messageAm = messageAm;
  }
}
