export type Format = 'usd' | 'usd2' | 'signed' | 'int' | 'pct' | 'x' | 'months' | 'num' | 'text' | 'mono';

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
const int0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const num1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const num2 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const isNil = (v: unknown): v is null | undefined => v === null || v === undefined || v === '';

export function toNumber(v: unknown): number | null {
  if (isNil(v)) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function formatValue(v: unknown, format: Format = 'text'): string {
  if (isNil(v)) return '—';
  if (format === 'text' || format === 'mono') return String(v);
  const n = toNumber(v);
  if (n === null) return String(v);
  switch (format) {
    case 'usd':
      return usd0.format(n);
    case 'usd2':
      return usd2.format(n);
    case 'signed':
      return `${n > 0 ? '+' : n < 0 ? '−' : ''}${usd2.format(Math.abs(n))}`;
    case 'int':
      return int0.format(n);
    case 'pct':
      return `${num1.format(n * 100)}%`;
    case 'x':
      return `${num1.format(n)}×`;
    case 'months':
      return `${num1.format(n)} mo`;
    default:
      return num2.format(n);
  }
}

/** Compact form for chart labels: $251K, $1.2M. */
export function compactUsd(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${num1.format(n / 1_000_000)}M`;
  if (abs >= 10_000) return `$${int0.format(n / 1000)}K`;
  if (abs >= 1000) return `$${num1.format(n / 1000)}K`;
  return usd2.format(n);
}
