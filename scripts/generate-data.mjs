// Deterministic sample-data generator.
//
// Produces the three CSVs in public/data/ that back the two built-in presets.
// Everything is synthetic: a seeded PRNG drives every value, so re-running this
// script always yields byte-identical files (and the README numbers stay true).
//
//   node scripts/generate-data.mjs

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const makeRng = (seed) => {
  const r = mulberry32(seed);
  const api = {
    next: r,
    int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(r() * arr.length)],
    chance: (p) => r() < p,
    normal: () => {
      const u = Math.max(r(), 1e-9);
      const v = r();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    shuffle: (arr) => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
  return api;
};
const cents = (n) => Math.round(n * 100) / 100;
const money = (n) => cents(n).toFixed(2);
const pad = (n, w = 2) => String(n).padStart(w, '0');
const fmtTs = (d) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (cols, rows) =>
  [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';

// ============================================================================
// Preset A: POS export vs. back-office ledger (Q3 2026)
// ============================================================================
function buildReconciliation() {
  const rng = makeRng(20260930);

  // Four stores in four US time zones. Q3 is entirely inside daylight time, so
  // each store has one fixed UTC offset for the whole period.
  const STORES = [
    { id: 'SEA-01', tz: 'America/Los_Angeles', offsetMin: -420, taxRate: 0.1035 },
    { id: 'DEN-02', tz: 'America/Denver', offsetMin: -360, taxRate: 0.0881 },
    { id: 'CHI-03', tz: 'America/Chicago', offsetMin: -300, taxRate: 0.1025 },
    { id: 'NYC-04', tz: 'America/New_York', offsetMin: -240, taxRate: 0.08875 },
  ];
  const CHANNELS = ['in_store', 'in_store', 'in_store', 'online', 'phone'];
  const TENDERS = ['card', 'card', 'card', 'ach', 'invoice', 'cash'];
  const MONTH_ENDS = [
    [6, 31],
    [7, 31],
    [8, 30],
  ]; // Jul 31, Aug 31, Sep 30 (month index is 0-based)

  // "Local" timestamps are modelled as UTC-labelled Date objects, i.e. the
  // wall-clock time at the store. Real UTC = local - offset.
  const localTs = (month, day, hour, minute, second) =>
    new Date(Date.UTC(2026, month, day, hour, minute, second));

  const orders = [];
  const makeOrder = (createdLocal, store) => {
    // Order sizes are log-normal: a commercial equipment retailer with mostly
    // $1-6K tickets and an occasional five-figure install.
    const subtotal = cents(Math.min(24000, Math.max(180, Math.exp(8.07 + 0.62 * rng.normal()))));
    const discountPct = rng.chance(0.38) ? rng.pick([0.05, 0.075, 0.1, 0.125, 0.15]) : 0;
    const discount = cents(subtotal * discountPct);
    const tax = cents((subtotal - discount) * store.taxRate);
    const total = cents(subtotal - discount + tax);
    return {
      created_local: createdLocal,
      store,
      channel: rng.pick(CHANNELS),
      tender: rng.pick(TENDERS),
      status: 'COMPLETED',
      voided_local: null,
      subtotal,
      discount_pct: discountPct,
      discount,
      tax,
      total,
      anomaly: null,
    };
  };

  // 462 ordinary orders spread across the quarter, 09:00-16:59 store time so
  // none of them straddles a UTC day boundary by accident.
  for (let i = 0; i < 462; i++) {
    const month = rng.int(6, 8);
    const dim = month === 8 ? 30 : 31;
    const store = rng.pick(STORES);
    orders.push(makeOrder(localTs(month, rng.int(1, dim), rng.int(9, 16), rng.int(0, 59), rng.int(0, 59)), store));
  }

  // ANOMALY 1 - timezone cutoff gap. 58 evening orders on the last local day
  // of each month. Their UTC timestamp is already in the *next* month, so a
  // month-close extract partitioned on UTC date silently drops them.
  for (let i = 0; i < 58; i++) {
    const [month, day] = MONTH_ENDS[i % 3];
    const store = rng.pick(STORES);
    const cutoffHour = 24 + store.offsetMin / 60; // local hour at which UTC rolls over
    const hour = rng.int(cutoffHour, 22);
    const o = makeOrder(localTs(month, day, hour, rng.int(hour === cutoffHour ? 2 : 0, 59), rng.int(0, 59)), store);
    o.anomaly = 'tz_cutoff';
    orders.push(o);
  }

  orders.sort((a, b) => a.created_local - b.created_local);
  orders.forEach((o, i) => {
    o.txn_id = `TXN-${100481 + i * 3 + (i % 2)}`;
  });

  // Pick disjoint anomaly cohorts from the orders that do reach the ledger.
  const eligible = rng.shuffle(orders.filter((o) => !o.anomaly));
  const take = (n, tag) => eligible.splice(0, n).map((o) => ((o.anomaly = tag), o));
  take(31, 'void_unsynced'); // ANOMALY 2 - voided in POS, reversal never posted
  take(12, 'void_synced'); //   (control group: voids that DID sync correctly)
  take(23, 'duplicate'); // ANOMALY 3 - same transaction posted twice
  take(52, 'tax_rounding'); // ANOMALY 4a - tax rounded per line, not per order
  // ANOMALY 4b - discount truncated instead of rounded (needs a discount to drift)
  const discounted = eligible.filter((o) => o.discount > 0).slice(0, 34);
  for (const o of discounted) {
    o.anomaly = 'discount_rounding';
    eligible.splice(eligible.indexOf(o), 1);
  }

  for (const o of orders) {
    if (o.anomaly === 'void_unsynced' || o.anomaly === 'void_synced') {
      o.status = 'VOIDED';
      o.voided_local = new Date(o.created_local.getTime() + rng.int(25, 60 * 30) * 60000);
    }
  }

  const pos = orders.map((o) => ({
    txn_id: o.txn_id,
    created_at: fmtTs(o.created_local),
    store_id: o.store.id,
    store_tz: o.store.tz,
    utc_offset_min: o.store.offsetMin,
    channel: o.channel,
    tender: o.tender,
    status: o.status,
    voided_at: o.voided_local ? fmtTs(o.voided_local) : '',
    subtotal: money(o.subtotal),
    discount: money(o.discount),
    tax: money(o.tax),
    total: money(o.total),
  }));

  // ------------------------------------------------------------------ ledger
  const ledger = [];
  let entrySeq = 880120;
  const post = (o, postedUtc, type, amounts, note = '') => {
    const sign = type === 'REVERSAL' ? -1 : 1;
    ledger.push({
      entry_id: `GL-${entrySeq++}`,
      source_txn_id: o.txn_id,
      posted_at_utc: fmtTs(postedUtc),
      _sort: postedUtc.getTime(),
      entry_type: type,
      gl_account: '4000-SALES',
      batch_id: `SYNC-${postedUtc.getUTCFullYear()}${pad(postedUtc.getUTCMonth() + 1)}${pad(postedUtc.getUTCDate())}-${pad(Math.floor(postedUtc.getUTCHours() / 6) + 1)}`,
      subtotal: money(sign * amounts.subtotal),
      discount: money(sign * amounts.discount),
      tax: money(sign * amounts.tax),
      total: money(sign * amounts.total),
      memo: note,
    });
  };

  for (const o of orders) {
    if (o.anomaly === 'tz_cutoff') continue; // never reaches the ledger extract

    const createdUtc = new Date(o.created_local.getTime() - o.store.offsetMin * 60000);
    const postedUtc = new Date(createdUtc.getTime() + rng.int(40, 900) * 1000);
    const amounts = { subtotal: o.subtotal, discount: o.discount, tax: o.tax, total: o.total };

    if (o.anomaly === 'tax_rounding') {
      // Back office taxes each line and rounds each one; POS taxes the order.
      const drift = rng.pick([-0.03, -0.02, -0.01, 0.01, 0.01, 0.02, 0.02, 0.03, 0.04]);
      amounts.tax = cents(o.tax + drift);
      amounts.total = cents(amounts.subtotal - amounts.discount + amounts.tax);
    } else if (o.anomaly === 'discount_rounding') {
      // Back office truncates the discount to the cent; POS rounds half-up.
      const drift = rng.pick([0.01, 0.01, 0.01, 0.02]);
      amounts.discount = cents(Math.max(0, o.discount - drift));
      amounts.total = cents(amounts.subtotal - amounts.discount + amounts.tax);
    }

    post(o, postedUtc, 'SALE', amounts);

    if (o.anomaly === 'duplicate') {
      // Webhook retry: the same sale lands again in a later sync batch.
      const retryUtc = new Date(postedUtc.getTime() + rng.int(6, 240) * 60000);
      post(o, retryUtc, 'SALE', amounts, 'webhook retry');
    }
    if (o.anomaly === 'void_synced') {
      const voidUtc = new Date(o.voided_local.getTime() - o.store.offsetMin * 60000 + rng.int(60, 600) * 1000);
      post(o, voidUtc, 'REVERSAL', amounts, 'void');
    }
    // 'void_unsynced': the sale stays on the books with no reversal.
  }

  ledger.sort((a, b) => a._sort - b._sort);

  writeFileSync(
    join(OUT, 'pos_export.csv'),
    toCsv(
      ['txn_id', 'created_at', 'store_id', 'store_tz', 'utc_offset_min', 'channel', 'tender', 'status', 'voided_at', 'subtotal', 'discount', 'tax', 'total'],
      pos,
    ),
  );
  writeFileSync(
    join(OUT, 'ledger_export.csv'),
    toCsv(
      ['entry_id', 'source_txn_id', 'posted_at_utc', 'entry_type', 'gl_account', 'batch_id', 'subtotal', 'discount', 'tax', 'total', 'memo'],
      ledger,
    ),
  );

  const sum = (tag) => orders.filter((o) => o.anomaly === tag).reduce((s, o) => s + o.total, 0);
  const count = (tag) => orders.filter((o) => o.anomaly === tag).length;
  const report = {
    pos_rows: pos.length,
    ledger_rows: ledger.length,
    tz_cutoff: [count('tz_cutoff'), cents(sum('tz_cutoff'))],
    void_unsynced: [count('void_unsynced'), cents(sum('void_unsynced'))],
    duplicate: [count('duplicate'), cents(sum('duplicate'))],
    rounding_rows: count('tax_rounding') + count('discount_rounding'),
  };
  report.gross_big3 = cents(report.tz_cutoff[1] + report.void_unsynced[1] + report.duplicate[1]);
  return report;
}

// ============================================================================
// Preset B: team activity log (two working weeks)
// ============================================================================
function buildActivityLog() {
  const rng = makeRng(20261116);

  const TEAM = [
    { name: 'A. Okafor', role: 'Sales Ops Analyst', rate: 48 },
    { name: 'B. Lindqvist', role: 'Account Executive', rate: 74 },
    { name: 'C. Ramirez', role: 'Account Executive', rate: 74 },
    { name: 'D. Nguyen', role: 'Support Specialist', rate: 36 },
    { name: 'E. Haddad', role: 'Support Specialist', rate: 36 },
    { name: 'F. Kowalski', role: 'Support Lead', rate: 54 },
    { name: 'G. Tanaka', role: 'Finance Analyst', rate: 58 },
    { name: 'H. Mbeki', role: 'Staff Accountant', rate: 52 },
    { name: 'I. Castellanos', role: 'Controller', rate: 96 },
    { name: 'J. Petrov', role: 'Customer Success Manager', rate: 64 },
    { name: 'K. Sharma', role: 'Customer Success Manager', rate: 64 },
    { name: 'L. Brandt', role: 'Marketing Coordinator', rate: 42 },
    { name: 'M. Oyelaran', role: 'Executive Assistant', rate: 45 },
    { name: 'N. Fischer', role: 'Operations Manager', rate: 70 },
  ];
  const byRole = (...roles) => TEAM.filter((p) => roles.includes(p.role));
  const n = (lo, hi) => () => rng.int(lo, hi);
  const acct = () => `ACCT-${rng.int(1040, 9860)}`;
  const tk = () => `#${rng.int(41200, 48990)}`;
  const day = () => `2026-11-${pad(rng.int(2, 13))}`;

  // Each template is one recurring workflow. `text` yields the free-text task
  // name with volatile tokens (ids, dates, week numbers) baked in, which is
  // exactly the noise the clustering SQL has to see through.
  const TEMPLATES = [
    // --- Spreadsheet ------------------------------------------------------
    { tool: 'Spreadsheet', freq: 'daily', count: 22, mins: [28, 44], who: byRole('Finance Analyst', 'Staff Accountant'),
      text: () => `Reconcile payment processor payouts vs bank deposits batch ${rng.int(7001, 7099)}` },
    { tool: 'Spreadsheet', freq: 'weekly', count: 8, mins: [50, 85], who: byRole('Sales Ops Analyst'),
      text: () => `Copy CRM export into weekly pipeline sheet (wk ${rng.int(45, 46)})` },
    { tool: 'Spreadsheet', freq: 'daily', count: 18, mins: [16, 28], who: byRole('Operations Manager', 'Staff Accountant'),
      text: () => `Inventory count vs POS variance check store S-${pad(rng.int(1, 12))}` },
    { tool: 'Spreadsheet', freq: 'weekly', count: 10, mins: [30, 55], who: byRole('Marketing Coordinator'),
      text: () => `Paste ad spend into marketing budget tracker ${day()}` },
    { tool: 'Spreadsheet', freq: 'weekly', count: 12, mins: [22, 40], who: byRole('Sales Ops Analyst', 'Finance Analyst'),
      text: () => `Update commission tracker for rep R-${rng.int(101, 148)}` },
    { tool: 'Spreadsheet', freq: 'monthly', count: 4, mins: [95, 150], who: byRole('Controller', 'Finance Analyst'),
      text: () => `Rebuild month-end accrual schedule ${rng.pick(['2026-10', '2026-11'])} v${rng.int(1, 4)}` },
    // --- Email ------------------------------------------------------------
    { tool: 'Email', freq: 'daily', count: 42, mins: [6, 12], who: byRole('Finance Analyst', 'Staff Accountant'),
      text: () => `Invoice ${tk()} payment status follow-up` },
    { tool: 'Email', freq: 'weekly', count: 8, mins: [35, 60], who: byRole('Operations Manager', 'Sales Ops Analyst'),
      text: () => `Weekly KPI summary to leadership ${day()}` },
    { tool: 'Email', freq: 'daily', count: 28, mins: [8, 15], who: byRole('Customer Success Manager'),
      text: () => `Renewal reminder to account ${acct()}` },
    { tool: 'Email', freq: 'weekly', count: 12, mins: [10, 18], who: byRole('Staff Accountant'),
      text: () => `Request missing tax form from vendor V-${rng.int(2001, 2990)}` },
    { tool: 'Email', freq: 'daily', count: 16, mins: [12, 22], who: byRole('Customer Success Manager', 'Account Executive'),
      text: () => `Send onboarding checklist to new customer ${acct()}` },
    // --- Ticket -----------------------------------------------------------
    { tool: 'Ticket', freq: 'daily', count: 54, mins: [3, 6], who: byRole('Support Specialist', 'Support Lead'),
      text: () => `Tag and assign inbound ticket ${tk()} to queue` },
    { tool: 'Ticket', freq: 'daily', count: 44, mins: [5, 9], who: byRole('Support Specialist'),
      text: () => `Password reset request ${tk()}` },
    { tool: 'Ticket', freq: 'daily', count: 20, mins: [10, 18], who: byRole('Support Lead', 'Finance Analyst'),
      text: () => `Refund approval routing ticket ${tk()}` },
    { tool: 'Ticket', freq: 'daily', count: 16, mins: [12, 24], who: byRole('Support Specialist', 'Operations Manager'),
      text: () => `Escalate shipping delay ticket ${tk()} to carrier` },
    { tool: 'Ticket', freq: 'weekly', count: 6, mins: [25, 45], who: byRole('Support Lead'),
      text: () => `Bulk-close stale tickets batch ${rng.int(11, 29)}` },
    // --- Calendar ---------------------------------------------------------
    { tool: 'Calendar', freq: 'weekly', count: 14, mins: [12, 22], who: byRole('Customer Success Manager'),
      text: () => `Schedule QBR with account ${acct()}` },
    { tool: 'Calendar', freq: 'daily', count: 24, mins: [9, 16], who: byRole('Account Executive'),
      text: () => `Coordinate demo slot with prospect P-${rng.int(3100, 3990)}` },
    { tool: 'Calendar', freq: 'weekly', count: 12, mins: [14, 26], who: byRole('Executive Assistant'),
      text: () => `Reschedule interview loop candidate C-${rng.int(510, 598)}` },
    { tool: 'Calendar', freq: 'weekly', count: 8, mins: [18, 30], who: byRole('Executive Assistant', 'Operations Manager'),
      text: () => `Book conference room for all-hands ${day()}` },
  ];

  // One-off work that should NOT cluster (falls below the repeat threshold).
  const AD_HOC = [
    ['Email', 'Draft response to partner contract redlines'],
    ['Email', 'Intro note to new legal counsel'],
    ['Email', 'Answer auditor question about lease terms'],
    ['Email', 'Thank-you note to conference organizers'],
    ['Spreadsheet', 'Model pricing scenarios for enterprise tier'],
    ['Spreadsheet', 'Headcount plan draft for next fiscal year'],
    ['Spreadsheet', 'One-time cleanup of legacy SKU list'],
    ['Spreadsheet', 'Board deck appendix table'],
    ['Ticket', 'Investigate checkout outage root cause'],
    ['Ticket', 'Vendor security questionnaire'],
    ['Ticket', 'Data export request from enterprise customer'],
    ['Ticket', 'Unusual chargeback dispute research'],
    ['Calendar', 'Plan offsite agenda'],
    ['Calendar', 'Coordinate office move walkthrough'],
    ['Calendar', 'Set up vendor demo day'],
    ['Calendar', 'Organize team volunteer afternoon'],
    ['Email', 'Summarize competitor launch for sales team'],
    ['Spreadsheet', 'Ad hoc cohort analysis for investor update'],
    ['Ticket', 'Review accessibility complaint'],
    ['Email', 'Negotiate renewal terms with SaaS vendor'],
    ['Spreadsheet', 'Sanity-check tax nexus worksheet'],
    ['Calendar', 'Arrange travel for customer summit'],
  ];

  // Ten working days: Mon 2 Nov - Fri 13 Nov 2026.
  const WORKDAYS = [2, 3, 4, 5, 6, 9, 10, 11, 12, 13];
  const stamp = () => fmtTs(new Date(Date.UTC(2026, 10, rng.pick(WORKDAYS), rng.int(8, 17), rng.int(0, 59), 0)));

  // Humans do not type task names consistently: reply prefixes, casing and
  // stray whitespace all vary. The clustering query normalises these away.
  const mangle = (text, tool) => {
    let t = text;
    if (tool === 'Email' && rng.chance(0.45)) t = `${rng.pick(['Re: ', 'RE: ', 'Fwd: ', 'Re: Re: '])}${t}`;
    if (rng.chance(0.12)) t = t.toUpperCase();
    else if (rng.chance(0.15)) t = t.toLowerCase();
    if (rng.chance(0.1)) t = t.replace(' ', '  ');
    return t;
  };

  const rows = [];
  for (const tpl of TEMPLATES) {
    for (let i = 0; i < tpl.count; i++) {
      const person = rng.pick(tpl.who);
      rows.push({
        logged_at: stamp(),
        employee: person.name,
        role: person.role,
        hourly_rate: person.rate,
        tool: tpl.tool,
        task: mangle(tpl.text(), tpl.tool),
        duration_min: rng.int(tpl.mins[0], tpl.mins[1]),
        frequency: tpl.freq,
      });
    }
  }
  for (const [tool, task] of AD_HOC) {
    const person = rng.pick(TEAM);
    rows.push({
      logged_at: stamp(),
      employee: person.name,
      role: person.role,
      hourly_rate: person.rate,
      tool,
      task,
      duration_min: rng.int(25, 110),
      frequency: 'ad_hoc',
    });
  }

  rows.sort((a, b) => (a.logged_at < b.logged_at ? -1 : a.logged_at > b.logged_at ? 1 : 0));
  rows.forEach((r, i) => (r.activity_id = `ACT-${pad(i + 1, 4)}`));

  writeFileSync(
    join(OUT, 'activity_log.csv'),
    toCsv(['activity_id', 'logged_at', 'employee', 'role', 'hourly_rate', 'tool', 'task', 'duration_min', 'frequency'], rows),
  );

  const hours = rows.reduce((s, r) => s + r.duration_min / 60, 0);
  const cost = rows.reduce((s, r) => s + (r.duration_min / 60) * r.hourly_rate, 0);
  return { rows: rows.length, window_hours: cents(hours), annual_hours: cents(hours * 26), annual_cost: cents(cost * 26) };
}

console.log('reconciliation', buildReconciliation());
console.log('activity log  ', buildActivityLog());
