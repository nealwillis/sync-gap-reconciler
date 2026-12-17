import { useEffect, useState } from 'react';
import type { DatasetDef, DiffField } from '../lib/datasets';
import { query, type Row } from '../lib/duckdb';
import { formatValue, isNil, toNumber } from '../lib/format';
import { CategoryBadge } from './DataTable';
import { IconX } from './icons';

interface Props {
  dataset: DatasetDef;
  row: Row;
  onClose: () => void;
}

interface Loaded {
  left: Row[];
  right: Row[];
  leftCols: string[];
  rightCols: string[];
  samples: Row[];
}

function differs(a: unknown, b: unknown): boolean {
  if (isNil(a) && isNil(b)) return false;
  if (isNil(a) || isNil(b)) return true;
  const an = toNumber(a);
  const bn = toNumber(b);
  if (an !== null && bn !== null && typeof a !== 'string') return Math.abs(an - bn) >= 0.005;
  return String(a).trim() !== String(b).trim();
}

export function DetailDrawer({ dataset, row, onClose }: Props) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = String(row[dataset.idColumn] ?? '');
  const category = String(row[dataset.categoryColumn] ?? '');
  const drawer = dataset.drawer;

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    (async () => {
      try {
        if (drawer.kind === 'diff') {
          const [l, r] = await Promise.all([query(drawer.leftSql(id)), query(drawer.rightSql(id))]);
          if (live) setData({ left: l.rows, right: r.rows, leftCols: l.columns.map((c) => c.name), rightCols: r.columns.map((c) => c.name), samples: [] });
        } else {
          const s = await query(drawer.sql(row));
          if (live) setData({ left: [], right: [], leftCols: [], rightCols: [], samples: s.rows });
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [drawer, id, row]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const facts = dataset.facts.filter((f) => f.key in row);
  const note = dataset.notes[category];

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={`Details for ${id}`} data-testid="drawer">
      <button type="button" className="absolute inset-0 cursor-default bg-black/45" onClick={onClose} aria-label="Close details" tabIndex={-1} />
      <aside className="drawer-enter scroll-thin relative flex h-full w-full max-w-[720px] flex-col overflow-y-auto border-l border-line bg-surface shadow-2xl">
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-surface px-5 py-3.5">
          <div className="min-w-0">
            <div className="label">{dataset.mode === 'reconcile' ? 'Record diff' : 'Workflow detail'}</div>
            <h2 className={`mt-1 truncate text-[16px] font-semibold ${dataset.mode === 'reconcile' ? 'font-mono' : ''}`} title={id}>
              {id}
            </h2>
            {category && (
              <div className="mt-1.5">
                <CategoryBadge value={category} />
              </div>
            )}
          </div>
          <button type="button" className="btn !px-2" onClick={onClose} aria-label="Close" data-testid="drawer-close">
            <IconX />
          </button>
        </header>

        <div className="space-y-5 px-5 py-4">
          {note && <p className="rounded-lg border border-line bg-raised px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted">{note}</p>}

          {facts.length > 0 && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              {facts.map((f) => (
                <div key={f.key} className="min-w-0">
                  <dt className="label">{f.label}</dt>
                  <dd className={`mt-0.5 truncate text-[13.5px] font-medium ${f.format && f.format !== 'text' ? 'font-mono tabular-nums' : ''}`} title={String(row[f.key] ?? '')}>
                    {formatValue(row[f.key], f.format)}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {error && <p className="rounded-lg bg-danger-soft px-3.5 py-2.5 font-mono text-[12px] text-danger">{error}</p>}
          {!data && !error && <p className="pulse text-[12.5px] text-muted">Querying source rows…</p>}

          {data && drawer.kind === 'diff' && (
            <DiffTable
              leftTitle={drawer.leftTitle}
              rightTitle={drawer.rightTitle}
              left={data.left}
              right={data.right}
              fields={
                drawer.fields ??
                [...new Set([...data.leftCols, ...data.rightCols])].map((name) => ({
                  label: name,
                  left: data.leftCols.includes(name) ? name : undefined,
                  right: data.rightCols.includes(name) ? name : undefined,
                  compare: data.leftCols.includes(name) && data.rightCols.includes(name),
                }))
              }
            />
          )}

          {data && drawer.kind === 'samples' && (
            <div>
              <h3 className="mb-2 text-[12.5px] font-semibold">
                {drawer.title} <span className="font-mono font-normal text-muted">{data.samples.length}</span>
              </h3>
              <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
                <table className="w-full border-collapse text-[12px]" data-testid="samples-table">
                  <thead>
                    <tr className="bg-raised">
                      {drawer.columns.map((c) => (
                        <th key={c.key} className={`px-2.5 py-1.5 text-[11px] font-medium text-muted ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.samples.map((s, i) => (
                      <tr key={i} className="border-t border-line">
                        {drawer.columns.map((c) => (
                          <td
                            key={c.key}
                            className={`max-w-[300px] truncate whitespace-nowrap px-2.5 py-1.5 ${c.align === 'right' ? 'text-right' : ''} ${
                              c.format && c.format !== 'text' ? 'font-mono tabular-nums' : ''
                            }`}
                            title={String(s[c.key] ?? '')}
                          >
                            {formatValue(s[c.key], c.format)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function DiffTable({ leftTitle, rightTitle, left, right, fields }: { leftTitle: string; rightTitle: string; left: Row[]; right: Row[]; fields: DiffField[] }) {
  // One column per physical record; an empty side still gets a placeholder column.
  const leftCols = left.length ? left : [null];
  const rightCols = right.length ? right : [null];
  const reference = left[0] ?? null;

  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold">
        Side-by-side source rows
        <span className="inline-flex items-center gap-1.5 text-[11px] font-normal text-muted">
          <span className="h-2.5 w-2.5 rounded-[2px] bg-diff ring-1 ring-warn/40" /> differs from {leftTitle}
        </span>
      </h3>
      <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
        <table className="w-full border-collapse text-[12px]" data-testid="diff-table">
          <thead>
            <tr className="bg-raised">
              <th className="w-[128px] px-2.5 py-1.5 text-left text-[11px] font-medium text-muted">Field</th>
              {leftCols.map((_, i) => (
                <th key={`l${i}`} className="border-l border-line px-2.5 py-1.5 text-left text-[11px] font-semibold">
                  {leftTitle}
                  {left.length > 1 ? ` #${i + 1}` : ''}
                </th>
              ))}
              {rightCols.map((_, i) => (
                <th key={`r${i}`} className="border-l border-line px-2.5 py-1.5 text-left text-[11px] font-semibold">
                  {rightTitle}
                  {right.length > 1 ? ` #${i + 1}` : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.label} className="border-t border-line">
                <th scope="row" className="px-2.5 py-1.5 text-left text-[11.5px] font-medium text-muted">
                  {f.label}
                </th>
                {leftCols.map((rec, i) => (
                  <Cell key={`l${i}`} rec={rec} col={f.left} format={f.format} empty={i === 0 && !left.length ? 'No matching record' : ''} />
                ))}
                {rightCols.map((rec, i) => (
                  <Cell
                    key={`r${i}`}
                    rec={rec}
                    col={f.right}
                    format={f.format}
                    empty={i === 0 && !right.length ? 'No matching record' : ''}
                    diff={Boolean(f.compare && rec && reference && f.left && f.right && differs(reference[f.left], rec[f.right]))}
                  />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cell({ rec, col, format, empty, diff }: { rec: Row | null; col?: string; format?: DiffField['format']; empty: string; diff?: boolean }) {
  if (!rec) {
    return <td className="border-l border-line px-2.5 py-1.5 text-[11.5px] italic text-danger">{empty}</td>;
  }
  const v = col ? rec[col] : null;
  return (
    <td
      className={`max-w-[220px] truncate whitespace-nowrap border-l border-line px-2.5 py-1.5 ${
        format && format !== 'text' ? 'font-mono tabular-nums' : ''
      } ${diff ? 'bg-diff font-semibold' : ''} ${isNil(v) ? 'text-faint' : ''}`}
      title={isNil(v) ? undefined : String(v)}
      data-diff={diff ? 'true' : undefined}
    >
      {formatValue(v, format)}
    </td>
  );
}
