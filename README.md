# Sync Gap Reconciler

When two systems that should agree don't (a POS and its accounting ledger, or a team's calendar and its actual workload), finding out *why* usually means a warehouse, a BI seat, or a weekend in spreadsheets. Sync Gap Reconciler runs the whole audit as real SQL inside your browser tab: it classifies every mismatch by root cause, prices the gap in dollars, and lets you read and edit the exact query behind every number, with no backend, no API keys and no data leaving your machine.

**Live demo:** https://sync-gap-reconciler.vercel.app (Vercel) · https://nealwillis.github.io/sync-gap-reconciler/ (GitHub Pages)

![Sync Gap Reconciler showing the POS vs. ledger audit: $431,291 gross discrepancy across 198 mismatched transactions, broken down by root cause](docs/screenshot.png)

## What it does

| | Preset A: POS vs. Back-Office Ledger Sync Audit | Preset B: Workflow Busywork & Automation Cost Finder |
| --- | --- | --- |
| Input | `pos_export.csv` (520 rows) and `ledger_export.csv` (497 rows) | `activity_log.csv` (400 rows, two working weeks) |
| Question | Which transactions disagree, by how much, and why? | Which repetitive tasks cost the most, and which should be automated first? |
| Result | $431,291 gross discrepancy, 198 mismatched rows, 61.9% match rate | $168,831/yr across 20 repetitive workflows, about 3,005 hours |
| Method | `FULL OUTER JOIN` on transaction id, then a `CASE` ladder of root-cause rules | Regex fingerprint clustering, annualisation, effort and ROI scoring |

Both presets are **synthetic sample data**, labelled as such in the UI. You can also drop in your own CSVs: two files to reconcile on a key and an amount, or one activity log. Column mapping is auto-detected and adjustable.

Around the numbers:

- **KPI cards** computed by a SQL query you can open and change.
- **Inspect / Edit SQL** panel with the three queries (detail, KPIs, breakdown), a schema sidebar, live re-run with `Ctrl/Cmd + Enter`, inline DuckDB errors, and reset.
- **Root-cause breakdown chart** (inline SVG, by dollars or by row count). Click a bar to filter the table.
- **Filterable table** with search, category chips and sortable columns.
- **Side-by-side diff drawer**: the POS row next to every ledger posting for that transaction, with disagreeing fields highlighted. For workflows, the drawer lists the raw log rows that were clustered together.
- **Export Audit Report** as CSV (the filtered rows) or Markdown (KPIs, breakdown, top rows and the SQL that produced them).
- Dark and light themes.

![Diff drawer for a rounding-drift transaction: POS tax $1,277.59 vs. ledger tax $1,277.60](docs/screenshot-diff.png)

## Architecture

```
 CSV (bundled sample or dropped file)
        │  registerFileText + read_csv_auto
        ▼
 ┌──────────────────────── browser tab ────────────────────────┐
 │  Web Worker: DuckDB-WASM                                    │
 │    tables: pos, ledger │ activity_log │ source_a, source_b  │
 │    detail query  ──►  CREATE TABLE result AS ...            │
 │    KPI query     ──►  reads result                          │
 │    breakdown     ──►  reads result                          │
 │        │ Arrow                                              │
 │        ▼                                                    │
 │  React UI: KPI cards · SVG chart · table · drawer · export  │
 └─────────────────────────────────────────────────────────────┘
 Hosting: static files only (Vercel, GitHub Pages, any CDN)
```

**Why DuckDB-WASM.** The analysis is joins, window functions, filtered aggregates and regex, which is exactly what an analytical SQL engine is for. DuckDB compiles to WebAssembly and runs in a Web Worker, so the browser *is* the warehouse:

- **$0/month.** The deployment is a folder of static files. There is no server to run, no database to provision, and no per-query bill. Compute is the visitor's CPU.
- **Private by construction.** Uploaded CSVs are parsed in the tab and never sent anywhere. The end-to-end test asserts that the page makes zero requests to any other origin.
- **Real SQL, not a simulation.** The SQL shown in the panel is the SQL that runs. Edit it and the KPIs, chart and table recompute in tens of milliseconds.
- **No setup for the visitor.** Sample data loads and reconciles on first paint; nothing to sign up for or configure.

The trade-off is a one-time download of the DuckDB WebAssembly binary (about 8 MB gzipped, cached afterwards), and data size is bounded by browser memory. For audits of exported CSVs that is a comfortable fit.

**Query contract.** Each analysis is three plain SQL strings, so any dataset definition (preset or upload) plugs into the same UI:

| Query | Must return | Used for |
| --- | --- | --- |
| Detail | one row per record or workflow; materialised as table `result` | table, drawer, CSV export |
| KPI | `ord, label, value, text, format, hint` | the four cards |
| Breakdown | `category, amount, row_count` | the chart |

**Code map**

| Path | Role |
| --- | --- |
| `src/lib/duckdb.ts` | Boots DuckDB-WASM, serialises queries, converts Arrow to plain rows |
| `src/lib/datasets.ts` | The two presets: sources, SQL, column and drawer config |
| `src/lib/custom.ts` | Generates the same kind of definition from an upload's column mapping |
| `src/lib/analysis.ts` | Runs the three queries in order |
| `src/lib/export.ts` | CSV and Markdown report builders |
| `src/components/` | KPI cards, SVG chart, table, diff drawer, SQL panel, upload dialog |
| `scripts/generate-data.mjs` | Seeded generator for the sample CSVs |
| `scripts/verify.mjs` | Headless end-to-end test and screenshot capture |
| `scripts/deploy-pages.mjs` | Publishes `dist/` to the `gh-pages` branch |

Stack: Vite, React, TypeScript, Tailwind CSS, `@duckdb/duckdb-wasm`. Fonts are bundled, so the app makes no third-party requests.

## Run locally

Requires Node 20 or newer.

```bash
npm install
npm run dev          # http://localhost:5173
```

```bash
npm run typecheck    # tsc --noEmit
npm run build        # typecheck, then production build into dist/
npm run preview      # serve dist/ at http://localhost:4319
```

End-to-end check (builds must exist; needs a one-time `npx playwright install chromium`):

```bash
npm run verify
```

It boots the preview server, drives the app in headless Chromium through both presets and a CSV upload, asserts the computed KPIs, the filter, sort, diff drawer, exports and live SQL editing, fails on any console error or cross-origin request, and rewrites the screenshots in `docs/`. Run the same checks against a deployed copy with `VERIFY_URL=https://your-host/ npm run verify`.

To regenerate the sample CSVs (deterministic, seeded):

```bash
npm run generate:data
```

## Deploy

`vite.config.ts` sets `base: './'`, so every asset URL in `dist/` is relative. The same build works at a domain root and under a sub-path with no configuration change.

- **Vercel:** `vercel deploy --prod`. `vercel.json` pins the Vite preset and `dist/` output.
- **GitHub Pages:** `npm run deploy:pages`. It builds, then force-pushes `dist/` as a single commit to the `gh-pages` branch, which Pages serves from `https://<user>.github.io/sync-gap-reconciler/`. One-time setup: in the repo's Settings → Pages, set the source to the `gh-pages` branch, root folder.

Both hosts serve the identical build; the end-to-end check passes against each.

## The injected anomalies

Preset A's two files describe the same quarter (Q3 2026) of sales at four stores in four US time zones. The generator starts from 520 consistent orders and then breaks the ledger side in four specific, realistic ways. The reconciliation SQL has to rediscover each one from the data alone.

| Root cause | Rows | Discrepancy | How it is injected | How the SQL detects it |
| --- | ---: | ---: | --- | --- |
| **Timezone cutoff gap** | 58 | $250,637 | Evening orders on the last local day of each month. The POS stamps store-local time; converted to UTC they already fall in the next month, so a month-close extract partitioned on UTC date drops them from the ledger. | No ledger posting, and `date_trunc('month', created_utc) > date_trunc('month', created_local)` after shifting by the store's UTC offset. |
| **Void not synced** | 31 | $107,135 | The order is `VOIDED` in the POS, but the ledger still carries the original sale and no `REVERSAL` entry. A control group of 12 voids that *did* sync (sale plus reversal, netting to zero) is included and must not be flagged. | POS status is `VOIDED`, so expected revenue is 0, yet the ledger nets to a non-zero amount. |
| **Duplicate posting** | 23 | $73,518 | A webhook retry posts the same `source_txn_id` to the ledger a second time, minutes to hours later, overstating it by the full order. | More than one `SALE` entry per transaction id (reversals are counted separately so synced voids are not mistaken for duplicates). |
| **Rounding drift** | 86 | $1.59 | Two recurring bugs of a few cents each: tax rounded per line instead of per order (52 rows, ±$0.01 to $0.04), and discounts truncated instead of rounded half-up (34 rows, $0.01 to $0.02). | Both sides present, single posting, absolute variance between half a cent and $1. |

Gross discrepancy is the sum of absolute variances: **$431,291** across 198 of 520 transactions. Rounding drift is the instructive one: it is the most frequent failure by a wide margin and the smallest in dollars, which is why the chart can be switched between dollars and row count.

Preset B's activity log is noisy in the way real exports are: `Re:`/`Fwd:` prefixes, inconsistent casing, stray whitespace, and ticket numbers, account ids, dates and week numbers embedded in task names. The clustering query strips reply prefixes and every token containing a digit, collapses punctuation, and groups on the lower-cased remainder. Twenty recurring workflows survive the `HAVING count(*) >= 3` filter; 22 one-off tasks are deliberately left out. Each cluster is annualised (two-week window × 26), costed at the logged hourly rates, and scored with a transparent heuristic for automatable share and build effort, all of it visible and editable in the SQL panel.

## License

MIT
