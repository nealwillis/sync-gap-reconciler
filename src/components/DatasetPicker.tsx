import { useRef, useState, type DragEvent } from 'react';
import { PRESETS, type DatasetDef } from '../lib/datasets';
import type { TableInfo } from '../lib/duckdb';
import { IconUpload } from './icons';

interface Props {
  active: DatasetDef;
  sources: TableInfo[];
  busy: boolean;
  onPick: (dataset: DatasetDef) => void;
  onUpload: (files: File[]) => void;
}

export function DatasetPicker({ active, sources, busy, onPick, onUpload }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const customActive = !active.sample;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onUpload([...e.dataTransfer.files]);
  };

  return (
    <section className="grid gap-3 lg:grid-cols-[1fr_1fr_0.72fr]" aria-label="Choose a dataset">
      {PRESETS.map((p, i) => {
        const isActive = active.id === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onPick(p)}
            disabled={busy && !isActive}
            aria-pressed={isActive}
            data-testid={`preset-${p.id}`}
            className={`card relative min-w-0 px-4 py-3 text-left transition-colors ${
              isActive ? '!border-accent ring-1 ring-accent' : 'hover:border-line-strong'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className={`font-mono text-[11px] font-semibold ${isActive ? 'text-accent' : 'text-faint'}`}>PRESET {String.fromCharCode(65 + i)}</span>
              <span className="rounded border border-warn/50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wider text-warn">Sample data</span>
              {isActive && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />}
            </div>
            <div className="mt-1 text-[14px] font-semibold tracking-tight">{p.title}</div>
            <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{p.blurb}</p>
            <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10.5px] text-muted">
              {p.sources.map((s) => {
                const info = isActive ? sources.find((t) => t.table === s.table) : undefined;
                return (
                  <span key={s.table} className="rounded border border-line bg-raised px-1.5 py-[1px]">
                    {s.fileName}
                    {info ? ` · ${info.rowCount.toLocaleString('en-US')} rows` : ''}
                  </span>
                );
              })}
            </div>
          </button>
        );
      })}

      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        data-testid="upload-card"
        className={`min-w-0 rounded-[10px] border border-dashed px-4 py-3 text-left transition-colors ${
          over ? 'border-accent bg-accent-soft' : customActive ? 'border-accent bg-surface ring-1 ring-accent' : 'border-line-strong hover:bg-surface'
        }`}
      >
        <div className="flex items-center gap-2">
          <IconUpload className={customActive ? 'text-accent' : 'text-muted'} />
          <span className={`font-mono text-[11px] font-semibold ${customActive ? 'text-accent' : 'text-faint'}`}>YOUR DATA</span>
        </div>
        <div className="mt-1 truncate text-[14px] font-semibold tracking-tight">{customActive ? active.title : 'Drop CSV files here'}</div>
        <p className="mt-0.5 text-[12px] leading-snug text-muted">
          {customActive
            ? `${sources.map((s) => `${s.rowCount.toLocaleString('en-US')} rows`).join(' + ')}. Click to load different files.`
            : 'Two files to reconcile, or one activity log. Files never leave this tab.'}
        </p>
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        multiple
        className="hidden"
        data-testid="upload-input"
        onChange={(e) => {
          if (e.target.files?.length) onUpload([...e.target.files]);
          e.target.value = '';
        }}
      />
    </section>
  );
}
