// End-to-end smoke test against the production build.
//
//   npm run build && npm run verify
//
// Boots `vite preview`, drives the app in headless Chromium, asserts that
// DuckDB-WASM computed real numbers for both presets (and for an upload),
// fails on any console/page error, and refreshes the README screenshots.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4319;
// Set VERIFY_URL to run the same checks against a deployed copy instead.
const REMOTE = process.env.VERIFY_URL;
const URL = REMOTE ? REMOTE.replace(/\/?$/, '/') : `http://localhost:${PORT}/`;
const problems = [];
const log = (...a) => console.log(...a);
const check = (ok, label, detail = '') => {
  log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail ? `  [${detail}]` : ''}`);
  if (!ok) problems.push(label);
};
const money = (s) => Number(String(s).replace(/[^0-9.-]/g, ''));

const server = REMOTE ? null : spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
      cwd: ROOT,
      stdio: 'ignore',
    });

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(URL);
      if (res.ok && (await res.text()).includes('<title>Sync Gap Reconciler</title>')) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
}

async function ready(page) {
  await page.waitForSelector('[data-testid="engine-status"][data-phase="ready"]', { timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="kpi-value"]').length === 4, null, { timeout: 60000 });
}
const kpis = (page) =>
  page.$$eval('[data-testid="kpi-card"]', (cards) =>
    cards.map((c) => ({ label: c.querySelector('.label')?.textContent ?? '', value: c.querySelector('[data-testid="kpi-value"]')?.textContent ?? '' })),
  );
const rowCount = (page) => page.$$eval('[data-testid="table-row"]', (r) => r.length);

let browser;
let shot = async () => {};
try {
  await waitForServer();
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await context.newPage();
  if (!REMOTE) shot = (opts) => page.screenshot(opts);
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.url()}`));
  const external = [];
  page.on('request', (r) => !r.url().startsWith(URL) && !r.url().startsWith('blob:') && !r.url().startsWith('data:') && external.push(r.url()));

  // ------------------------------------------------------------ Preset A
  log('\nPreset A: POS vs. ledger');
  await page.goto(URL);
  await ready(page);
  const a = await kpis(page);
  log('  KPIs:', JSON.stringify(a));
  check((await page.textContent('[data-testid="engine-status"]')).includes('DuckDB v'), 'DuckDB-WASM booted and reports a version');
  check(money(a[0].value) > 400000, 'gross discrepancy exceeds $400K', a[0].value);
  check(money(a[1].value) > 150, 'mismatched row count computed', a[1].value);
  check(a[2].value.endsWith('%') && money(a[2].value) > 50 && money(a[2].value) < 100, 'match rate computed', a[2].value);
  check(a[3].value === 'Timezone cutoff gap', 'top root cause identified', a[3].value);
  check((await rowCount(page)) >= 100, 'anomaly table rendered rows', String(await rowCount(page)));
  const chartRows = await page.$$eval('[data-testid="chart-row"]', (r) => r.map((x) => x.textContent));
  check(chartRows.length === 4, 'root-cause chart has four categories', String(chartRows.length));

  mkdirSync(join(ROOT, 'docs'), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(700, 5);
  await shot({ path: join(ROOT, 'docs/screenshot.png') });
  log('  saved docs/screenshot.png');

  // Filter via chart, search, sort
  await page.click('[data-testid="chart-row"]:has-text("Duplicate posting")');
  check((await rowCount(page)) === 23, 'chart click filters table to 23 duplicate postings', String(await rowCount(page)));
  await page.click('[data-testid="chart-row"]:has-text("Duplicate posting")');
  await page.fill('[data-testid="table-search"]', 'SEA-01');
  const searched = await rowCount(page);
  check(searched > 0 && searched < 100, 'search narrows the table', String(searched));
  await page.fill('[data-testid="table-search"]', '');
  await page.click('th button:has-text("POS total")');
  const firstTotals = await page.$$eval('[data-testid="table-row"]', (rows) => rows.slice(0, 3).map((r) => r.children[5].textContent));
  check(money(firstTotals[0]) >= money(firstTotals[1]) && money(firstTotals[1]) >= money(firstTotals[2]), 'column sort orders rows', firstTotals.join(' >= '));

  // Diff drawer on a duplicate posting (one POS row vs. two ledger rows)
  await page.click('[data-testid="category-chip"]:has-text("Rounding drift")');
  await page.click('[data-testid="table-row"]');
  await page.waitForSelector('[data-testid="diff-table"]');
  const diffCells = await page.$$eval('[data-testid="diff-table"] td[data-diff="true"]', (c) => c.length);
  check(diffCells >= 2, 'diff drawer highlights the drifting fields', `${diffCells} highlighted cells`);
  await shot({ path: join(ROOT, 'docs/screenshot-diff.png') });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="drawer"]', { state: 'detached' });
  await page.click('[data-testid="category-chip"]:has-text("Timezone cutoff gap")');
  await page.click('[data-testid="table-row"]');
  await page.waitForSelector('[data-testid="diff-table"]');
  check((await page.textContent('[data-testid="diff-table"]')).includes('No matching record'), 'drawer shows the missing ledger side for a cutoff gap');
  await page.click('[data-testid="drawer-close"]');
  await page.click('button:has-text("All")');

  // Exports
  for (const [id, ext, needle] of [
    ['export-csv', '.csv', 'txn_id,root_cause'],
    ['export-md', '.md', '# Audit report: POS vs. Back-Office Ledger Sync Audit'],
  ]) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`[data-testid="${id}"]`)]);
    const body = readFileSync(await dl.path(), 'utf8');
    check(dl.suggestedFilename().endsWith(ext) && body.includes(needle) && body.length > 2000, `export ${ext} downloads a real report`, `${dl.suggestedFilename()}, ${body.length} bytes`);
  }

  // Live SQL editing
  await page.click('[data-testid="sql-toggle"]');
  const original = await page.inputValue('[data-testid="sql-editor"]');
  check(original.includes('FULL OUTER JOIN ledger_agg'), 'SQL panel shows the real reconciliation query');
  await page.fill('[data-testid="sql-editor"]', original.replace("FROM joined\nORDER BY", "FROM joined\nWHERE store_id = 'SEA-01'\nORDER BY"));
  await page.click('[data-testid="sql-run"]');
  await page.waitForFunction((before) => document.querySelector('[data-testid="kpi-value"]')?.textContent !== before, a[0].value);
  const edited = await kpis(page);
  check(money(edited[0].value) > 0 && money(edited[0].value) < money(a[0].value), 'edited SQL re-runs and changes the KPIs', `${a[0].value} -> ${edited[0].value}`);
  await page.fill('[data-testid="sql-editor"]', 'SELECT nope FROM nowhere');
  await page.click('[data-testid="sql-run"]');
  await page.waitForSelector('[data-testid="sql-error"]');
  check((await page.textContent('[data-testid="sql-error"]')).toLowerCase().includes('nowhere'), 'bad SQL surfaces the DuckDB error instead of crashing');
  await page.click('[data-testid="sql-reset"]');
  await page.waitForFunction((v) => document.querySelector('[data-testid="kpi-value"]')?.textContent === v, a[0].value);
  check(true, 'reset restores the original query and numbers');
  await page.click('[data-testid="sql-toggle"]');

  // ------------------------------------------------------------ Preset B
  log('\nPreset B: busywork finder');
  await page.click('[data-testid="preset-busywork"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="kpi-card"] .label')?.textContent === 'Annual busywork cost');
  await ready(page);
  const b = await kpis(page);
  log('  KPIs:', JSON.stringify(b));
  check(money(b[0].value) > 100000, 'annual busywork cost computed', b[0].value);
  check(money(b[1].value) > 1000, 'annualized hours computed', b[1].value);
  check(b[2].value.length > 5 && b[3].value.length > 5, 'top cost and best ROI workflows named', `${b[2].value} | ${b[3].value}`);
  check((await rowCount(page)) === 20, 'exactly 20 repetitive workflows clustered (ad hoc noise excluded)', String(await rowCount(page)));
  await page.click('[data-testid="table-row"]');
  await page.waitForSelector('[data-testid="samples-table"]');
  const samples = await page.$$eval('[data-testid="samples-table"] tbody tr', (r) => r.length);
  check(samples >= 3, 'workflow drawer lists the underlying log rows', String(samples));
  await page.keyboard.press('Escape');
  await page.mouse.move(700, 5);
  await shot({ path: join(ROOT, 'docs/screenshot-busywork.png') });

  // ------------------------------------------------------------ Upload
  log('\nCustom CSV upload');
  await page.setInputFiles('[data-testid="upload-input"]', [join(ROOT, 'public/data/pos_export.csv'), join(ROOT, 'public/data/ledger_export.csv')]);
  await page.waitForSelector('[data-testid="upload-run"]:not([disabled])');
  await page.click('[data-testid="upload-run"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="kpi-card"] .label')?.textContent === 'Gross discrepancy');
  await ready(page);
  const c = await kpis(page);
  log('  KPIs:', JSON.stringify(c));
  check(money(c[0].value) > 100000 && money(c[1].value) > 50, 'uploaded pair reconciles with auto-mapped columns', `${c[0].value}, ${c[1].value} rows`);
  await page.click('[data-testid="table-row"]');
  await page.waitForSelector('[data-testid="diff-table"]');
  check(true, 'generic diff drawer works for uploads');
  await page.keyboard.press('Escape');

  // ------------------------------------------------------------ Theme
  await page.click('[data-testid="theme-toggle"]');
  check(await page.evaluate(() => !document.documentElement.classList.contains('dark')), 'light theme toggles');
  await page.click('[data-testid="preset-pos-ledger"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="kpi-value"]')?.textContent?.startsWith('$4'));
  await ready(page);
  await page.mouse.move(700, 5);
  await shot({ path: join(ROOT, 'docs/screenshot-light.png') });

  log('');
  check(errors.length === 0, 'zero console errors, page errors or failed requests', errors.join(' | '));
  check(external.length === 0, 'zero requests to any other origin', external.join(' | '));
} catch (e) {
  problems.push(`exception: ${e.stack ?? e}`);
  console.error(e);
} finally {
  await browser?.close();
  server?.kill();
}

if (problems.length) {
  console.error(`\n${problems.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll checks passed.');
