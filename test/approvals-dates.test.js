// Approving by bill date: the filter, one-click approve, and line-level status.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const first = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'))[0];
// The same bill twice, on two dates: every deal has lines on both days.
const copy = (id, number, date, add) => { const b = structuredClone(first); Object.assign(b, { id, bill_number: number, bill_date: date }); b.lines.forEach((l) => { l.id += add; }); return b; };
const DAY1 = '2026-12-03';
const DAY2 = '2026-12-04';
const bills = [copy(1, 'DAY-ONE', DAY1, 0), copy(2, 'DAY-TWO', DAY2, 5000000)];
const tag = (id, name, group, customer = null) => ({ id, name, group, customer, is_active: true, is_deleted: false });
const tags = {
  46588: [tag(1027801, 'Deal XYZ', 46588), tag(1027964, 'Fund I', 46588), tag(1027965, 'Fund II', 46588), tag(1028616, 'Fund II - Employees Only', 46588)],
  46612: [tag(1027957, 'Deal XYZ', 46612, 22874410), tag(1027953, 'Fund I', 46612, 22874359), tag(1027955, 'Fund II Main', 46612, 22874366), tag(1027954, 'Fund II Co-Invest', 46612, 22874367), tag(1027956, 'Fund II Employees Only', 46612, 22874368)],
};
const fake = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/coa/api/v1/bill') return res.end(JSON.stringify({ count: bills.length, results: bills }));
  if (path === '/coa/api/tag') { const r = tags[new URL(req.url, 'http://x').searchParams.get('group')] || []; return res.end(JSON.stringify({ count: r.length, results: r })); }
  res.statusCode = 404; res.end();
});
let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, { CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`, REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai', REKINDLE_ALLOWED_DOMAIN: 'campfire.ai' });
  delete process.env.DATABASE_URL;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });
const cookie = (email = 'david@campfire.ai') => `rekindle_session=${makeSession({ email, name: email, via: 'google' })}`;
const page = async (path) => (await fetch(base + path, { headers: { cookie: cookie() }, redirect: 'manual' })).text();
const post = async (path, form, email) => (await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie: cookie(email), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) })).headers.get('location');
const items = (html) => [...html.matchAll(/name="item" value="([^"]+)"/g)].map((m) => m[1]);
const Q = `from=${DAY1}&to=${DAY1}`;
const amount = (html) => Number(html.match(/Approve all \d+ deals · \$([\d,.]+)/)[1].replace(/,/g, ''));

test('a date shows and approves only that date\'s lines', async () => {
  const all = await page('/approvals');
  const day = await page(`/approvals?${Q}`);
  assert.equal(amount(all), amount(day) * 2);
  assert.match(day, new RegExp(`/\\?review=\\d+&amp;from=${DAY1}&amp;to=${DAY1}`));
  assert.match(await page('/approvals?from=2020-01-01&to=2020-01-01'), /No lines to approve in these bill dates/);

  const form = [...items(day).map((i) => ['item', i]), ['from', DAY1], ['to', DAY1]];
  // Someone who isn't the approver gets nowhere, even with the right form.
  assert.match(await post('/approvals/approve-all', form, 'pat@campfire.ai'), /n=0&skipped=4/);
  assert.equal(await post('/approvals/approve-all', form), `/approvals?result=approved_all&n=4&skipped=0&${Q}`);

  assert.match(await page(`/approvals?${Q}`), /4 of 4 deals approved/);
  const after = await page('/approvals');
  assert.match(after, /0 of 4 deals approved/);
  assert.match(after, /Partly approved/);
  assert.equal(amount(after), amount(day), 'only the other day is left to approve');
  assert.match(await page(`/approvals?from=${DAY2}&to=${DAY2}`), /Waiting/);
});

test('only the approved date can be invoiced', async () => {
  assert.equal((await page(`/invoices?from=${DAY2}&to=${DAY2}`)).match(/class="pick"/g), null);
  assert.ok((await page(`/invoices?${Q}`)).match(/class="pick"|Approved · ready/));
  assert.match(await page('/invoices'), /Approved lines ready/);
});

test('the queue shows the same lines the approver sees', async () => {
  const q = await page(`/?review=1027965&from=${DAY1}&to=${DAY1}`);
  assert.match(q, /DAY-ONE/);
  assert.doesNotMatch(q.match(/<tbody>[\s\S]*?<\/tbody>/)[0], /DAY-TWO/);
});

test('a changed line needs approving again; the rest of the date stays approved', async () => {
  const line = bills[0].lines[3];
  const was = line.amount;
  line.amount = '12500.00';
  const day = await page(`/approvals?${Q}`);
  assert.match(day, /Changed since approval/);
  assert.match(day, /3 of 4 deals approved/);
  assert.match(day, /Approve \$12,500\.00/);
  line.amount = was;
});

test('approve all skips a deal whose lines changed meanwhile, and says so', async () => {
  const D2 = `from=${DAY2}&to=${DAY2}`;
  const form = [...items(await page(`/approvals?${D2}`)).map((i) => ['item', i]), ['from', DAY2], ['to', DAY2]];
  bills[1].lines[3].amount = '1.00';
  const to = await post('/approvals/approve-all', form);
  assert.match(to, /n=3&skipped=1/);
  assert.match(await page(to), /Approved 3 deals\. 1 not approved/);
});

test('approvals recorded before line-level prints still hold', async () => {
  const { withStatus } = await import('../src/approvals.js');
  const g = { deal: { dealsTagId: 5 }, lines: [{ lineId: 1, amountCents: 10 }], cents: 10, linePrints: { 1: 'a' }, fingerprint: 'f' };
  const old = { decision: 'approved', fingerprint: 'f', line_prints: null, created_at: new Date() };
  const run = (d) => withStatus([g], new Map(), new Map([[5, d]]), new Map([[5, new Map([['1', d]])]]))[0].status;
  assert.equal(run(old), 'approved');
  assert.equal(run({ ...old, fingerprint: 'other' }), 'changed');
});

test('the queue approves only the ticked lines, under each deal\'s approver', async () => {
  // A new bill with two lines on the same deal and date, like two Fund I bills.
  const b = copy(3, 'DAY-THREE', '2026-12-05', 9000000);
  const twin = structuredClone(b.lines[2]);
  twin.id += 77;
  b.lines.push(twin);
  bills.push(b);
  const D3 = 'from=2026-12-05&to=2026-12-05&deal=Fund+I';
  const picks = (html) => [...html.matchAll(/name="line" value="([^"]+)"[^>]*data-approve/g)].map((m) => m[1]);
  const [one, two] = picks(await page(`/?${D3}`));
  assert.ok(one && two, 'both lines can be ticked');

  // Not the approver: no approve button or ticks, and a forged post does nothing.
  const pat = await (await fetch(`${base}/?${D3}`, { headers: { cookie: cookie('pat@campfire.ai') } })).text();
  assert.equal(picks(pat).length, 0);
  assert.doesNotMatch(pat, /approve-selected/);
  assert.match(await post('/approvals/approve-lines', { line: one, back: D3 }, 'pat@campfire.ai'), /approved=0&cents=0&skipped=1/);
  assert.equal((await fetch(base + '/approvals/approve-lines', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ line: one }) })).headers.get('location'), '/login');
  // A line with no print, or one from an old amount, isn't approved.
  assert.match(await post('/approvals/approve-lines', { line: one.split(':')[0] }), /approved=0/);
  assert.match(await post('/approvals/approve-lines', { line: `${one.split(':')[0]}:0000000000000000` }), /approved=0/);
  assert.match(await page(await post('/approvals/approve-lines', {})), /Nothing selected to approve/);

  const to = await post('/approvals/approve-lines', { line: one, back: D3 });
  assert.match(to, /deal=Fund\+I/, 'the filters stay');
  const after = await page(to);
  assert.match(after, /Approved 1 line · \$/);
  assert.deepEqual(picks(after), [two], 'only the other line is left');
  assert.match(after, /title="Already approved"/);
  assert.match(await page('/approvals?from=2026-12-05&to=2026-12-05'), /Partly approved/);
  // Approving it again is skipped.
  assert.match(await post('/approvals/approve-lines', { line: one }), /approved=0&cents=0&skipped=1/);
  // The invoice takes the approved line only.
  assert.match(await page('/invoices?from=2026-12-05&to=2026-12-05'), /Approved lines ready/);
});
