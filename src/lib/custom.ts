// Builds dataset definitions for uploaded CSVs from a column mapping.
// The generated SQL is ordinary DuckDB SQL and stays fully editable in the UI.

import type { DatasetDef } from './datasets';
import { RECON_NOTES, WORKFLOW_COLUMNS, WORKFLOW_FACTS, workflowKeyExpr, workflowNameExpr } from './datasets';
import { quoteIdent, quoteLiteral, type TableInfo } from './duckdb';

const NUMERIC = /INT|DOUBLE|DECIMAL|FLOAT|REAL|NUMERIC/i;

export function guessColumn(info: TableInfo, patterns: RegExp[], numeric?: boolean): string {
  const pool = info.columns.filter((c) => (numeric === undefined ? true : NUMERIC.test(c.type) === numeric));
  for (const p of patterns) {
    const hit = pool.find((c) => p.test(c.name));
    if (hit) return hit.name;
  }
  return pool[0]?.name ?? info.columns[0]?.name ?? '';
}

export const guessKey = (info: TableInfo) =>
  guessColumn(info, [/txn|transaction/i, /order/i, /invoice/i, /(^|_)id$/i, /ref|key|number/i, /id/i]);
export const guessAmount = (info: TableInfo) =>
  guessColumn(info, [/^total$/i, /total/i, /amount/i, /net/i, /gross/i, /value|price|sum/i], true);

/** Tolerant numeric cast: accepts 1234.5, "1,234.50" and "$1,234.50". */
const amountExpr = (col: string) =>
  `TRY_CAST(replace(replace(CAST(${quoteIdent(col)} AS VARCHAR), '$', ''), ',', '') AS DOUBLE)`;

export interface ReconMapping {
  aName: string;
  bName: string;
  aKey: string;
  aAmount: string;
  bKey: string;
  bAmount: string;
}

export function buildCustomRecon(m: ReconMapping, texts: { a: string; b: string }): DatasetDef {
  const detailSql = `-- Custom reconciliation: one row per key, classified by root cause.
-- Tables: source_a (${m.aName}), source_b (${m.bName}).
WITH a AS (
  SELECT
    CAST(${quoteIdent(m.aKey)} AS VARCHAR)   AS record_id,
    count(*)                                 AS a_rows,
    round(sum(${amountExpr(m.aAmount)}), 2)  AS a_amount
  FROM source_a
  GROUP BY 1
),
b AS (
  SELECT
    CAST(${quoteIdent(m.bKey)} AS VARCHAR)   AS record_id,
    count(*)                                 AS b_rows,
    round(sum(${amountExpr(m.bAmount)}), 2)  AS b_amount
  FROM source_b
  GROUP BY 1
),
joined AS (
  SELECT
    coalesce(a.record_id, b.record_id) AS record_id,
    coalesce(a.a_rows, 0)              AS a_rows,
    coalesce(b.b_rows, 0)              AS b_rows,
    a.a_amount,
    b.b_amount,
    round(coalesce(b.b_amount, 0) - coalesce(a.a_amount, 0), 2) AS variance
  FROM a
  FULL OUTER JOIN b ON b.record_id = a.record_id
)
SELECT
  record_id,
  CASE
    WHEN b_rows = 0                                   THEN 'Missing in B'
    WHEN a_rows = 0                                   THEN 'Missing in A'
    WHEN a_rows > 1 OR b_rows > 1                     THEN 'Duplicate key'
    WHEN abs(variance) >= 0.005 AND abs(variance) <= 1 THEN 'Rounding drift'
    WHEN abs(variance) > 1                            THEN 'Amount mismatch'
    ELSE 'Matched'
  END            AS root_cause,
  a_amount,
  b_amount,
  a_rows,
  b_rows,
  variance,          -- signed: positive = B is higher than A
  abs(variance)  AS discrepancy
FROM joined
ORDER BY discrepancy DESC, record_id`;

  const kpiSql = `-- KPI cards. Reads the materialised result table.
SELECT 1 AS ord, 'Gross discrepancy' AS label,
       sum(discrepancy) AS value, NULL::VARCHAR AS text, 'usd' AS format,
       'sum of absolute differences' AS hint
FROM result
UNION ALL
SELECT 2, 'Mismatched rows',
       count(*) FILTER (WHERE root_cause <> 'Matched'), NULL, 'int',
       'of ' || count(*) || ' keys compared'
FROM result
UNION ALL
SELECT 3, 'Match rate',
       count(*) FILTER (WHERE root_cause = 'Matched') / count(*)::DOUBLE, NULL, 'pct',
       count(*) FILTER (WHERE root_cause = 'Matched') || ' keys tie out to the cent'
FROM result
UNION ALL
SELECT 4, 'Top root cause', amount, root_cause, 'usd', n || ' rows, largest dollar impact'
FROM (
  SELECT root_cause, sum(discrepancy) AS amount, count(*) AS n
  FROM result WHERE root_cause <> 'Matched'
  GROUP BY 1 ORDER BY amount DESC LIMIT 1
)
ORDER BY ord`;

  const breakdownSql = `-- Root-cause breakdown chart.
SELECT root_cause AS category, round(sum(discrepancy), 2) AS amount, count(*) AS row_count
FROM result
WHERE root_cause <> 'Matched'
GROUP BY 1
ORDER BY amount DESC`;

  return {
    id: `custom-recon-${Date.now()}`,
    mode: 'reconcile',
    title: `${m.aName} vs. ${m.bName}`,
    short: 'Custom reconciliation',
    blurb: 'Your uploaded files, reconciled locally in this browser tab.',
    sample: false,
    sources: [
      { table: 'source_a', label: 'Source A', fileName: m.aName, text: texts.a },
      { table: 'source_b', label: 'Source B', fileName: m.bName, text: texts.b },
    ],
    detailSql,
    kpiSql,
    breakdownSql,
    idColumn: 'record_id',
    categoryColumn: 'root_cause',
    quietCategories: ['Matched'],
    columns: [
      { key: 'record_id', label: 'Key', format: 'mono' },
      { key: 'root_cause', label: 'Root cause', badge: true },
      { key: 'a_amount', label: 'A amount', format: 'usd2', align: 'right' },
      { key: 'b_amount', label: 'B amount', format: 'usd2', align: 'right' },
      { key: 'a_rows', label: 'A rows', format: 'int', align: 'right' },
      { key: 'b_rows', label: 'B rows', format: 'int', align: 'right' },
      { key: 'variance', label: 'Variance', format: 'signed', align: 'right' },
    ],
    facts: [
      { key: 'a_amount', label: 'A amount', format: 'usd2' },
      { key: 'b_amount', label: 'B amount', format: 'usd2' },
      { key: 'variance', label: 'Variance (B − A)', format: 'signed' },
    ],
    defaultSort: { key: 'discrepancy', dir: 'desc' },
    chartTitle: 'Root-cause breakdown',
    amountLabel: 'Discrepancy $',
    countLabel: 'Rows',
    tableTitle: 'Anomalies',
    rowNoun: 'keys',
    drawer: {
      kind: 'diff',
      leftTitle: `A · ${m.aName}`,
      rightTitle: `B · ${m.bName}`,
      leftSql: (id) => `SELECT * FROM source_a WHERE CAST(${quoteIdent(m.aKey)} AS VARCHAR) = ${quoteLiteral(id)}`,
      rightSql: (id) => `SELECT * FROM source_b WHERE CAST(${quoteIdent(m.bKey)} AS VARCHAR) = ${quoteLiteral(id)}`,
    },
    notes: RECON_NOTES,
  };
}

export interface WorkflowMapping {
  fileName: string;
  task: string;
  duration: string;
  /** Column name, or '' to use `defaultRate`. */
  rate: string;
  /** Column name, or '' for a single "All work" bucket. */
  tool: string;
  defaultRate: number;
  windowWeeks: number;
}

export const guessTask = (info: TableInfo) =>
  guessColumn(info, [/task/i, /subject|title/i, /desc|summary|activity|name/i], false);
export const guessDuration = (info: TableInfo) => guessColumn(info, [/dur/i, /min/i, /time|spent|elapsed/i], true);
export const guessRate = (info: TableInfo) => info.columns.find((c) => /rate|hourly/i.test(c.name))?.name ?? '';
export const guessTool = (info: TableInfo) =>
  info.columns.find((c) => /tool|app|channel|category|type|source/i.test(c.name))?.name ?? '';

export function buildCustomWorkflow(m: WorkflowMapping, text: string): DatasetDef {
  const perYear = Math.round((52 / Math.max(m.windowWeeks, 0.1)) * 100) / 100;
  const rate = m.rate ? `coalesce(${amountExpr(m.rate)}, ${m.defaultRate})` : String(m.defaultRate);
  const tool = m.tool ? `coalesce(CAST(${quoteIdent(m.tool)} AS VARCHAR), 'Unlabelled')` : `'All work'`;
  const task = `CAST(${quoteIdent(m.task)} AS VARCHAR)`;

  const detailSql = `-- Cluster repetitive tasks, annualise their cost, rank automation candidates.
-- Table: custom_log (${m.fileName}). Window = ${m.windowWeeks} week(s), so one year = ${perYear} windows.
WITH normalized AS (
  SELECT
    ${task}  AS task_text,
    ${tool}  AS tool,
    ${amountExpr(m.duration)}  AS duration_min,
    ${rate}  AS hourly_rate,
    ${workflowNameExpr(task)} AS clean_task
  FROM custom_log
),
clusters AS (
  SELECT
    lower(clean_task)                       AS workflow_key,  -- the cluster fingerprint
    mode(clean_task)                        AS workflow,      -- most common spelling
    mode(tool)                              AS tool,
    count(*)                                AS occurrences,
    avg(duration_min)                       AS avg_minutes,
    sum(duration_min) / 60.0                AS window_hours,
    sum(duration_min / 60.0 * hourly_rate)  AS window_cost
  FROM normalized
  WHERE clean_task <> '' AND duration_min IS NOT NULL
  GROUP BY 1
  HAVING count(*) >= 3          -- repetitive = seen 3+ times in the window
),
costed AS (
  SELECT
    *,
    window_hours * ${perYear}        AS annual_hours,
    window_cost  * ${perYear}        AS annual_cost,
    0.60                             AS automatable_pct,   -- adjust to taste
    CASE WHEN avg_minutes > 30 THEN 24 ELSE 12 END AS build_hours
  FROM clusters
)
SELECT
  row_number() OVER (ORDER BY (annual_cost * automatable_pct - build_hours * 120) / (build_hours * 120) DESC) AS roi_rank,
  workflow,
  tool,
  occurrences,
  round(avg_minutes, 1)                       AS avg_minutes,
  round(annual_hours)                         AS annual_hours,
  round(annual_cost)                          AS annual_cost,
  automatable_pct,
  round(annual_cost * automatable_pct)        AS annual_savings,
  build_hours,
  build_hours * 120                           AS build_cost,   -- $120/h blended build rate
  CASE WHEN build_hours <= 12 THEN 'Low' ELSE 'Medium' END AS effort,
  round((annual_cost * automatable_pct - build_hours * 120) / (build_hours * 120), 1) AS roi_multiple,
  round(build_hours * 120 / nullif(annual_cost * automatable_pct / 12, 0), 1)         AS payback_months,
  workflow_key
FROM costed
ORDER BY roi_rank`;

  const kpiSql = `-- KPI cards. Reads the materialised result table.
SELECT 1 AS ord, 'Annual busywork cost' AS label,
       sum(annual_cost) AS value, NULL::VARCHAR AS text, 'usd' AS format,
       count(*) || ' repetitive workflows detected' AS hint
FROM result
UNION ALL
SELECT 2, 'Annualized hours', sum(annual_hours), NULL, 'int',
       'about ' || round(sum(annual_hours) / 2080, 1) || ' full-time roles'
FROM result
UNION ALL
SELECT 3, 'Top annual busywork cost', annual_cost, workflow, 'usd',
       CAST(annual_hours AS BIGINT) || ' h/yr, ' || occurrences || ' runs in window'
FROM (SELECT * FROM result ORDER BY annual_cost DESC LIMIT 1)
UNION ALL
SELECT 4, 'Best automation ROI', roi_multiple, workflow, 'x',
       effort || ' effort, pays back in ' || payback_months || ' mo'
FROM (SELECT * FROM result ORDER BY roi_rank LIMIT 1)
ORDER BY ord`;

  const breakdownSql = `-- Annual busywork cost by tool.
SELECT tool AS category, sum(annual_cost) AS amount, count(*) AS row_count
FROM result
GROUP BY 1
ORDER BY amount DESC`;

  return {
    id: `custom-workflow-${Date.now()}`,
    mode: 'workflow',
    title: `Busywork finder · ${m.fileName}`,
    short: 'Custom activity log',
    blurb: 'Your uploaded activity log, analysed locally in this browser tab.',
    sample: false,
    sources: [{ table: 'custom_log', label: 'Activity log', fileName: m.fileName, text }],
    detailSql,
    kpiSql,
    breakdownSql,
    idColumn: 'workflow',
    categoryColumn: 'tool',
    quietCategories: [],
    columns: WORKFLOW_COLUMNS,
    facts: WORKFLOW_FACTS.filter((f) => f.key !== 'people' && f.key !== 'roles'),
    defaultSort: { key: 'roi_rank', dir: 'asc' },
    chartTitle: 'Busywork cost by tool',
    amountLabel: 'Cost / yr',
    countLabel: 'Workflows',
    tableTitle: 'Automation candidates',
    rowNoun: 'workflows',
    drawer: {
      kind: 'samples',
      title: 'Logged occurrences in this cluster',
      sql: (row) => `SELECT ${task} AS task, ${amountExpr(m.duration)} AS duration_min
FROM custom_log
WHERE ${workflowKeyExpr(task)} = ${quoteLiteral(String(row.workflow_key ?? ''))}
LIMIT 200`,
      columns: [
        { key: 'task', label: 'Task as typed' },
        { key: 'duration_min', label: 'Min', format: 'num', align: 'right' },
      ],
    },
    notes: {},
  };
}
