// Shared Wallet types, payment methods, and validation constants.
// Uses pure erasable TypeScript syntax for direct Node and Vite compatibility.

export type PaymentMethodId = 'telebirr' | 'cbe_birr' | 'mpesa' | 'cbe_bank' | 'abyssinia';
export type TransactionType = 'DEPOSIT' | 'WITHDRAWAL' | 'PRIZE' | 'ENTRY';
export type TransactionStatus = 'COMPLETED' | 'PENDING' | 'FAILED';

export interface PaymentMethodInfo {
  id: PaymentMethodId;
  label: string;
  labelAm: string;
  shortCode: string;
  accent: string;
  accountLabel: string;
  accountPlaceholder: string;
  depositAccount?: string;
  kind: 'phone' | 'account';
}

export const PAYMENT_METHODS: PaymentMethodInfo[] = [
  {
    id: 'telebirr',
    label: 'Telebirr',
    labelAm: 'ቴሌብር',
    shortCode: 'TB',
    accent: '#0284C7',
    accountLabel: 'Telebirr ስልክ ቁጥር',
    accountPlaceholder: '0903490575',
    depositAccount: '0903490575',
    kind: 'phone',
  },
  {
    id: 'cbe_birr',
    label: 'CBE Birr',
    labelAm: 'ሲቢኢ ብር',
    shortCode: 'CB',
    accent: '#7C3AED',
    accountLabel: 'CBE Birr ስልክ ቁጥር',
    accountPlaceholder: '0932322201',
    depositAccount: '0932322201',
    kind: 'phone',
  },
  {
    id: 'mpesa',
    label: 'M-Pesa',
    labelAm: 'ኤም-ፔሳ',
    shortCode: 'MP',
    accent: '#16A34A',
    accountLabel: 'M-Pesa ስልክ ቁጥር',
    accountPlaceholder: '0704677174',
    depositAccount: '0704677174',
    kind: 'phone',
  },
  {
    id: 'cbe_bank',
    label: 'CBE Bank',
    labelAm: 'ንግድ ባንክ',
    shortCode: 'CBE',
    accent: '#9333EA',
    accountLabel: 'CBE አካውንት ቁጥር',
    accountPlaceholder: '1000179829065',
    depositAccount: '1000179829065',
    kind: 'account',
  },
];

const LEGACY_PAYMENT_METHODS: Record<string, PaymentMethodInfo> = {
  abyssinia: {
    id: 'abyssinia',
    label: 'Bank of Abyssinia',
    labelAm: 'አቢሲኒያ ባንክ',
    shortCode: 'BOA',
    accent: '#D97706',
    accountLabel: 'አቢሲኒያ አካውንት ቁጥር',
    accountPlaceholder: '12345678',
    kind: 'account',
  },
};

export const WALLET_LIMITS = {
  CURRENCY: 'ETB',
  WELCOME_BONUS_ETB: 20,
  GROUP_JOIN_BONUS_ETB: 20,
  MIN_DEPOSIT: 10,
  MAX_DEPOSIT: 50_000,
  MIN_WITHDRAW: 50,
  MAX_WITHDRAW: 50_000,
  QUICK_AMOUNTS: [50, 100, 200, 500, 1000],
};

export interface WalletTransaction {
  id: string;
  reference: string;
  type: TransactionType;
  status: TransactionStatus;
  amount: number;
  balanceAfter: number;
  method: PaymentMethodId;
  account: string;
  note?: string;
  createdAt: number;
}

export interface WalletSummary {
  playerId: string;
  currency: string;
  balance: number;
  totalDeposited: number;
  totalWithdrawn: number;
  totalWon: number;
  welcomeBonusGranted?: boolean;
  groupBonusGranted?: boolean;
  transactions: WalletTransaction[];
}

export function getPaymentMethodInfo(id: PaymentMethodId): PaymentMethodInfo {
  return PAYMENT_METHODS.find((m) => m.id === id) ?? LEGACY_PAYMENT_METHODS[id] ?? PAYMENT_METHODS[0];
}

export function formatEtb(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function maskAccount(raw: string): string {
  const clean = String(raw || '').trim();
  if (clean.length <= 4) return clean;
  return `${'•'.repeat(Math.min(6, clean.length - 4))}${clean.slice(-4)}`;
}

export function validateAccountForMethod(method: PaymentMethodId, account: string): boolean {
  const info = getPaymentMethodInfo(method);
  const digits = String(account || '').replace(/[\s-]/g, '');
  if (info.kind === 'phone') {
    return /^(?:\+?251|0)(?:9|7)\d{8}$/.test(digits);
  }
  return /^\d{6,18}$/.test(digits);
}
