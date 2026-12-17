import { exec, query, type Row } from './duckdb';
import { toNumber, type Format } from './format';

export interface SqlSet {
  detail: string;
  kpi: string;
  breakdown: string;
}

export interface Kpi {
  label: string;
  value: number | null;
  text: string | null;
  format: Format;
  hint: string;
}

export interface BreakdownRow {
  category: string;
  amount: number;
  count: number;
}

export interface Analysis {
  rows: Row[];
  columns: string[];
  kpis: Kpi[];
  breakdown: BreakdownRow[];
  ms: number;
  ranAt: Date;
}

const clean = (sql: string) => sql.trim().replace(/;+\s*$/, '');

/**
 * Runs the three queries in order. The detail query is materialised as the
 * `result` table so the KPI and breakdown queries (and the visitor) can read it.
 */
export async function runAnalysis(sql: SqlSet): Promise<Analysis> {
  const started = performance.now();
  if (!clean(sql.detail)) throw new Error('The detail query is empty.');
  await exec(`CREATE OR REPLACE TABLE result AS\n${clean(sql.detail)}\n`);
  const detail = await query('SELECT * FROM result');
  const kpi = await query(clean(sql.kpi));
  const breakdown = await query(clean(sql.breakdown));

  return {
    rows: detail.rows,
    columns: detail.columns.map((c) => c.name),
    kpis: kpi.rows.map((r) => ({
      label: String(r.label ?? ''),
      value: toNumber(r.value),
      text: r.text === null || r.text === undefined ? null : String(r.text),
      format: (String(r.format ?? 'num') as Format) || 'num',
      hint: String(r.hint ?? ''),
    })),
    breakdown: breakdown.rows.map((r) => ({
      category: String(r.category ?? '—'),
      amount: toNumber(r.amount) ?? 0,
      count: toNumber(r.row_count) ?? 0,
    })),
    ms: performance.now() - started,
    ranAt: new Date(),
  };
}
