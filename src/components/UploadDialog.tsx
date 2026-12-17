import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  buildCustomRecon,
  buildCustomWorkflow,
  guessAmount,
  guessDuration,
  guessKey,
  guessRate,
  guessTask,
  guessTool,
} from '../lib/custom';
import type { DatasetDef } from '../lib/datasets';
import { loadCsv, type TableInfo } from '../lib/duckdb';
import { IconUpload, IconX } from './icons';

interface Staged {
  name: string;
  text: string;
  info: TableInfo;
}

interface Props {
  initialFiles: File[];
  onClose: () => void;
  onRun: (dataset: DatasetDef) => void;
}

type Mode = 'reconcile' | 'workflow';

const looksLikeActivityLog = (info: TableInfo) =>
  info.columns.some((c) => /task|subject|activity/i.test(c.name)) && info.columns.some((c) => /dur|min/i.test(c.name));

export function UploadDialog({ initialFiles, onClose, onRun }: Props) {
  const [mode, setMode] = useState<Mode>('reconcile');
  const [a, setA] = useState<Staged | null>(null);
  const [b, setB] = useState<Staged | null>(null);
  const [log, setLog] = useState<Staged | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState({ aKey: '', aAmount: '', bKey: '', bAmount: '', task: '', duration: '', rate: '', tool: '' });
  const [defaultRate, setDefaultRate] = useState(50);
  const [windowWeeks, setWindowWeeks] = useState(2);
  const seeded = useRef(false);

  const stage = useCallback(async (file: File, slot: 'a' | 'b' | 'log') => {
    const text = await file.text();
    const info = await loadCsv(`staging_${slot}`, text);
    if (!info.columns.length || !info.rowCount) throw new Error(`${file.name} has no rows that DuckDB could read as CSV.`);
    const staged = { name: file.name, text, info };
    if (slot === 'a') {
      setA(staged);
      setMap((m) => ({ ...m, aKey: guessKey(info), aAmount: guessAmount(info) }));
    } else if (slot === 'b') {
      setB(staged);
      setMap((m) => ({ ...m, bKey: guessKey(info), bAmount: guessAmount(info) }));
    } else {
      setLog(staged);
      setMap((m) => ({ ...m, task: guessTask(info), duration: guessDuration(info), rate: guessRate(info), tool: guessTool(info) }));
    }
    return info;
  }, []);

  const addFiles = useCallback(
    async (files: File[], preferred?: 'a' | 'b' | 'log') => {
      const csvs = files.filter((f) => /\.(csv|tsv|txt)$/i.test(f.name) || f.type.includes('csv') || f.type.startsWith('text/'));
      if (!csvs.length) {
        setError('Please drop CSV files.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        if (preferred) {
          await stage(csvs[0], preferred);
        } else if (csvs.length >= 2) {
          setMode('reconcile');
          await stage(csvs[0], 'a');
          await stage(csvs[1], 'b');
        } else {
          // A single file: sniff it to decide which analysis it belongs to.
          const info = await stage(csvs[0], 'log');
          if (looksLikeActivityLog(info)) {
            setMode('workflow');
          } else {
            setLog(null);
            setMode('reconcile');
            await stage(csvs[0], 'a');
          }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [stage],
  );

  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    if (initialFiles.length) void addFiles(initialFiles);
  }, [initialFiles, addFiles]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ready = mode === 'reconcile' ? Boolean(a && b && map.aKey && map.aAmount && map.bKey && map.bAmount) : Boolean(log && map.task && map.duration);

  const run = () => {
    if (mode === 'reconcile' && a && b) {
      onRun(buildCustomRecon({ aName: a.name, bName: b.name, aKey: map.aKey, aAmount: map.aAmount, bKey: map.bKey, bAmount: map.bAmount }, { a: a.text, b: b.text }));
    } else if (mode === 'workflow' && log) {
      onRun(
        buildCustomWorkflow(
          { fileName: log.name, task: map.task, duration: map.duration, rate: map.rate, tool: map.tool, defaultRate: defaultRate || 50, windowWeeks: windowWeeks || 2 },
          log.text,
        ),
      );
    }
  };

  const select = (label: string, key: keyof typeof map, info: TableInfo, optional?: string) => (
    <label className="block min-w-0 text-[11.5px] text-muted">
      {label}
      <select
        value={map[key]}
        onChange={(e) => setMap((m) => ({ ...m, [key]: e.target.value }))}
        className="mt-1 block h-[30px] w-full rounded-[7px] border border-line bg-surface px-2 font-mono text-[12px] text-ink"
      >
        {optional !== undefined && <option value="">{optional}</option>}
        {info.columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name} ({c.type.toLowerCase()})
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[8vh]" role="dialog" aria-modal="true" aria-label="Upload CSV files" data-testid="upload-dialog">
      <button type="button" className="fixed inset-0 cursor-default bg-black/50" onClick={onClose} aria-label="Close upload dialog" tabIndex={-1} />
      <div className="card relative w-full max-w-[640px] shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <div>
            <h2 className="text-[14px] font-semibold">Analyse your own CSVs</h2>
            <p className="text-[12px] text-muted">Parsed by DuckDB inside this tab. Nothing is uploaded anywhere.</p>
          </div>
          <button type="button" className="btn !px-2" onClick={onClose} aria-label="Close">
            <IconX />
          </button>
        </header>

        <div className="space-y-4 px-5 py-4">
          <div className="flex rounded-lg border border-line p-0.5 text-[12.5px]" role="group" aria-label="Analysis type">
            {(
              [
                ['reconcile', 'Reconcile two files'],
                ['workflow', 'Activity log cost finder'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`flex-1 rounded-md py-1.5 font-medium ${mode === m ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'reconcile' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['a', 'Source A (system of origin)', a],
                  ['b', 'Source B (system of record)', b],
                ] as const
              ).map(([slot, title, staged]) => (
                <div key={slot} className="min-w-0 space-y-2">
                  <DropSlot title={title} staged={staged} onFiles={(f) => void addFiles(f, slot)} />
                  {staged && (
                    <div className="grid grid-cols-2 gap-2">
                      {select('Join key', slot === 'a' ? 'aKey' : 'bKey', staged.info)}
                      {select('Amount', slot === 'a' ? 'aAmount' : 'bAmount', staged.info)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              <DropSlot title="Activity log (one row per logged task)" staged={log} onFiles={(f) => void addFiles(f, 'log')} />
              {log && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {select('Task text', 'task', log.info)}
                  {select('Duration (minutes)', 'duration', log.info)}
                  {select('Hourly rate', 'rate', log.info, 'Use default rate')}
                  {select('Tool / category', 'tool', log.info, 'None')}
                  <label className="block text-[11.5px] text-muted">
                    Default $/hour
                    <input
                      type="number"
                      min={1}
                      value={defaultRate}
                      onChange={(e) => setDefaultRate(Number(e.target.value))}
                      className="mt-1 block h-[30px] w-full rounded-[7px] border border-line bg-surface px-2 font-mono text-[12px] text-ink"
                    />
                  </label>
                  <label className="block text-[11.5px] text-muted">
                    Weeks the log covers
                    <input
                      type="number"
                      min={0.2}
                      step={0.2}
                      value={windowWeeks}
                      onChange={(e) => setWindowWeeks(Number(e.target.value))}
                      className="mt-1 block h-[30px] w-full rounded-[7px] border border-line bg-surface px-2 font-mono text-[12px] text-ink"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-danger-soft px-3 py-2 font-mono text-[11.5px] text-danger" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <span className="text-[11.5px] text-muted">{busy ? 'Reading file…' : 'Column mapping is auto-detected; adjust if needed.'}</span>
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={run} data-testid="upload-run">
              Run analysis
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function DropSlot({ title, staged, onFiles }: { title: string; staged: Staged | null; onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onFiles([...e.dataTransfer.files]);
  };
  return (
    <div>
      <div className="label mb-1">{title}</div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex h-[68px] w-full items-center gap-3 rounded-lg border border-dashed px-3 text-left transition-colors ${
          over ? 'border-accent bg-accent-soft' : staged ? 'border-line-strong bg-raised' : 'border-line-strong hover:bg-raised'
        }`}
      >
        <IconUpload className={staged ? 'text-accent' : 'text-muted'} />
        {staged ? (
          <span className="min-w-0">
            <span className="block truncate font-mono text-[12px] font-medium">{staged.name}</span>
            <span className="block text-[11.5px] text-muted">
              {staged.info.rowCount.toLocaleString('en-US')} rows · {staged.info.columns.length} columns · click to replace
            </span>
          </span>
        ) : (
          <span className="text-[12px] text-muted">Drop a CSV here or click to browse</span>
        )}
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,.tsv,.txt,text/csv"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles([...e.target.files]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
