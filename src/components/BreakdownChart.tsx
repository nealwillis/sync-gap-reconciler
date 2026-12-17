import { useState } from 'react';
import type { BreakdownRow } from '../lib/analysis';
import { colorFor } from '../lib/colors';
import { compactUsd, formatValue } from '../lib/format';

interface Props {
  title: string;
  amountLabel: string;
  countLabel: string;
  data: BreakdownRow[];
  active: string | null;
  onSelect: (category: string | null) => void;
}

export function BreakdownChart({ title, amountLabel, countLabel, data, active, onSelect }: Props) {
  const [measure, setMeasure] = useState<'amount' | 'count'>('amount');
  const value = (d: BreakdownRow) => (measure === 'amount' ? d.amount : d.count);
  const sorted = [...data].sort((a, b) => value(b) - value(a));
  const max = Math.max(...sorted.map(value), 0);
  const total = sorted.reduce((s, d) => s + value(d), 0);
  const fmt = (n: number) => (measure === 'amount' ? compactUsd(n) : formatValue(n, 'int'));

  // Stacked share bar: x offsets as percentages of the total.
  let offset = 0;
  const segments = sorted.map((d) => {
    const w = total > 0 ? (value(d) / total) * 100 : 0;
    const seg = { d, x: offset, w };
    offset += w;
    return seg;
  });

  return (
    <section className="card flex min-w-0 flex-col" aria-label={title} data-testid="breakdown-chart">
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <h2 className="truncate text-[13px] font-semibold">{title}</h2>
        <div className="flex shrink-0 rounded-md border border-line p-0.5 text-[11.5px]" role="group" aria-label="Chart measure">
          {(['amount', 'count'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMeasure(m)}
              aria-pressed={measure === m}
              className={`whitespace-nowrap rounded px-2 py-0.5 font-medium ${measure === m ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
            >
              {m === 'amount' ? amountLabel : countLabel}
            </button>
          ))}
        </div>
      </header>

      {sorted.length === 0 ? (
        <div className="px-4 py-10 text-center text-[12.5px] text-muted">Nothing to chart for this query.</div>
      ) : (
        <div className="px-4 pb-3 pt-3.5">
          <div className="flex items-baseline justify-between">
            <span className="font-mono text-[20px] font-semibold tracking-tight tabular-nums">{fmt(total)}</span>
            <span className="text-[11.5px] text-muted">
              total {measure === 'amount' ? amountLabel.toLowerCase() : countLabel.toLowerCase()}
            </span>
          </div>

          <svg width="100%" height="10" className="mt-2.5 block overflow-hidden rounded-[3px]" role="img" aria-label="Share of total by category">
            {segments.map(({ d, x, w }) => (
              <rect
                key={d.category}
                x={`${x}%`}
                y="0"
                width={`${Math.max(w - 0.35, 0.25)}%`}
                height="10"
                fill={colorFor(d.category)}
                opacity={active && active !== d.category ? 0.25 : 1}
              >
                <title>{`${d.category}: ${fmt(value(d))}`}</title>
              </rect>
            ))}
          </svg>

          <ul className="mt-3.5 space-y-0.5">
            {sorted.map((d) => {
              const share = total > 0 ? value(d) / total : 0;
              const isActive = active === d.category;
              return (
                <li key={d.category}>
                  <button
                    type="button"
                    onClick={() => onSelect(isActive ? null : d.category)}
                    aria-pressed={isActive}
                    title={isActive ? 'Clear filter' : `Filter table to ${d.category}`}
                    data-testid="chart-row"
                    className={`group block w-full rounded-md px-2 py-1.5 text-left transition-colors ${
                      isActive ? 'bg-raised' : 'hover:bg-raised'
                    } ${active && !isActive ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[12.5px]">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: colorFor(d.category) }} />
                        <span className="truncate font-medium">{d.category}</span>
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {fmt(value(d))}
                        <span className="ml-2 inline-block w-[42px] text-right text-faint">{formatValue(share, 'pct')}</span>
                      </span>
                    </div>
                    <svg width="100%" height="5" className="mt-1.5 block" aria-hidden="true">
                      <rect x="0" y="0" width="100%" height="5" rx="2.5" fill="var(--raised)" className="group-hover:fill-[var(--line)]" />
                      <rect
                        x="0"
                        y="0"
                        width={`${max > 0 ? Math.max((value(d) / max) * 100, 0.6) : 0}%`}
                        height="5"
                        rx="2.5"
                        fill={colorFor(d.category)}
                      />
                    </svg>
                    <div className="mt-1 text-[11px] text-faint">
                      {measure === 'amount'
                        ? `${formatValue(d.count, 'int')} ${countLabel.toLowerCase()}`
                        : `${compactUsd(d.amount)} ${amountLabel.toLowerCase()}`}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
