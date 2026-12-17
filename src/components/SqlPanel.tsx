import { useState, type KeyboardEvent } from 'react';
import type { SqlSet } from '../lib/analysis';
import type { TableInfo } from '../lib/duckdb';
import { IconChevron, IconCode, IconPlay, IconReset } from './icons';

interface Props {
  sql: SqlSet;
  defaults: SqlSet;
  onChange: (sql: SqlSet) => void;
  onRun: () => void;
  onReset: () => void;
  running: boolean;
  error: string | null;
  lastMs: number | null;
  sources: TableInfo[];
  resultColumns: string[];
}

const TABS: { key: keyof SqlSet; label: string; contract: string }[] = [
  { key: 'detail', label: 'Detail query', contract: 'Materialised as table `result`. One row per record or workflow.' },
  { key: 'kpi', label: 'KPI query', contract: 'Reads `result`. Must return: ord, label, value, text, format, hint.' },
  { key: 'breakdown', label: 'Breakdown query', contract: 'Reads `result`. Must return: category, amount, row_count.' },
];

export function SqlPanel({ sql, defaults, onChange, onRun, onReset, running, error, lastMs, sources, resultColumns }: Props) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<keyof SqlSet>('detail');
  const modified = TABS.some((t) => sql[t.key] !== defaults[t.key]);
  const current = TABS.find((t) => t.key === tab)!;
  const lines = sql[tab].split('\n').length;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      onRun();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: s, selectionEnd: en, value } = el;
      onChange({ ...sql, [tab]: `${value.slice(0, s)}  ${value.slice(en)}` });
      requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
    }
  };

  return (
    <section className="card overflow-hidden" aria-label="SQL inspector" data-testid="sql-panel">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="sql-toggle"
        className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-raised"
      >
        <IconChevron className={`text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
        <IconCode className="text-accent" />
        <span className="text-[13px] font-semibold">Inspect / Edit SQL</span>
        <span className="hidden text-[12px] text-muted sm:inline">the exact DuckDB queries behind every number on this page</span>
        <span className="ml-auto flex items-center gap-2 font-mono text-[11.5px] text-muted">
          {modified && <span className="rounded border border-warn/50 px-1.5 py-[1px] text-warn">edited</span>}
          {error ? <span className="text-danger">query error</span> : lastMs !== null && <span data-testid="sql-timing">3 queries · {lastMs.toFixed(0)} ms</span>}
        </span>
      </button>

      {open && (
        <div className="grid border-t border-line lg:grid-cols-[1fr_250px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-1.5">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  aria-pressed={tab === t.key}
                  data-testid={`sql-tab-${t.key}`}
                  className={`rounded-md px-2.5 py-1 text-[12px] font-medium ${tab === t.key ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
                >
                  {t.label}
                  {sql[t.key] !== defaults[t.key] && <span className="ml-1 text-warn">•</span>}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1.5">
                <button type="button" className="btn" onClick={onReset} disabled={!modified || running} data-testid="sql-reset">
                  <IconReset /> Reset
                </button>
                <button type="button" className="btn btn-primary" onClick={onRun} disabled={running} data-testid="sql-run" title="Ctrl/Cmd + Enter">
                  <IconPlay /> {running ? 'Running…' : 'Run'}
                </button>
              </div>
            </div>
            <p className="border-b border-line bg-raised px-4 py-1.5 text-[11.5px] text-muted">{current.contract}</p>
            <textarea
              value={sql[tab]}
              onChange={(e) => onChange({ ...sql, [tab]: e.target.value })}
              onKeyDown={onKeyDown}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              aria-label={`${current.label} SQL`}
              data-testid="sql-editor"
              rows={Math.min(Math.max(lines + 1, 10), 26)}
              className="scroll-thin block w-full resize-y whitespace-pre bg-surface px-4 py-3 font-mono text-[12px] leading-[1.6] text-ink focus:outline-none"
            />
            {error && (
              <pre className="scroll-thin max-h-40 overflow-auto whitespace-pre-wrap border-t border-line bg-danger-soft px-4 py-2.5 font-mono text-[11.5px] text-danger" role="alert" data-testid="sql-error">
                {error}
              </pre>
            )}
          </div>

          <aside className="scroll-thin max-h-[520px] overflow-y-auto border-t border-line px-4 py-3 lg:border-l lg:border-t-0" aria-label="Loaded tables">
            <div className="label">Tables in this session</div>
            {[...sources, { table: 'result', rowCount: -1, columns: resultColumns.map((name) => ({ name, type: '' })) }].map((t) => (
              <div key={t.table} className="mt-3">
                <div className="flex items-baseline justify-between font-mono text-[12px]">
                  <span className="font-semibold text-accent">{t.table}</span>
                  {t.rowCount >= 0 && <span className="text-faint">{t.rowCount.toLocaleString('en-US')} rows</span>}
                </div>
                <ul className="mt-1 space-y-[1px] font-mono text-[11px] text-muted">
                  {t.columns.map((c) => (
                    <li key={c.name} className="flex justify-between gap-2">
                      <span className="truncate">{c.name}</span>
                      <span className="shrink-0 text-faint">{c.type.toLowerCase()}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </aside>
        </div>
      )}
    </section>
  );
}
