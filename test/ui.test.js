import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { planBills } from '../src/engine.js';
import { queuePage, dealsPage, approvalsPage, invoicesPage, esc } from '../src/ui.js';

const load = async (p) => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));
const config = await load('../config/rekindle.json');
const bills = await load('./fixtures/ABC_261106.json');
import { effectiveConfig, validateSetup } from '../src/setup.js';
const live = effectiveConfig(config);
const ctx = (b = bills) => ({ config: live, plan: planBills(b, live), demo: true, write: false, loadedAt: 'now' });

test('screens show the expected totals', () => {
  assert.match(queuePage(ctx()), /\$32,000\.00/);
  const approvals = approvalsPage(ctx());
  for (const amt of ['$10,000.00', '$9,600.00', '$8,000.00', '$2,600.00', '$1,800.00']) assert.ok(approvals.includes(amt), amt);
  assert.match(invoicesPage(ctx(), 'Fund II Employees Only'), /\$600\.00/);
  assert.match(dealsPage(ctx(), 'Fund II'), /Open-ended rows total 100% · OK/);
});

test('values from Campfire are escaped', () => {
  const evil = structuredClone(bills);
  evil[0].lines[1].description = '<script>alert(1)</script>';
  evil[0].bill_number = '"><img src=x onerror=alert(1)>';
  const page = queuePage(ctx(evil));
  assert.ok(!page.includes('<script>alert(1)</script>'));
  assert.ok(!page.includes('<img src=x'));
  assert.equal(esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
});

test('exceptions show on the queue', () => {
  const bad = structuredClone(bills);
  bad[0].lines[1].tags = bad[0].lines[1].tags.filter((t) => t.group !== 46588);
  assert.match(queuePage(ctx(bad)), /No Deals tag on line/);
});

import { filterLines, lineState, readFilters } from '../src/ui.js';

test('line states and filters', () => {
  const plan = planBills(bills, config);
  assert.deepEqual(plan.lines.map(lineState), ['to_stamp', 'to_stamp', 'to_stamp', 'split']);
  const f = (qs) => filterLines(plan.lines, readFilters(new URLSearchParams(qs))).map((l) => l.lineId);
  assert.deepEqual(f(''), [9337492, 9190921, 9190922, 9190923]);
  assert.deepEqual(f('state=split'), [9190923]);
  assert.deepEqual(f('deal=Fund I'), [9190922]);
  assert.deepEqual(f('type=Fund'), [9337492, 9190922]);
  assert.deepEqual(f('q=employees'), [9337492]);
  assert.deepEqual(f('q=9190921'), [9190921]);
  assert.deepEqual(f('bill=NOPE'), []);
});

test('queue shows checkboxes only for lines that can be stamped, and only when writing is on', () => {
  const live = { ...ctx(), demo: false, write: true };
  const page = queuePage(live);
  assert.equal((page.match(/class="pick"/g) || []).length, 3);
  assert.match(page, /id="select-all"/);
  assert.equal((queuePage(ctx()).match(/class="pick"/g) || []).length, 0); // demo: no selection
});

test('deal setup form: Add owner control, one spare row, clear buttons, script loaded', () => {
  const admin = { ...ctx(), admin: true, approvers: new Map() };
  const page = dealsPage(admin, 'Fund II');
  assert.match(page, /class="btn sm add-owner"/);
  assert.match(page, /<script src="\/static\/deals\.js" defer><\/script>/);
  // Fund II has 3 owners, so the form shows those 3 plus one spare row.
  assert.equal((page.match(/name="owner_\d+_customer"/g) || []).length, 4);
  assert.equal((page.match(/class="btn sm remove-owner"/g) || []).length, 4);
  // A deal with no owners still starts with 3 blank rows.
  assert.equal((dealsPage(admin, 'Fund I').match(/name="owner_\d+_customer"/g) || []).length, 3);
});

test('menu shows a red count of deals needing setup, and none when all are set up', async () => {
  const { effectiveConfig } = await import('../src/setup.js');
  const withNew = effectiveConfig(config, { tags: {
    deals: [...config.deals.map((d) => ({ id: d.dealsTagId, name: d.dealsTag })), { id: 1, name: 'Project Atlas' }, { id: 2, name: 'Project Beacon' }],
    billbackCustomers: [],
  } });
  const page = queuePage({ ...ctx(), config: withNew });
  assert.match(page, /Deals<\/span><span class="pill" title="2 deals need setup" style="background:var\(--bad\);color:var\(--on-accent\)">2/);
  assert.doesNotMatch(queuePage(ctx()), /need(s)? setup"/);
});

test('invoice product banner: missing vs not a number', () => {
  assert.match(invoicesPage({ ...ctx(), productMissing: true, productValue: '' }), /Invoice product not set/);
  const uuid = invoicesPage({ ...ctx(), productMissing: true, productValue: 'fdaf0043-481f-4302-b4e0-b39306549c79' });
  assert.match(uuid, /Invoice product isn't a number/);
  assert.match(uuid, /not its long ID/);
  assert.doesNotMatch(invoicesPage({ ...ctx(), productMissing: false }), /Invoice product/);
});

test('pages link the flame favicon', () => {
  assert.match(queuePage(ctx()), /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg">/);
});

test('themes: Light / Dark / Auto (Campfire colors); Campfire colors inside Campfire', async () => {
  const { layout } = await import('../src/ui.js');
  const page = queuePage(ctx());
  assert.match(page, /html\[data-theme=dark\]\{--ink:#EDEAE6/);
  assert.match(page, /html:is\(\.embedded,\.cf\)\[data-theme=dark\]\{[^}]*--accent:#8DB33A/);
  assert.match(page, /Light<\/a> · <a[^>]*>Dark<\/a> · <a[^>]*>Auto<\/a>/);
  assert.match(page, /@media \(prefers-color-scheme:dark\)/);
  assert.match(page, /href="\/theme\?set=dark&amp;back=/);
  assert.match(queuePage({ ...ctx(), embed: true, theme: 'dark', path: '/?x=1' }), /set=light&amp;back=%2F%3Fx%3D1/);
  assert.ok(layout);
});

test('inside Campfire the page title is hidden (Campfire shows it); the queue has its short description', () => {
  const page = queuePage({ ...ctx(), embed: true });
  assert.match(page, /<h1 class="title">Billback Queue<\/h1><p class="sub">Deal expenses waiting to be billed back\.<\/p>/);
  assert.match(page, /\.embedded h1\.title\{display:none\}/);
  assert.match(queuePage(ctx()), /<title>Rekindle · Billback Queue<\/title>/);
});

test('allocation splits over time: periods from effective dates, and Change the split form', async () => {
  const { splitPeriods } = await import('../src/ui.js');
  const A = { name: 'Main', billbackTagId: 1 }, B = { name: 'Co', billbackTagId: 2 };
  const owners = [
    { customer: A, percent: 80, start: null, end: '2026-06-30' }, { customer: B, percent: 20, start: null, end: '2026-06-30' },
    { customer: A, percent: 70, start: '2026-07-01', end: null }, { customer: B, percent: 30, start: '2026-07-01', end: null },
  ];
  const p = splitPeriods(owners);
  assert.deepEqual(p.map((x) => [x.from, x.to, x.total, x.rows.map((r) => r.percent)]), [[null, '2026-06-30', 100, [80, 20]], ['2026-07-01', null, 100, [70, 30]]]);
  const page = dealsPage({ ...ctx(), admin: true, approvers: new Map() }, 'Fund II');
  assert.match(page, /Splits over time/);
  assert.match(page, /action="\/deals\/change-split"/);
});

test('Deals: a set-up deal shows its dashboard, with setup folded below', async () => {
  const { dealGroups, withStatus } = await import('../src/approvals.js');
  const c = ctx();
  const groups = withStatus(dealGroups(c.plan, c.config), new Map(), new Map());
  const tag = { id: 1027965, group: 46588, name: 'Fund II', is_deleted: false };
  const invoices = [
    { id: 9, invoice_number: 'INV-0000009', invoice_date: '2026-10-01', due_date: '2026-10-31', client_name: 'Fund II Main (CUST-0000002)', total_amount: '1000.00', amount_paid: '400.00', amount_due: '600.00', status: 'partially_paid', lines: [{ amount: '1000.00', tags: [tag] }] },
  ];
  const page = dealsPage({ ...c, admin: true, approvers: new Map(), groups, invoices }, 'Fund II');
  assert.match(page, /Where Fund II's \$[\d,.]+ stands/);
  assert.match(page, /Waiting for approval/);
  assert.match(page, /INV-0000009/);
  assert.match(page, /Past due \d+ d/);
  assert.match(page, /Splits over time/);
  assert.match(page, /<tr class="openable" data-src="bill:/, 'open lines open the documents pop-up');
  assert.match(page, /<dialog class="docs"/);
  assert.match(page, /<details class="card setup-panel" id="setup">/, 'setup folded by default');
  assert.match(page, /Open-ended rows total 100% · OK/, 'setup still on the page');
  const open = dealsPage({ ...c, admin: true, approvers: new Map(), groups, invoices, setupOpen: true }, 'Fund II');
  assert.match(open, /<details class="card setup-panel" id="setup" open>/);
  assert.match(open, /id="change-split"/);
});

test('Deals: a deal needing setup shows the setup, not a dashboard', () => {
  const c = ctx();
  const config = { ...c.config, deals: c.config.deals.map((d) => (d.dealsTag === 'Fund II' ? { ...d, billingType: null } : d)) };
  const page = dealsPage({ ...c, config, admin: true, approvers: new Map(), groups: [], invoices: [] }, 'Fund II');
  assert.doesNotMatch(page, /stands<\/h2>/);
  assert.doesNotMatch(page, /setup-panel/);
});

test('Deals: an approval from the database (a Date) shows its date, not Invalid Date', async () => {
  const { dealGroups, withStatus } = await import('../src/approvals.js');
  const c = ctx();
  const groups = withStatus(dealGroups(c.plan, c.config), new Map(), new Map()).map((g) => (g.deal.dealsTag === 'Deal XYZ' ? { ...g, decision: { decision: 'approved', actor_email: 'lee@campfire.ai', amount_cents: 1000000, created_at: new Date('2026-12-02T15:00:00Z') } } : g));
  const page = dealsPage({ ...c, admin: true, approvers: new Map(), groups, invoices: [] }, 'Deal XYZ');
  assert.match(page, /lee@campfire\.ai approved \$10,000\.00/);
  assert.match(page, /Dec 2/);
  assert.doesNotMatch(page, /Invalid Date|NaN/);
});

test('queue tiles: totals always, plus a second row for the filtered lines', () => {
  const tiles = (qs) => [...queuePage(ctx(), null, readFilters(new URLSearchParams(qs))).matchAll(/<div class="grid4(?: filtered)?">[\s\S]*?\n<\/div>/g)].map((m) => [...m[0].matchAll(/<strong[^>]*>([^<]*)</g)].map((x) => x[1]));
  const [total, ...none] = tiles('');
  assert.equal(none.length, 0);
  const [same, filtered] = tiles('deal=Fund II');
  assert.deepEqual(same, total);
  const plan = planBills(bills, config);
  const line = plan.lines.find((l) => l.dealsTag === 'Fund II');
  assert.equal(filtered[0], (line.amountCents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
  assert.deepEqual(filtered.slice(1), ['0', String(line.billTo.length), '0']);
  assert.deepEqual(tiles('q=nothing-matches')[1], ['$0.00', '0', '0', '0']);
  // Tile links keep the filters.
  assert.match(queuePage(ctx(), null, readFilters(new URLSearchParams('deal=Fund II'))), /href="\/\?deal=Fund\+II&amp;state=to_stamp"/);
});
