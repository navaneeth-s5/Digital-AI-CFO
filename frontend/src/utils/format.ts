import { SupportedCurrency } from '../types';

export const CURRENCY_SYMBOLS: Record<SupportedCurrency, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  SGD: 'S$',
  HKD: 'HK$',
  THB: '฿',
  PHP: '₱',
};

export const CURRENCY_NAMES: Record<SupportedCurrency, string> = {
  INR: 'Indian Rupee',
  USD: 'US Dollar',
  EUR: 'Euro',
  GBP: 'British Pound',
  SGD: 'Singapore Dollar',
  HKD: 'Hong Kong Dollar',
  THB: 'Thai Baht',
  PHP: 'Philippine Peso',
};

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [
  'USD',
  'EUR',
  'GBP',
  'SGD',
  'HKD',
  'THB',
  'PHP',
  'INR',
];

export const FOREIGN_CURRENCIES: SupportedCurrency[] = [
  'USD',
  'EUR',
  'GBP',
  'SGD',
  'HKD',
  'THB',
  'PHP',
];

export const TRANSACTION_CATEGORIES: string[] = [
  'REVENUE_SALES',
  'EXPORT_RECEIPT',
  'SUPPLIER_PAYMENT',
  'PAYROLL',
  'RENT_UTILITIES',
  'TAX_GST',
  'LOGISTICS_FREIGHT',
  'BANK_CHARGES',
  'FX_CONVERSION',
  'LOAN_EMI',
  'CAPEX',
  'OTHER_UNCATEGORIZED',
];

export function formatCategoryLabel(category: string): string {
  return category
    .toLowerCase()
    .split('_')
    .map((part) => (part === 'gst' ? 'GST' : part === 'fx' ? 'FX' : part === 'emi' ? 'EMI' : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

export function formatINR(
  amount: number | null | undefined,
  opts: { compact?: boolean; decimals?: number; showSign?: boolean } = {},
): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  const { compact = false, decimals = 0, showSign = false } = opts;
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : showSign && amount > 0 ? '+' : '';

  if (compact) {
    if (abs >= 1e7) {
      return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    }
    if (abs >= 1e5) {
      return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
    }
    if (abs >= 1e3) {
      return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
    }
  }

  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(abs);
  return `${sign}₹${formatted}`;
}

export function formatCurrency(
  amount: number | null | undefined,
  currency: SupportedCurrency = 'INR',
  opts: { decimals?: number; showIso?: boolean; showSign?: boolean } = {},
): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  const { decimals = 2, showIso = false, showSign = false } = opts;
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : showSign && amount > 0 ? '+' : '';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(abs);

  if (showIso) {
    return `${sign}${currency} ${formatted}`;
  }
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  return `${sign}${symbol}${formatted}`;
}

export function formatRate(rate: number | null | undefined, decimals: number = 4): string {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return '—';
  return rate.toFixed(decimals);
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatTimestampIST(ts: string | null | undefined): string {
  if (!ts) return '—';
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return ts;
  return `${parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} IST`;
}

export function isBuddhistEraRawDate(raw: string | null | undefined, isoDate: string): boolean {
  if (!raw) return false;
  // Detect 25xx year or 2-digit 6x Thai BE year converted to 20xx
  if (/\b25\d{2}\b/.test(raw)) return true;
  const match2Digit = raw.match(/\b(\d{1,2})[/-](\d{1,2})[/-](6\d)\b/);
  if (match2Digit && isoDate.startsWith('20')) return true;
  return false;
}
