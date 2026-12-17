// Dataset definitions: which CSVs to load, the DuckDB SQL that analyses them,
// and how the UI should present the result.
//
// Every analysis is three plain SQL strings that the visitor can edit:
//   detailSql     -> materialised as the `result` table (one row per record/workflow)
//   kpiSql        -> reads `result`, returns (ord, label, value, text, format, hint)
//   breakdownSql  -> reads `result`, returns (category, amount, row_count)

import type { Format } from './format';
import { quoteLiteral } from './duckdb';

export interface ColumnDef {
  key: string;
  label: string;
  format?: Format;
  align?: 'left' | 'right';
  /** Render as a coloured category badge. */
  badge?: boolean;
  width?: string;
}

export interface SourceDef {
  table: string;
  label: string;
  fileName: string;
  /** URL to fetch (presets) ... */
  url?: string;
  /** ... or raw CSV text (uploads). */
  text?: string;
}

export interface DiffField {
  label: string;
  left?: string;
  right?: string;
  format?: Format;
  /** Highlight when the two sides disagree. */
  compare?: boolean;
}

export interface DiffDrawer {
  kind: 'diff';
  leftTitle: string;
  rightTitle: string;
  leftSql: (id: string) => string;
  rightSql: (id: string) => string;
  /** Omit to pair up same-named columns automatically. */
  fields?: DiffField[];
}

export interface SamplesDrawer {
  kind: 'samples';
  title: string;
  sql: (row: Record<string, unknown>) => string;
  columns: ColumnDef[];
}

export interface DatasetDef {
  id: string;
  mode: 'reconcile' | 'workflow';
  title: string;
  short: string;
  blurb: string;
  sample: boolean;
  sources: SourceDef[];
  detailSql: string;
  kpiSql: string;
  breakdownSql: string;
  idColumn: string;
  categoryColumn: string;
  /** Categories hidden from the table until the visitor opts in. */
  quietCategories: string[];
  columns: ColumnDef[];
  facts: ColumnDef[];
  defaultSort: { key: string; dir: 'asc' | 'desc' };
  chartTitle: string;
  amountLabel: string;
  countLabel: string;
  tableTitle: string;
  rowNoun: string;
  drawer: DiffDrawer | SamplesDrawer;
  notes: Record<string, string>;
}

const DATA = `${import.meta.env.BASE_URL}data/`;

// ============================================================================
// Preset A: POS export vs. back-office ledger
// ============================================================================

const RECON_DETAIL_SQL = String.raw`-- One row per transaction, classified by root cause.
-- Tables: pos (POS export), ledger (back-office GL export).
WITH pos_norm AS (
  SELECT
    txn_id,
    store_id,
    channel,
    status,
    created_at                                AS created_local,
    -- POS stamps store-local time; shift by the store's offset to get UTC.
    created_at - to_minutes(utc_offset_min)   AS created_utc,
    total                                     AS pos_total,
    -- A voided sale should net to zero on the books.
    CASE WHEN status = 'VOIDED' THEN 0 ELSE total END AS pos_expected
  FROM pos
),
ledger_agg AS (
  SELECT
    source_txn_id                                    AS txn_id,
    count(*) FILTER (WHERE entry_type = 'SALE')      AS sale_postings,
    count(*) FILTER (WHERE entry_type = 'REVERSAL')  AS reversals,
    round(sum(total), 2)                             AS ledger_net
  FROM ledger
  GROUP BY 1
),
joined AS (
  SELECT
    coalesce(p.txn_id, l.txn_id)      AS txn_id,
    p.txn_id IS NOT NULL              AS in_pos,
    l.txn_id IS NOT NULL              AS in_ledger,
    p.store_id,
    p.channel,
    p.status                          AS pos_status,
    p.created_local,
    p.created_utc,
    p.pos_total,
    l.ledger_net,
    coalesce(l.sale_postings, 0)      AS ledger_postings,
    round(coalesce(l.ledger_net, 0) - coalesce(p.pos_expected, 0), 2) AS variance
  FROM pos_norm p
  FULL OUTER JOIN ledger_agg l ON l.txn_id = p.txn_id
)
SELECT
  txn_id,
  CASE
    -- Local business date is in month M but the UTC date is already in M+1:
    -- a month-close extract partitioned on UTC never picks the order up.
    WHEN NOT in_ledger
     AND date_trunc('month', created_utc) > date_trunc('month', created_local)
                                                    THEN 'Timezone cutoff gap'
    WHEN NOT in_ledger                              THEN 'Missing in ledger'
    WHEN NOT in_pos                                 THEN 'Ledger orphan'
    WHEN ledger_postings > 1                        THEN 'Duplicate posting'
    WHEN pos_status = 'VOIDED' AND abs(variance) >= 0.005
                                                    THEN 'Void not synced'
    WHEN abs(variance) >= 0.005 AND abs(variance) <= 1
                                                    THEN 'Rounding drift'
    WHEN abs(variance) > 1                          THEN 'Amount mismatch'
    ELSE 'Matched'
  END                AS root_cause,
  store_id,
  channel,
  pos_status,
  created_local,
  created_utc,
  pos_total,
  ledger_net,
  ledger_postings,
  variance,              -- signed: positive = ledger overstated
  abs(variance)      AS discrepancy
FROM joined
ORDER BY discrepancy DESC, txn_id`;

const RECON_KPI_SQL = String.raw`-- KPI cards. Reads the materialised result table.
SELECT 1 AS ord, 'Gross discrepancy' AS label,
       sum(discrepancy) AS value, NULL::VARCHAR AS text, 'usd' AS format,
       'net ledger variance ' ||
         CASE WHEN sum(variance) < 0 THEN '-$' ELSE '+$' END ||
         format('{:,}', CAST(round(abs(sum(variance))) AS BIGINT)) AS hint
FROM result
UNION ALL
SELECT 2, 'Mismatched rows',
       count(*) FILTER (WHERE root_cause <> 'Matched'), NULL, 'int',
       'of ' || count(*) || ' transactions compared'
FROM result
UNION ALL
SELECT 3, 'Match rate',
       count(*) FILTER (WHERE root_cause = 'Matched') / count(*)::DOUBLE, NULL, 'pct',
       count(*) FILTER (WHERE root_cause = 'Matched') || ' transactions tie out to the cent'
FROM result
UNION ALL
SELECT 4, 'Top root cause', amount, root_cause, 'usd',
       n || ' rows, largest dollar impact'
FROM (
  SELECT root_cause, sum(discrepancy) AS amount, count(*) AS n
  FROM result
  WHERE root_cause <> 'Matched'
  GROUP BY 1
  ORDER BY amount DESC
  LIMIT 1
)
ORDER BY ord`;

const RECON_BREAKDOWN_SQL = String.raw`-- Root-cause breakdown chart.
SELECT
  root_cause                  AS category,
  round(sum(discrepancy), 2)  AS amount,
  count(*)                    AS row_count
FROM result
WHERE root_cause <> 'Matched'
GROUP BY 1
ORDER BY amount DESC`;

export const RECON_NOTES: Record<string, string> = {
  'Timezone cutoff gap':
    'The order was rung up on the last local business day of the month, but its UTC timestamp falls in the next month. A month-close extract partitioned on UTC date never picks it up, so revenue is missing from the ledger period.',
  'Missing in ledger': 'The POS has this transaction but the ledger has no posting for it at all.',
  'Missing in B': 'Source A has this record but source B has no row with the same key.',
  'Missing in A': 'Source B has this record but source A has no row with the same key.',
  'Ledger orphan': 'The ledger carries a posting whose source transaction does not exist in the POS export.',
  'Duplicate posting':
    'The same POS transaction was posted to the ledger more than once (typically a webhook retry without an idempotency key), so the ledger is overstated by the full order amount.',
  'Duplicate key': 'The key appears more than once on at least one side, so the totals are compared after summing.',
  'Void not synced':
    'The POS shows the order as VOIDED, but the ledger still carries the original sale with no reversal entry. Revenue and tax liability are overstated until a reversal is posted.',
  'Rounding drift':
    'Totals differ by a few cents. The two systems round tax or discount at different points (per line vs. per order, truncate vs. round half-up). Tiny per row, but it recurs and never nets out.',
  'Amount mismatch': 'Both systems have the record but the amounts differ by more than a rounding error.',
  Matched: 'Both systems agree to the cent.',
};

export const PRESET_RECON: DatasetDef = {
  id: 'pos-ledger',
  mode: 'reconcile',
  title: 'POS vs. Back-Office Ledger Sync Audit',
  short: 'POS vs. Ledger',
  blurb: 'Q3 POS export against the accounting ledger. Finds timezone cutoff gaps, duplicate postings, unsynced voids and rounding drift.',
  sample: true,
  sources: [
    { table: 'pos', label: 'POS export', fileName: 'pos_export.csv', url: `${DATA}pos_export.csv` },
    { table: 'ledger', label: 'Ledger export', fileName: 'ledger_export.csv', url: `${DATA}ledger_export.csv` },
  ],
  detailSql: RECON_DETAIL_SQL,
  kpiSql: RECON_KPI_SQL,
  breakdownSql: RECON_BREAKDOWN_SQL,
  idColumn: 'txn_id',
  categoryColumn: 'root_cause',
  quietCategories: ['Matched'],
  columns: [
    { key: 'txn_id', label: 'Transaction', format: 'mono' },
    { key: 'root_cause', label: 'Root cause', badge: true },
    { key: 'store_id', label: 'Store', format: 'mono' },
    { key: 'pos_status', label: 'POS status' },
    { key: 'created_local', label: 'Created (store local)', format: 'mono' },
    { key: 'pos_total', label: 'POS total', format: 'usd2', align: 'right' },
    { key: 'ledger_net', label: 'Ledger net', format: 'usd2', align: 'right' },
    { key: 'ledger_postings', label: 'Posts', format: 'int', align: 'right' },
    { key: 'variance', label: 'Variance', format: 'signed', align: 'right' },
  ],
  facts: [
    { key: 'pos_total', label: 'POS total', format: 'usd2' },
    { key: 'ledger_net', label: 'Ledger net', format: 'usd2' },
    { key: 'variance', label: 'Variance (ledger − expected)', format: 'signed' },
    { key: 'created_local', label: 'Created, store local', format: 'mono' },
    { key: 'created_utc', label: 'Created, UTC', format: 'mono' },
    { key: 'ledger_postings', label: 'Sale postings in ledger', format: 'int' },
  ],
  defaultSort: { key: 'discrepancy', dir: 'desc' },
  chartTitle: 'Root-cause breakdown',
  amountLabel: 'Discrepancy $',
  countLabel: 'Rows',
  tableTitle: 'Anomalies',
  rowNoun: 'transactions',
  drawer: {
    kind: 'diff',
    leftTitle: 'POS export',
    rightTitle: 'Ledger',
    leftSql: (id) => `SELECT * FROM pos WHERE txn_id = ${quoteLiteral(id)}`,
    rightSql: (id) => `SELECT * FROM ledger WHERE source_txn_id = ${quoteLiteral(id)} ORDER BY posted_at_utc`,
    fields: [
      { label: 'Record ID', left: 'txn_id', right: 'entry_id', format: 'mono' },
      { label: 'Transaction ref', left: 'txn_id', right: 'source_txn_id', format: 'mono', compare: true },
      { label: 'Status / entry type', left: 'status', right: 'entry_type' },
      { label: 'Timestamp', left: 'created_at', right: 'posted_at_utc', format: 'mono' },
      { label: 'Clock', left: 'store_tz', right: 'gl_account' },
      { label: 'Store / batch', left: 'store_id', right: 'batch_id', format: 'mono' },
      { label: 'Subtotal', left: 'subtotal', right: 'subtotal', format: 'usd2', compare: true },
      { label: 'Discount', left: 'discount', right: 'discount', format: 'usd2', compare: true },
      { label: 'Tax', left: 'tax', right: 'tax', format: 'usd2', compare: true },
      { label: 'Total', left: 'total', right: 'total', format: 'usd2', compare: true },
      { label: 'Voided at / memo', left: 'voided_at', right: 'memo' },
    ],
  },
  notes: RECON_NOTES,
};

// ============================================================================
// Preset B: workflow busywork & automation cost finder
// ============================================================================

/** Strips the volatile parts of a free-text task name, keeping its casing. */
export const workflowNameExpr = (col: string) => String.raw`trim(regexp_replace(
      regexp_replace(
        regexp_replace(${col}, '^((re|fwd?):\s*)+', '', 'i'),  -- strip Re:/Fwd: chains
        '\S*\d\S*', '', 'g'),                                  -- drop tokens with digits (ids, dates)
      '[^A-Za-z]+', ' ', 'g'))`;

/** Collapses a free-text task name into a stable, case-insensitive workflow fingerprint. */
export const workflowKeyExpr = (col: string) => `lower(${workflowNameExpr(col)})`;

const WORKFLOW_DETAIL_SQL = String.raw`-- Cluster repetitive tasks, annualise their cost, rank automation candidates.
-- Table: activity_log (two working weeks, so one year = 26 windows).
WITH normalized AS (
  SELECT
    *,
    ${workflowNameExpr('task')} AS clean_task
  FROM activity_log
),
clusters AS (
  SELECT
    lower(clean_task)                       AS workflow_key,  -- the cluster fingerprint
    mode(clean_task)                        AS workflow,      -- most common spelling
    mode(tool)                              AS tool,
    mode(frequency)                         AS frequency,
    count(*)                                AS occurrences,
    count(DISTINCT employee)                AS people,
    count(DISTINCT role)                    AS role_count,
    string_agg(DISTINCT role, ', ')         AS roles,
    avg(duration_min)                       AS avg_minutes,
    sum(duration_min) / 60.0                AS window_hours,
    sum(duration_min / 60.0 * hourly_rate)  AS window_cost
  FROM normalized
  GROUP BY 1
  HAVING count(*) >= 3          -- repetitive = seen 3+ times in the window
),
scored AS (
  SELECT
    *,
    window_hours * 26 AS annual_hours,
    window_cost  * 26 AS annual_cost,
    -- Share of the work a script, rule or template can realistically absorb.
    CASE tool WHEN 'Spreadsheet' THEN 0.85 WHEN 'Calendar' THEN 0.70
              WHEN 'Email' THEN 0.60 ELSE 0.50 END AS automatable_pct,
    -- Build effort: base by tool, x1.5 for long tasks, +6h per extra role to align.
    (CASE tool WHEN 'Spreadsheet' THEN 24 WHEN 'Ticket' THEN 16
               WHEN 'Email' THEN 10 ELSE 6 END)
      * (CASE WHEN avg_minutes > 30 THEN 1.5 ELSE 1 END)
      + 6 * (role_count - 1) AS build_hours
  FROM clusters
),
costed AS (
  SELECT
    *,
    annual_cost * automatable_pct AS annual_savings,
    build_hours * 120             AS build_cost   -- $120/h blended build rate
  FROM scored
)
SELECT
  row_number() OVER (ORDER BY (annual_savings - build_cost) / build_cost DESC) AS roi_rank,
  workflow,
  tool,
  frequency,
  occurrences,
  people,
  roles,
  round(avg_minutes, 1)                                   AS avg_minutes,
  round(annual_hours)                                     AS annual_hours,
  round(annual_cost)                                      AS annual_cost,
  automatable_pct,
  round(annual_savings)                                   AS annual_savings,
  build_hours,
  build_cost,
  CASE WHEN build_hours <= 12 THEN 'Low'
       WHEN build_hours <= 26 THEN 'Medium' ELSE 'High' END AS effort,
  round((annual_savings - build_cost) / build_cost, 1)    AS roi_multiple,
  round(build_cost / (annual_savings / 12), 1)            AS payback_months,
  workflow_key
FROM costed
ORDER BY roi_rank`;

const WORKFLOW_KPI_SQL = String.raw`-- KPI cards. Reads the materialised result table.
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
       CAST(annual_hours AS BIGINT) || ' h/yr across ' || people || ' people'
FROM (SELECT * FROM result ORDER BY annual_cost DESC LIMIT 1)
UNION ALL
SELECT 4, 'Best automation ROI', roi_multiple, workflow, 'x',
       effort || ' effort, pays back in ' || payback_months || ' mo'
FROM (SELECT * FROM result ORDER BY roi_rank LIMIT 1)
ORDER BY ord`;

const WORKFLOW_BREAKDOWN_SQL = String.raw`-- Annual busywork cost by tool.
SELECT
  tool              AS category,
  sum(annual_cost)  AS amount,
  count(*)          AS row_count
FROM result
GROUP BY 1
ORDER BY amount DESC`;

const WORKFLOW_NOTES: Record<string, string> = {
  Spreadsheet: 'Copy-paste and re-keying between exports and sheets. Usually replaceable with a scheduled query or a small script.',
  Email: 'Templated messages sent by hand. Usually replaceable with a triggered template or sequence.',
  Ticket: 'Manual triage and routing. Usually replaceable with assignment rules, macros or self-service.',
  Calendar: 'Back-and-forth scheduling. Usually replaceable with a booking link or scheduling rule.',
};

export const WORKFLOW_COLUMNS: ColumnDef[] = [
  { key: 'roi_rank', label: '#', format: 'int', align: 'right', width: '36px' },
  { key: 'workflow', label: 'Workflow' },
  { key: 'tool', label: 'Tool', badge: true },
  { key: 'occurrences', label: 'Runs', format: 'int', align: 'right' },
  { key: 'annual_hours', label: 'Hrs / yr', format: 'int', align: 'right' },
  { key: 'annual_cost', label: 'Cost / yr', format: 'usd', align: 'right' },
  { key: 'annual_savings', label: 'Savings / yr', format: 'usd', align: 'right' },
  { key: 'effort', label: 'Effort' },
  { key: 'roi_multiple', label: 'ROI', format: 'x', align: 'right' },
  { key: 'payback_months', label: 'Payback', format: 'months', align: 'right' },
];

export const WORKFLOW_FACTS: ColumnDef[] = [
  { key: 'annual_cost', label: 'Annual cost', format: 'usd' },
  { key: 'annual_hours', label: 'Annual hours', format: 'int' },
  { key: 'annual_savings', label: 'Est. annual savings', format: 'usd' },
  { key: 'automatable_pct', label: 'Automatable share', format: 'pct' },
  { key: 'build_cost', label: 'Build cost', format: 'usd' },
  { key: 'build_hours', label: 'Build hours', format: 'int' },
  { key: 'roi_multiple', label: 'First-year ROI', format: 'x' },
  { key: 'payback_months', label: 'Payback', format: 'months' },
  { key: 'occurrences', label: 'Runs in window', format: 'int' },
  { key: 'avg_minutes', label: 'Avg minutes per run', format: 'num' },
  { key: 'people', label: 'People involved', format: 'int' },
  { key: 'roles', label: 'Roles' },
];

export const PRESET_WORKFLOW: DatasetDef = {
  id: 'busywork',
  mode: 'workflow',
  title: 'Workflow Busywork & Automation Cost Finder',
  short: 'Busywork Finder',
  blurb: 'Two weeks of team activity across email, tickets, calendar and spreadsheets. Clusters repeat work and ranks what to automate first.',
  sample: true,
  sources: [{ table: 'activity_log', label: 'Activity log', fileName: 'activity_log.csv', url: `${DATA}activity_log.csv` }],
  detailSql: WORKFLOW_DETAIL_SQL,
  kpiSql: WORKFLOW_KPI_SQL,
  breakdownSql: WORKFLOW_BREAKDOWN_SQL,
  idColumn: 'workflow',
  categoryColumn: 'tool',
  quietCategories: [],
  columns: WORKFLOW_COLUMNS,
  facts: WORKFLOW_FACTS,
  defaultSort: { key: 'roi_rank', dir: 'asc' },
  chartTitle: 'Busywork cost by tool',
  amountLabel: 'Cost / yr',
  countLabel: 'Workflows',
  tableTitle: 'Automation candidates',
  rowNoun: 'workflows',
  drawer: {
    kind: 'samples',
    title: 'Logged occurrences in this cluster',
    sql: (row) => `SELECT activity_id, logged_at, employee, role, hourly_rate, task, duration_min
FROM activity_log
WHERE ${workflowKeyExpr('task')} = ${quoteLiteral(String(row.workflow_key ?? ''))}
ORDER BY logged_at`,
    columns: [
      { key: 'logged_at', label: 'Logged', format: 'mono' },
      { key: 'employee', label: 'Employee' },
      { key: 'task', label: 'Task as typed' },
      { key: 'duration_min', label: 'Min', format: 'int', align: 'right' },
      { key: 'hourly_rate', label: '$/h', format: 'int', align: 'right' },
    ],
  },
  notes: WORKFLOW_NOTES,
};

export const PRESETS: DatasetDef[] = [PRESET_RECON, PRESET_WORKFLOW];
