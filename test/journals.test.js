// Billing back card charges that arrive as journal entries, end to end
// against a stand-in Campfire: picked up, stamped, approved, invoiced and
// marked Billed line by line, without touching anything else on 13190.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { journalBills, linesOfEntry, toJournalId } from '../src/journals.js';
import { planBills } from '../src/engine.js';
import { prepareReclass } from '../src/reclass.js';

const config = JSON.parse(readFileSync(new URL('../config/rekindle.json', import.meta.url), 'utf8'));
const S = config.billbackStatusTags;
const FUND_I = 1027964, TRAVEL = 1027807, FUND_I_CUST = 1027953;
const groups = { [FUND_I]: 46588, [TRAVEL]: 46589, [FUND_I_CUST]: 46612, 1027965: 46588 };
const tagObj = (id) => ({ id, name: { [FUND_I]: 'Fund I', [TRAVEL]: 'Expense - Travel', [FUND_I_CUST]: 'Fund I', 1027965: 'Fund II' }[id] || Object.keys(S).find((k) => S[k] === id), group: groups[id] || 46610, is_deleted: false });
const line = (id, journal, amount, tagIds, extra = {}) => ({
  id, journal, journal_order: String(journal), journal_type: 'credit_card', journal_memo: 'United - Cardholder: Jordan', account: 1484989, account_number: '13190',
  debit_amount_native: amount > 0 ? amount : null, credit_amount_native: amount < 0 ? -amount : null, posted_at: '2026-12-10', entity: 57560,
  vendor: 5, vendor_name: 'United (VEN-0005)', bank_description: null, bill: null, invoice: null, tags: tagIds.map(tagObj), ...extra,
});

// ---- Which lines are read
test('card charges count as Pending when untagged; other journals only when tagged', () => {
  const got = journalBills([
    line(1, 10, 600, [FUND_I]),
    line(2, 11, 50, [FUND_I], { journal_type: 'journal_entry' }),
    line(3, 12, 75, [FUND_I, S.Pending], { journal_type: 'journal_entry' }),
    line(4, 13, 80, [FUND_I, S.Billed]),
    line(5, 14, 90, [FUND_I], { account_number: '6200' }),
  ], config);
  const p = planBills(got, config);
  assert.deepEqual(p.lines.map((l) => [l.billNumber, l.amountCents]), [['JE-10', 60000], ['JE-12', 7500]]);
  assert.ok(p.totals.ties);
});

test("bills, invoices, voids and Rekindle's own entries are never picked up", () => {
  const P = [FUND_I, S.Pending];
  assert.equal(journalBills([
    line(1, 10, 1, P, { journal_type: 'bill', bill: 'B-1' }),
    line(2, 11, 1, P, { journal_type: 'void_bill' }),
    line(3, 12, 1, P, { journal_type: 'invoice', invoice: 'INV-1' }),
    line(4, 13, 1, P, { journal_type: 'journal_entry' }),
    line(5, 14, 1, P, { journal_type: 'journal_entry', journal_memo: 'Rekindle time RK-TM-ABC: 1 time entry' }),
    line(6, 15, 1, P, { journal_type: 'journal_entry', journal_memo: 'Rekindle reclass RK-RC-ABC: 1 line' }),
    line(7, 16, 1, P, { is_deleted: true }),
  ], config, { ownEntries: new Set([13]) }).length, 0);
});

test('a refund nets off, is split to the cent, and reclasses the other way', () => {
  const p = planBills(journalBills([line(1, 10, 600, [FUND_I]), line(2, 11, -100.01, [FUND_I]), line(3, 12, -10.01, [1027965])], config), config);
  assert.equal(p.customers.find((c) => c.customer.name === 'Fund I').cents, 49999);
  assert.equal(p.lines[2].billTo.reduce((t, b) => t + b.cents, 0), -1001);
  assert.ok(p.totals.ties);
  const refund = { ...p.lines[1], billingType: 'Expense', billTo: [], rechargeCategoryId: TRAVEL, rechargeCategory: 'Travel' };
  const { runs } = prepareReclass({ lines: [refund], accounts: new Map([[TRAVEL, { account_id: 6200, account_label: 'Travel' }]]), config, date: '2026-12-31', ref: 'X' });
  const [d, c] = runs[0].run.payload.request.transactions;
  assert.deepEqual([d.account, d.debit_amount, c.account, c.credit_amount], [1484989, 100.01, 6200, 100.01]);
});

test('an entry rewritten after it was billed is held, not billed again', () => {
  const recorded = new Map([[toJournalId(10), [toJournalId(1)]]]);
  const again = planBills(journalBills([line(99, 10, 600, [FUND_I])], config, { recorded }), config);
  assert.match(again.lines[0].exception, /changed in Campfire after Rekindle billed it/);
  assert.equal(again.customers.length, 0);
  assert.ok(again.totals.ties);
  const same = planBills(journalBills([line(1, 10, 600, [FUND_I]), line(2, 10, 40, [FUND_I])], config, { recorded }), config);
  assert.ok(same.lines.every((l) => !l.exception), 'other lines of an untouched entry still bill');
});

// ---- End to end
const ledger = [
  line(1, 10, 600, [FUND_I, TRAVEL]),
  line(2, 11, 900, [], { journal_memo: 'Hotel, no deal' }),
  line(3, 12, 5, [FUND_I, S.Pending], { journal_type: 'invoice', invoice: 'INV-1' }),
];
const other = line(50, 10, -600, [], { account: 2100, account_number: '21000' });
const sent = { invoices: [], patches: [], queries: [], other: [] };
let refuseList = false;
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/coa/api/v1/bill') return json(200, { results: [] });
    if (url.pathname === '/coa/api/transaction' && req.method === 'GET') {
      if (refuseList) return json(403, { detail: 'not allowed' });
      sent.queries.push(url.searchParams);
      return json(200, { results: ledger });
    }
    const t = url.pathname.match(/^\/coa\/api\/transaction\/(\d+)$/);
    if (t && req.method === 'PATCH') {
      const l = ledger.find((x) => x.id === Number(t[1]));
      const patch = JSON.parse(body);
      sent.patches.push({ id: l.id, ...patch });
      l.tags = patch.tag_ids.map(tagObj);
      return json(200, l);
    }
    const je = url.pathname.match(/^\/coa\/api\/journal_entry\/(\d+)$/);
    if (je && req.method === 'GET') {
      const id = Number(je[1]);
      const lines = [...ledger, other].filter((l) => l.journal === id).map(({ journal_type, journal_memo, journal_order, ...l }) => l);
      return json(200, { id, type: 'credit_card', memo: 'United - Cardholder: Jordan', order: String(id), date: '2026-12-10', entity: 57560, transactions: lines, attachments: [{ id: 700, name: 'receipt.pdf' }] });
    }
    if (url.pathname === '/coa/api/tag' && req.method === 'GET') {
      const g = url.searchParams.get('group');
      const rows = { 46588: [FUND_I], 46612: [FUND_I_CUST] }[g] || [];
      return json(200, { results: rows.map((id) => ({ ...tagObj(id), is_active: true, customer: g === '46612' ? 22874359 : null })) });
    }
    if (url.pathname === '/coa/api/v1/invoice' && req.method === 'POST') {
      const inv = JSON.parse(body);
      sent.invoices.push(inv);
      return json(201, { id: 9001, invoice_number: 'INV-9001', ...inv, lines: inv.lines.map((l, i) => ({ ...l, id: i + 1, tag_ids: l.tags.map((x) => x.id) })) });
    }
    if (url.pathname === '/ca/api/file/upload') return json(200, {});
    if (req.method !== 'GET') sent.other.push(`${req.method} ${url.pathname}`);
    return json(404, {});
  });
});
let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`, CAMPFIRE_WEBHOOK_SECRET: 'hook',
    REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai',
    REKINDLE_WRITE: 'true', REKINDLE_INVOICE_PRODUCT_ID: '777', REKINDLE_ALLOW_MEMORY_STORE: 'true',
  });
  delete process.env.DATABASE_URL;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });
const cookie = () => `rekindle_session=${makeSession({ email: 'david@campfire.ai', name: 'David', via: 'google' })}`;
const get = (p) => fetch(base + p, { headers: { cookie: cookie() }, redirect: 'manual' });
const post = (p, form) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { cookie: cookie(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });

test('the queue shows card charges with a link to the journal entry, and flags one with no deal', async () => {
  const page = await (await get('/')).text();
  assert.match(page, /accounting\/journal-entry\/10"[^>]*>JE-10<\/a> <span class="small muted">Card/);
  assert.match(page, /\$600\.00/);
  assert.match(page, /JE-11/);
  assert.doesNotMatch(page, /JE-12/, "an invoice's own entry is not a charge");
  assert.equal(sent.queries[0].get('all_time'), 'true');
  assert.equal(sent.queries[0].get('account'), '1484989');
});

test('receipts on the journal entry open in Document review', async () => {
  const r = await get('/review/attachments?kind=journal_entry&id=10');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).attachments[0].name, 'receipt.pdf');
});

test("a journal webhook stamps the 13190 line's tags only; a second event writes nothing", async () => {
  const hook = async () => {
    const raw = JSON.stringify({ topic: 'JournalEntry.created', data: { id: 10 } });
    const ts = String(Math.floor(Date.now() / 1000));
    const r = await fetch(`${base}/webhooks/campfire`, { method: 'POST', body: raw, headers: { 'campfire-webhook-request-timestamp': ts, 'campfire-webhook-signature-v1': createHmac('sha256', 'hook').update(`${ts}:${raw}`).digest('hex') } });
    assert.equal(r.status, 200);
    await new Promise((x) => setTimeout(x, 150));
  };
  await hook();
  assert.deepEqual(sent.patches, [{ id: 1, tag_ids: [FUND_I, TRAVEL, FUND_I_CUST, S.Pending] }]);
  await hook();
  assert.equal(sent.patches.length, 1);
});

test('approve, invoice, and the charge is marked Billed on its journal line', async () => {
  const page = await (await get('/approvals')).text();
  const m = page.match(/name="deal" value="(\d+)"><input type="hidden" name="fingerprint" value="([0-9a-f]+)"/);
  await post('/approvals/decide', { deal: m[1], fingerprint: m[2], decision: 'approved' });
  const r = await post('/invoices/create', { customer: 'Fund I', confirm: 'yes' });
  assert.match(r.headers.get('location'), /done=1&partial=0/);
  assert.equal(sent.invoices.length, 1);
  assert.equal(sent.invoices[0].lines[0].amount, 600);
  assert.match(sent.invoices[0].lines[0].description, /United JE-10/);
  assert.deepEqual(sent.patches.at(-1), { id: 1, tag_ids: [FUND_I, TRAVEL, FUND_I_CUST, S.Billed] });
  assert.doesNotMatch(await (await get('/')).text(), /JE-10/);
  assert.deepEqual(sent.other, [], 'nothing else was written');
});

test('if a card sync puts the tags back, the charge is not billed twice', async () => {
  ledger[0].tags = [FUND_I, TRAVEL].map(tagObj);
  const r = await post('/invoices/create', { customer: 'Fund I', confirm: 'yes' });
  assert.match(r.headers.get('location'), /nothing=1/);
  assert.equal(sent.invoices.length, 1);
});

test("if Campfire won't list journal lines, the queue loads and says so", async () => {
  refuseList = true;
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Card charges couldn&#39;t be read|Card charges couldn't be read/);
  refuseList = false;
});

test('a line read on its own entry carries the header it needs', () => {
  const [l] = linesOfEntry({ id: 7, type: 'credit_card', memo: 'm', order: '7', date: '2026-12-01', entity: 1, transactions: [{ id: 1 }] });
  assert.deepEqual([l.journal, l.journal_type, l.posted_at, l.entity], [7, 'credit_card', '2026-12-01', 1]);
});
