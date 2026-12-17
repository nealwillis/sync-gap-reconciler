// Category colours shared by the chart, table badges and drawer.
// Mid-tone hues chosen to stay legible on both the dark and light surface.
const KNOWN: Record<string, string> = {
  'Timezone cutoff gap': '#f59e0b',
  'Void not synced': '#f43f5e',
  'Duplicate posting': '#8b5cf6',
  'Duplicate key': '#8b5cf6',
  'Rounding drift': '#0ea5e9',
  'Amount mismatch': '#f97316',
  'Missing in ledger': '#ec4899',
  'Missing in B': '#f59e0b',
  'Missing in A': '#f43f5e',
  'Ledger orphan': '#14b8a6',
  Matched: '#10b981',
  Spreadsheet: '#10b981',
  Email: '#0ea5e9',
  Ticket: '#f59e0b',
  Calendar: '#8b5cf6',
};

const FALLBACK = ['#0ea5e9', '#f59e0b', '#8b5cf6', '#10b981', '#f43f5e', '#14b8a6', '#f97316', '#64748b'];

export function colorFor(category: string): string {
  const known = KNOWN[category];
  if (known) return known;
  let h = 0;
  for (let i = 0; i < category.length; i++) h = (h * 31 + category.charCodeAt(i)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}
