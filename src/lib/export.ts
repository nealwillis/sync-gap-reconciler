import type { Analysis, SqlSet } from './analysis';
import type { DatasetDef } from './datasets';
import type { Row, TableInfo } from './duckdb';
import { formatValue } from './format';

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function rowsToCsv(rows: Row[], columns: string[]): string {
  return [columns.join(','), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}

const mdCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function mdTable(headers: string[], rows: string[][]): string {
  return [
    `| ${headers.map(mdCell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`),
  ].join('\n');
}

export interface ReportInput {
  dataset: DatasetDef;
  analysis: Analysis;
  sql: SqlSet;
  sources: TableInfo[];
  /** Rows currently visible in the table (after filters and sort). */
  rows: Row[];
  filterNote: string;
}

export function buildMarkdownReport({ dataset, analysis, sql, sources, rows, filterNote }: ReportInput): string {
  const top = rows.slice(0, 50);
  const parts: string[] = [
    `# Audit report: ${dataset.title}`,
    '',
    `- Generated: ${analysis.ranAt.toISOString()}`,
    `- Engine: DuckDB-WASM, executed locally in the browser`,
    `- Data: ${dataset.sample ? 'built-in SAMPLE data (synthetic)' : 'user-uploaded files'}`,
    `- Sources: ${sources.map((s) => `\`${s.table}\` (${s.rowCount.toLocaleString('en-US')} rows)`).join(', ')}`,
    '',
    '## Headline numbers',
    '',
    mdTable(
      ['Metric', 'Value', 'Note'],
      analysis.kpis.map((k) => [
        k.label,
        k.text ? `${k.text} (${formatValue(k.value, k.format)})` : formatValue(k.value, k.format),
        k.hint,
      ]),
    ),
    '',
    `## ${dataset.chartTitle}`,
    '',
    mdTable(
      ['Category', dataset.amountLabel, dataset.countLabel],
      analysis.breakdown.map((b) => [b.category, formatValue(b.amount, 'usd2'), formatValue(b.count, 'int')]),
    ),
    '',
    `## ${dataset.tableTitle}`,
    '',
    `${rows.length.toLocaleString('en-US')} ${dataset.rowNoun} in scope${filterNote ? ` (${filterNote})` : ''}. ` +
      (rows.length > top.length ? `Showing the first ${top.length}; the CSV export has all of them.` : ''),
    '',
    mdTable(
      dataset.columns.map((c) => c.label),
      top.map((r) => dataset.columns.map((c) => formatValue(r[c.key], c.format))),
    ),
    '',
    '## SQL',
    '',
    'Detail query (materialised as `result`):',
    '',
    '```sql',
    sql.detail.trim(),
    '```',
    '',
    'KPI query:',
    '',
    '```sql',
    sql.kpi.trim(),
    '```',
    '',
    'Breakdown query:',
    '',
    '```sql',
    sql.breakdown.trim(),
    '```',
    '',
  ];
  return parts.join('\n');
}

export function download(fileName: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
