import type { Kpi } from '../lib/analysis';
import { formatValue } from '../lib/format';

export function KpiCards({ kpis, loading }: { kpis: Kpi[]; loading: boolean }) {
  const cards: (Kpi | null)[] = kpis.length ? kpis : [null, null, null, null];
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key metrics" data-testid="kpi-cards">
      {cards.map((k, i) => (
        <div key={k?.label ?? i} className="card min-w-0 px-4 py-3.5" data-testid="kpi-card">
          {k ? (
            <>
              <div className="label">{k.label}</div>
              {k.text ? (
                <>
                  <div className="mt-1.5 truncate text-[19px] font-semibold leading-7 tracking-tight" title={k.text} data-testid="kpi-value">
                    {k.text}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-muted" title={k.hint}>
                    <span className="font-mono font-medium text-ink">{formatValue(k.value, k.format)}</span>
                    <span className="mx-1.5 text-faint">·</span>
                    {k.hint}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1.5 font-mono text-[24px] font-semibold leading-7 tracking-tight tabular-nums" data-testid="kpi-value">
                    {formatValue(k.value, k.format)}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-muted" title={k.hint}>
                    {k.hint}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className={loading ? 'pulse' : ''}>
              <div className="h-3 w-24 rounded bg-raised" />
              <div className="mt-3 h-6 w-32 rounded bg-raised" />
              <div className="mt-2.5 h-3 w-40 rounded bg-raised" />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
