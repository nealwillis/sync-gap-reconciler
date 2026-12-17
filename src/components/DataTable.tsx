import { useEffect, useMemo, useState } from 'react';
import type { DatasetDef } from '../lib/datasets';
import type { Row } from '../lib/duckdb';
import { colorFor } from '../lib/colors';
import { formatValue, isNil, toNumber } from '../lib/format';
import { IconDownload, IconSearch, IconSort, IconX } from './icons';

interface Props {
  dataset: DatasetDef;
  rows: Row[];
  resultColumns: string[];
  category: string | null;
  onCategory: (c: string | null) => void;
  onOpen: (row: Row) => void;
  onExport: (kind: 'csv' | 'md', rows: Row[], filterNote: string) => void;
  selectedId: string | null;
}

const PAGE = 100;

export function CategoryBadge({ value }: { value: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-line bg-raised px-1.5 py-[1px] text-[11.5px] font-medium">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: colorFor(value) }} />
      <span className="truncate">{value}</span>
    </span>
  );
}

export function DataTable({ dataset, rows, resultColumns, category, onCategory, onOpen, onExport, selectedId }: Props) {
  const [search, setSearch] = useState('');
  const [showQuiet, setShowQuiet] = useState(false);
  const [sort, setSort] = useState(dataset.defaultSort);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    setSearch('');
    setShowQuiet(false);
    setSort(dataset.defaultSort);
    setLimit(PAGE);
  }, [dataset.id, dataset.defaultSort]);

  const catKey = dataset.categoryColumn;
  // Fall back to raw result columns if an edited query drops the curated ones.
  const columns = useMemo(() => {
    const curated = dataset.columns.filter((c) => resultColumns.includes(c.key));
    return curated.length >= 2 ? curated : resultColumns.map((key) => ({ key, label: key, format: undefined, align: undefined, badge: key === catKey, width: undefined }));
  }, [dataset.columns, resultColumns, catKey]);

  const quiet = dataset.quietCategories;
  const quietCount = useMemo(() => rows.filter((r) => quiet.includes(String(r[catKey]))).length, [rows, quiet, catKey]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      const c = String(r[catKey] ?? '');
      if (!c || (!showQuiet && quiet.includes(c))) continue;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows, catKey, quiet, showQuiet]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      const c = String(r[catKey] ?? '');
      if (category) {
        if (c !== category) return false;
      } else if (!showQuiet && quiet.includes(c)) return false;
      if (!q) return true;
      return Object.values(r).some((v) => !isNil(v) && String(v).toLowerCase().includes(q));
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (isNil(av) && isNil(bv)) return 0;
      if (isNil(av)) return 1;
      if (isNil(bv)) return -1;
      const an = typeof av === 'number' ? av : null;
      const bn = typeof bv === 'number' ? bv : null;
      if (an !== null && bn !== null) return (an - bn) * dir;
      return String(av).localeCompare(String(bv), 'en', { numeric: true }) * dir;
    });
  }, [rows, search, category, showQuiet, sort, catKey, quiet]);

  useEffect(() => setLimit(PAGE), [search, category, showQuiet, sort]);

  const filterNote = [category ? `${catKey} = ${category}` : '', search.trim() ? `search "${search.trim()}"` : '', !category && quiet.length && !showQuiet ? `excluding ${quiet.join(', ')}` : '']
    .filter(Boolean)
    .join('; ');

  const toggleSort = (key: string) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));

  return (
    <section className="card flex min-w-0 flex-col" aria-label={dataset.tableTitle} data-testid="data-table">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5">
        <h2 className="text-[13px] font-semibold">
          {dataset.tableTitle}
          <span className="ml-2 font-mono text-[12px] font-normal text-muted tabular-nums" data-testid="row-count">
            {visible.length.toLocaleString('en-US')}
            <span className="text-faint"> / {rows.length.toLocaleString('en-US')}</span>
          </span>
        </h2>
        <div className="relative ml-auto">
          <IconSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${dataset.rowNoun}…`}
            aria-label={`Search ${dataset.rowNoun}`}
            data-testid="table-search"
            className="h-[30px] w-[210px] rounded-[7px] border border-line bg-surface pl-8 pr-2 text-[12.5px] placeholder:text-faint focus:border-line-strong focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5" data-testid="export-buttons">
          <button type="button" className="btn" onClick={() => onExport('csv', visible, filterNote)} title="Export audit report as CSV" data-testid="export-csv">
            <IconDownload /> CSV
          </button>
          <button type="button" className="btn" onClick={() => onExport('md', visible, filterNote)} title="Export audit report as Markdown" data-testid="export-md">
            <IconDownload /> Markdown
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-2">
        <button
          type="button"
          onClick={() => onCategory(null)}
          aria-pressed={category === null}
          className={`rounded-full border px-2.5 py-[3px] text-[11.5px] font-medium ${
            category === null ? 'border-line-strong bg-raised text-ink' : 'border-line text-muted hover:text-ink'
          }`}
        >
          All
        </button>
        {categories.map(([c, n]) => (
          <button
            key={c}
            type="button"
            onClick={() => onCategory(category === c ? null : c)}
            aria-pressed={category === c}
            data-testid="category-chip"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[11.5px] font-medium ${
              category === c ? 'border-line-strong bg-raised text-ink' : 'border-line text-muted hover:text-ink'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: colorFor(c) }} />
            {c}
            <span className="font-mono text-faint tabular-nums">{n}</span>
            {category === c && <IconX width={11} height={11} />}
          </button>
        ))}
        {quiet.length > 0 && quietCount > 0 && (
          <label className="ml-auto flex cursor-pointer select-none items-center gap-1.5 text-[11.5px] text-muted">
            <input type="checkbox" checked={showQuiet} onChange={(e) => setShowQuiet(e.target.checked)} className="accent-[var(--accent)]" />
            Include {quiet.join(', ').toLowerCase()} ({quietCount.toLocaleString('en-US')})
          </label>
        )}
      </div>

      <div className="scroll-thin max-h-[560px] min-h-[220px] overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr>
              {columns.map((c) => {
                const active = sort.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    style={c.width ? { width: c.width } : undefined}
                    className={`border-b border-line px-3 py-0 font-medium text-muted ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className={`inline-flex h-8 items-center gap-1 whitespace-nowrap text-[11.5px] hover:text-ink ${active ? 'text-ink' : ''}`}
                    >
                      {c.label}
                      <IconSort
                        width={11}
                        height={11}
                        className={`${active ? 'opacity-100' : 'opacity-0'} ${active && sort.dir === 'asc' ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, limit).map((r, i) => {
              const id = String(r[dataset.idColumn] ?? i);
              return (
                <tr
                  key={`${id}-${i}`}
                  onClick={() => onOpen(r)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpen(r);
                    }
                  }}
                  tabIndex={0}
                  data-testid="table-row"
                  className={`cursor-pointer border-b border-line/70 last:border-b-0 hover:bg-raised ${selectedId === id ? 'bg-raised' : ''}`}
                >
                  {columns.map((c) => {
                    const v = r[c.key];
                    const n = c.format === 'signed' ? toNumber(v) : null;
                    return (
                      <td
                        key={c.key}
                        className={`h-[34px] max-w-[300px] truncate whitespace-nowrap px-3 ${c.align === 'right' ? 'text-right' : ''} ${
                          c.format && c.format !== 'text' ? 'font-mono text-[12px] tabular-nums' : ''
                        } ${n !== null && n !== 0 ? (n > 0 ? 'text-warn' : 'text-danger') : ''} ${isNil(v) ? 'text-faint' : ''}`}
                        title={c.badge || isNil(v) ? undefined : String(v)}
                      >
                        {c.badge && !isNil(v) ? <CategoryBadge value={String(v)} /> : formatValue(v, c.format)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {visible.length === 0 && (
          <div className="px-4 py-12 text-center text-[12.5px] text-muted">
            No {dataset.rowNoun} match the current filters.
          </div>
        )}
        {visible.length > limit && (
          <div className="border-t border-line px-4 py-2.5 text-center">
            <button type="button" className="btn" onClick={() => setLimit((l) => l + PAGE * 2)}>
              Show more ({(visible.length - limit).toLocaleString('en-US')} remaining)
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
