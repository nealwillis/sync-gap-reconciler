import { useCallback, useEffect, useRef, useState } from 'react';
import { BreakdownChart } from './components/BreakdownChart';
import { DataTable } from './components/DataTable';
import { DatasetPicker } from './components/DatasetPicker';
import { DetailDrawer } from './components/DetailDrawer';
import { IconGithub, IconMoon, IconSun } from './components/icons';
import { KpiCards } from './components/KpiCards';
import { SqlPanel } from './components/SqlPanel';
import { UploadDialog } from './components/UploadDialog';
import { runAnalysis, type Analysis, type SqlSet } from './lib/analysis';
import { PRESET_RECON, type DatasetDef } from './lib/datasets';
import { getEngine, loadCsv, type Row, type TableInfo } from './lib/duckdb';
import { buildMarkdownReport, download, rowsToCsv } from './lib/export';

const REPO_URL = 'https://github.com/nealwillis/sync-gap-reconciler';

const sqlOf = (d: DatasetDef): SqlSet => ({ detail: d.detailSql, kpi: d.kpiSql, breakdown: d.breakdownSql });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Phase = 'booting' | 'loading' | 'running' | 'ready';

export default function App() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [engineVersion, setEngineVersion] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('booting');
  const [fatal, setFatal] = useState<string | null>(null);

  const [dataset, setDataset] = useState<DatasetDef>(PRESET_RECON);
  const [sources, setSources] = useState<TableInfo[]>([]);
  const [sql, setSql] = useState<SqlSet>(sqlOf(PRESET_RECON));
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);

  const [category, setCategory] = useState<string | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null);
  const ticket = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('sgr-theme', dark ? 'dark' : 'light');
    } catch {
      /* private mode: theme just will not persist */
    }
  }, [dark]);

  /** Load a dataset's CSVs into DuckDB, then run its three queries. */
  const activate = useCallback(async (def: DatasetDef) => {
    const mine = ++ticket.current;
    setFatal(null);
    setSqlError(null);
    setSelected(null);
    setCategory(null);
    setDataset(def);
    setSql(sqlOf(def));
    setAnalysis(null);
    setSources([]);
    try {
      const engine = await getEngine();
      if (mine !== ticket.current) return;
      setEngineVersion(engine.version);
      setPhase('loading');
      const infos: TableInfo[] = [];
      for (const s of def.sources) {
        let text = s.text;
        if (text === undefined) {
          const res = await fetch(s.url!);
          if (!res.ok) throw new Error(`Could not fetch ${s.fileName} (HTTP ${res.status})`);
          text = await res.text();
        }
        infos.push(await loadCsv(s.table, text));
      }
      if (mine !== ticket.current) return;
      setSources(infos);
      setPhase('running');
      const result = await runAnalysis(sqlOf(def));
      if (mine !== ticket.current) return;
      setAnalysis(result);
      setPhase('ready');
    } catch (e) {
      if (mine !== ticket.current) return;
      setFatal(message(e));
      setPhase('ready');
    }
  }, []);

  useEffect(() => {
    void activate(PRESET_RECON);
  }, [activate]);

  const rerun = useCallback(
    async (next: SqlSet) => {
      const mine = ++ticket.current;
      setPhase('running');
      setSqlError(null);
      try {
        const result = await runAnalysis(next);
        if (mine !== ticket.current) return;
        setAnalysis(result);
        setSelected(null);
        setCategory(null);
      } catch (e) {
        if (mine === ticket.current) setSqlError(message(e));
      } finally {
        if (mine === ticket.current) setPhase('ready');
      }
    },
    [],
  );

  const onExport = useCallback(
    (kind: 'csv' | 'md', rows: Row[], filterNote: string) => {
      if (!analysis) return;
      const stamp = new Date().toISOString().slice(0, 10);
      const base = `audit-report-${dataset.id.replace(/-\d+$/, '')}-${stamp}`;
      if (kind === 'csv') {
        download(`${base}.csv`, rowsToCsv(rows, analysis.columns), 'text/csv');
      } else {
        download(`${base}.md`, buildMarkdownReport({ dataset, analysis, sql, sources, rows, filterNote }), 'text/markdown');
      }
    },
    [analysis, dataset, sql, sources],
  );

  const busy = phase !== 'ready';
  const statusText =
    phase === 'booting' ? 'Booting DuckDB-WASM…' : phase === 'loading' ? 'Loading CSVs…' : phase === 'running' ? 'Running SQL…' : fatal ? 'Error' : `DuckDB ${engineVersion ?? ''} · in-browser`;

  return (
    <div className="mx-auto flex min-h-screen max-w-[1480px] flex-col px-5 pb-10">
      <header className="flex h-14 items-center gap-3">
        <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--ink)" />
          <path d="M7 11h10M7 16h18M7 21h13" stroke="var(--bg)" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="23" cy="11" r="2.4" fill="#f59e0b" />
        </svg>
        <div className="min-w-0">
          <h1 className="text-[15px] font-semibold leading-tight tracking-tight">Sync Gap Reconciler</h1>
          <p className="hidden text-[11.5px] leading-tight text-muted sm:block">SQL reconciliation and cost-gap finder that runs entirely in your browser</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="inline-flex h-[30px] items-center gap-2 rounded-[7px] border border-line bg-surface px-2.5 font-mono text-[11.5px] text-muted" role="status" data-testid="engine-status" data-phase={phase}>
            <span className={`h-1.5 w-1.5 rounded-full ${fatal ? 'bg-danger' : busy ? 'pulse bg-warn' : 'bg-accent'}`} />
            {statusText}
          </span>
          <a className="btn !px-2" href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source on GitHub" title="Source on GitHub">
            <IconGithub />
          </a>
          <button type="button" className="btn !px-2" onClick={() => setDark((d) => !d)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} data-testid="theme-toggle">
            {dark ? <IconSun /> : <IconMoon />}
          </button>
        </div>
      </header>

      <main className="flex flex-col gap-3">
        <DatasetPicker active={dataset} sources={sources} busy={busy} onPick={(d) => void activate(d)} onUpload={(files) => setUploadFiles(files)} />

        {fatal && (
          <div className="card border-danger/50 px-4 py-3 text-[12.5px]" role="alert" data-testid="fatal-error">
            <div className="font-semibold text-danger">Could not load this dataset</div>
            <pre className="mt-1 whitespace-pre-wrap font-mono text-[11.5px] text-muted">{fatal}</pre>
          </div>
        )}

        <KpiCards kpis={analysis?.kpis ?? []} loading={busy} />

        <SqlPanel
          sql={sql}
          defaults={sqlOf(dataset)}
          onChange={setSql}
          onRun={() => void rerun(sql)}
          onReset={() => {
            const d = sqlOf(dataset);
            setSql(d);
            void rerun(d);
          }}
          running={busy}
          error={sqlError}
          lastMs={analysis?.ms ?? null}
          sources={sources}
          resultColumns={analysis?.columns ?? []}
        />

        <div className="grid items-start gap-3 lg:grid-cols-[340px_minmax(0,1fr)]">
          <BreakdownChart
            title={dataset.chartTitle}
            amountLabel={dataset.amountLabel}
            countLabel={dataset.countLabel}
            data={analysis?.breakdown ?? []}
            active={category}
            onSelect={setCategory}
          />
          <DataTable
            dataset={dataset}
            rows={analysis?.rows ?? []}
            resultColumns={analysis?.columns ?? []}
            category={category}
            onCategory={setCategory}
            onOpen={setSelected}
            onExport={onExport}
            selectedId={selected ? String(selected[dataset.idColumn] ?? '') : null}
          />
        </div>
      </main>

      <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-faint">
        <span>Presets use synthetic sample data. Uploaded files are processed locally and never leave this tab.</span>
        <span className="font-mono">Vite · React · TypeScript · Tailwind · DuckDB-WASM</span>
      </footer>

      {selected && <DetailDrawer dataset={dataset} row={selected} onClose={() => setSelected(null)} />}
      {uploadFiles && (
        <UploadDialog
          initialFiles={uploadFiles}
          onClose={() => setUploadFiles(null)}
          onRun={(d) => {
            setUploadFiles(null);
            void activate(d);
          }}
        />
      )}
    </div>
  );
}
