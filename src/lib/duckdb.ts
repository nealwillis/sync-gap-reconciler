// Thin wrapper around DuckDB-WASM: one lazily-booted database, one connection,
// and a serialised query queue. Everything runs in a Web Worker in the browser
// tab; no bytes leave the machine.

import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';

export type Row = Record<string, unknown>;

export interface QueryResult {
  columns: { name: string; type: string }[];
  rows: Row[];
  ms: number;
}

interface Engine {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
  version: string;
}

let enginePromise: Promise<Engine> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let fileSeq = 0;

async function boot(): Promise<Engine> {
  const bundle = await duckdb.selectBundle({
    mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
    eh: { mainModule: ehWasm, mainWorker: ehWorker },
  });
  const worker = new Worker(bundle.mainWorker!);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  const conn = await db.connect();
  const version = await db.getVersion();
  return { db, conn, version };
}

export function getEngine(): Promise<Engine> {
  if (!enginePromise) enginePromise = boot();
  return enginePromise;
}

// Arrow type ids we need to post-process (see apache-arrow `Type` enum).
const ARROW_DECIMAL = 7;
const ARROW_DATE = 8;
const ARROW_TIMESTAMP = 10;

const pad = (n: number) => String(n).padStart(2, '0');

function isoDate(ms: number, withTime: boolean): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return withTime ? `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : date;
}

/** Convert Arrow scalars into plain JSON-friendly values. */
function plain(value: unknown, typeId: number, scale: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeId === ARROW_TIMESTAMP) return isoDate(Number(value), true);
  if (typeId === ARROW_DATE) return isoDate(Number(value), false);
  if (typeId === ARROW_DECIMAL) return Number(String(value)) / 10 ** scale;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  return String(value);
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

export function query(sql: string): Promise<QueryResult> {
  return enqueue(async () => {
    const { conn } = await getEngine();
    const started = performance.now();
    const table = await conn.query(sql);
    const fields = table.schema.fields;
    const vectors = fields.map((_, i) => table.getChildAt(i));
    const rows: Row[] = new Array(table.numRows);
    for (let r = 0; r < table.numRows; r++) {
      const row: Row = {};
      for (let c = 0; c < fields.length; c++) {
        const type = fields[c].type as { typeId: number; scale?: number };
        row[fields[c].name] = plain(vectors[c]?.get(r), type.typeId, type.scale ?? 0);
      }
      rows[r] = row;
    }
    return {
      columns: fields.map((f) => ({ name: f.name, type: String(f.type) })),
      rows,
      ms: performance.now() - started,
    };
  });
}

/** Run a statement whose result we do not need (DDL). */
export async function exec(sql: string): Promise<number> {
  return (await query(sql)).ms;
}

export interface TableInfo {
  table: string;
  rowCount: number;
  columns: { name: string; type: string }[];
}

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
export const quoteLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** Load CSV text into a DuckDB table using the built-in sniffer. */
export async function loadCsv(table: string, csvText: string): Promise<TableInfo> {
  const { db } = await getEngine();
  const file = `upload_${++fileSeq}.csv`;
  await db.registerFileText(file, csvText);
  try {
    await exec(
      `CREATE OR REPLACE TABLE ${quoteIdent(table)} AS SELECT * FROM read_csv_auto(${quoteLiteral(file)}, header = true, sample_size = -1)`,
    );
  } finally {
    await db.dropFile(file).catch(() => undefined);
  }
  return describeTable(table);
}

export async function describeTable(table: string): Promise<TableInfo> {
  const [desc, count] = await Promise.all([
    query(`DESCRIBE ${quoteIdent(table)}`),
    query(`SELECT count(*) AS n FROM ${quoteIdent(table)}`),
  ]);
  return {
    table,
    rowCount: Number(count.rows[0]?.n ?? 0),
    columns: desc.rows.map((r) => ({ name: String(r.column_name), type: String(r.column_type) })),
  };
}
