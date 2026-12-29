// Which bills Rekindle reads: paying a bill doesn't take its lines off the queue.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const first = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'))[0];
const bill = (id, status, extra = {}) => ({ ...structuredClone(first), id, bill_number: `B-${status}`, status, ...extra, lines: first.lines.map((l) => ({ ...structuredClone(l), id: l.id + id * 1000000 })) });
const bills = [
  bill(1, 'open'), bill(2, 'past_due'), bill(3, 'partially_paid'), bill(4, 'payment_pending'), bill(5, 'payment_not_found'),
  bill(6, 'paid'), bill(7, 'voided', { voided_date: '2026-12-20' }), bill(8, 'needs_approval'),
];
// Campfire's filter: one status per request; "open" also returns past-due bills.
const matches = (b, s) => !s || b.status === s || (s === 'open' && b.status === 'past_due');
let ignoreFilter = false;
const fake = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/coa/api/v1/bill') { res.statusCode = 404; return res.end(); }
  const found = bills.filter((b) => ignoreFilter || matches(b, url.searchParams.get('status')));
  const offset = Number(url.searchParams.get('offset'));
  res.end(JSON.stringify({ count: found.length, results: found.slice(offset, offset + Number(url.searchParams.get('limit'))) }));
});
let listBills, planBills, config;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, { CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}` });
  delete process.env.DATABASE_URL;
  ({ listBills } = await import('../src/campfire.js'));
  ({ planBills } = await import('../src/engine.js'));
  config = JSON.parse(readFileSync(new URL('../config/rekindle.json', import.meta.url), 'utf8'));
});
after(() => fake.close());

test('paid, part-paid and past-due bills stay in; voided and unapproved bills stay out', async () => {
  const got = await listBills();
  assert.deepEqual(got.map((b) => b.id).sort(), [1, 2, 3, 4, 5, 6], 'each bill once, even when two statuses return it');
});

test('a paid bill\'s Pending lines are still on the queue, and leave once Billed', async () => {
  const paid = (await listBills()).filter((b) => b.status === 'paid');
  const before = planBills(paid, config).lines.length;
  assert.ok(before > 0);
  assert.equal(before, planBills([bills[0]], config).lines.length, 'same lines as when it was open');
  for (const l of paid[0].lines) for (const t of l.tags) if (t.group === config.tagGroups.billbackStatus) Object.assign(t, { id: config.billbackStatusTags.Billed, name: 'Billed' });
  assert.equal(planBills(paid, config).lines.length, 0);
});

test('a voided bill is left out even if Campfire returns it', async () => {
  ignoreFilter = true;
  const ids = (await listBills()).map((b) => b.id);
  ignoreFilter = false;
  assert.ok(!ids.includes(7));
  assert.equal(new Set(ids).size, ids.length);
});
