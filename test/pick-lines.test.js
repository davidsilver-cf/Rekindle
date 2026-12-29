// Choosing which approved lines go on an invoice; the rest stay for a later one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const [PENDING, PARTLY, BILLED] = [1027943, 1027946, 1027947];
const first = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'))[0];
// The same bill twice, so every customer has at least two lines.
const copy = (id, number, add) => { const b = structuredClone(first); Object.assign(b, { id, bill_number: number }); b.lines.forEach((l) => { l.id += add; }); return b; };
const bills = [copy(1, 'BILL-ONE', 0), copy(2, 'BILL-TWO', 5000000)];
const tag = (id, name, group, customer = null) => ({ id, name, group, customer, is_active: true, is_deleted: false });
const tags = {
  46588: [tag(1027801, 'Deal XYZ', 46588), tag(1027964, 'Fund I', 46588), tag(1027965, 'Fund II', 46588), tag(1028616, 'Fund II - Employees Only', 46588)],
  46612: [tag(1027957, 'Deal XYZ', 46612, 22874410), tag(1027953, 'Fund I', 46612, 22874359), tag(1027955, 'Fund II Main', 46612, 22874366), tag(1027954, 'Fund II Co-Invest', 46612, 22874367), tag(1027956, 'Fund II Employees Only', 46612, 22874368)],
};
const invoices = [];
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const json = (o, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    const bill = bills.find((b) => url.pathname === `/coa/api/v1/bill/${b.id}`);
    if (url.pathname === '/coa/api/v1/bill') return json({ count: bills.length, results: bills });
    if (bill && req.method === 'GET') return json(bill);
    if (bill && req.method === 'PATCH') {
      const known = bills.flatMap((b) => b.lines).flatMap((l) => l.tags);
      const update = JSON.parse(Buffer.concat(chunks));
      for (const l of bill.lines) l.tags = update.lines.find((x) => x.id === l.id).tags.map((t) => known.find((k) => k.id === t.id) || { id: t.id, group: 46610, name: { [PARTLY]: 'Allocated Pending Invoice', [BILLED]: 'Billed' }[t.id], is_deleted: false });
      return json(bill);
    }
    if (url.pathname === '/coa/api/tag') { const r = tags[url.searchParams.get('group')] || []; return json({ count: r.length, results: r }); }
    if (url.pathname === '/coa/api/v1/invoice' && req.method === 'POST') {
      const inv = JSON.parse(Buffer.concat(chunks));
      invoices.push(inv);
      return json({ ...inv, id: invoices.length, invoice_number: `INV-${invoices.length}`, lines: inv.lines.map((l, i) => ({ ...l, id: i + 1, tag_ids: l.tags.map((t) => t.id) })) });
    }
    if (/upload|file|attachment/.test(url.pathname) && req.method === 'POST') return json({ id: 1 });
    return json({}, 404);
  });
});
let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, { CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`, REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai', REKINDLE_WRITE: 'true', REKINDLE_INVOICE_PRODUCT_ID: '777', REKINDLE_ALLOW_MEMORY_STORE: 'true' });
  delete process.env.DATABASE_URL;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  const page = await (await get('/approvals')).text();
  for (const m of page.matchAll(/name="deal" value="(\d+)"><input type="hidden" name="fingerprint" value="([0-9a-f]+)"/g)) await post('/approvals/decide', { deal: m[1], fingerprint: m[2], decision: 'approved' });
});
after(() => { server.close(); fake.close(); });
const headers = () => ({ cookie: `rekindle_session=${makeSession({ email: 'david@campfire.ai', name: 'David', via: 'google' })}` });
const get = (path) => fetch(base + path, { headers: headers(), redirect: 'manual' });
const post = (path, form) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: headers(), body: new URLSearchParams(form) });
const linesOf = async (name) => [...(await (await get('/invoices')).text()).matchAll(/name="line" value="([^"]+)"/g)].map((m) => m[1]).filter((v) => v.slice(v.indexOf(':') + 1) === name);
const statusOf = (key) => bills.flatMap((b) => b.lines).find((l) => l.id === Number(key.split(':')[0])).tags.find((t) => t.group === 46610).id;
const form = (name, lines, extra = []) => [['lines', 'chosen'], ['customer', name], ...lines.map((l) => ['line', l]), ...extra];
const CONFIRM = [['confirm', 'yes']];

test('only the picked line is confirmed and invoiced; the other stays approved for later', async () => {
  const [one, two, ...rest] = await linesOf('Fund I');
  assert.ok(one && two && !rest.length);
  const confirm = await (await post('/invoices/confirm', form('Fund I', [one]))).text();
  assert.match(confirm, /<td>1 of 2<\/td>/);
  assert.match(confirm, /Not picked: 1 approved line · \$8,000\.00, kept for a later invoice/);
  assert.match(confirm, new RegExp(`name="line" value="${one}"`));
  assert.doesNotMatch(confirm, new RegExp(`name="line" value="${two}"`));

  assert.match((await post('/invoices/create', form('Fund I', [one], CONFIRM))).headers.get('location'), /done=1&partial=0&held=0&failed=0/);
  assert.equal(invoices.at(-1).lines.length, 1);
  assert.equal(invoices.at(-1).lines[0].amount, 8000);
  assert.equal(statusOf(one), BILLED);
  assert.equal(statusOf(two), PENDING);
  assert.deepEqual(await linesOf('Fund I'), [two], 'still approved and ready');
});

test('a line that is no longer available stops the whole create', async () => {
  const billed = `${bills.flatMap((b) => b.lines).find((l) => l.tags.some((t) => t.id === BILLED)).id}:Fund I`;
  const [left] = await linesOf('Fund I');
  const count = invoices.length;
  assert.equal((await post('/invoices/create', form('Fund I', [billed, left], CONFIRM))).headers.get('location'), '/invoices?changed=1');
  assert.equal((await post('/invoices/create', form('Fund I', [], CONFIRM))).headers.get('location'), '/invoices?nothing=1');
  assert.equal(invoices.length, count);
});

test('a split line picked for one owner waits for the others, and is Billed after the last', async () => {
  const owners = ['Fund II Main', 'Fund II Co-Invest', 'Fund II Employees Only'];
  const [main] = await linesOf(owners[0]);
  const id = main.split(':')[0];
  for (const [i, name] of owners.entries()) {
    const key = (await linesOf(name)).find((k) => k.startsWith(`${id}:`));
    assert.ok(key, `${name} can still be billed its share`);
    assert.match((await post('/invoices/create', form(name, [key], CONFIRM))).headers.get('location'), /done=1/);
    assert.equal(statusOf(key), i < owners.length - 1 ? PARTLY : BILLED);
  }
  assert.ok((await linesOf(owners[0])).length, "the other bill's share is still there");
});

test('the draft PDF carries only the picked lines', async () => {
  const lines = await linesOf('Deal XYZ');
  const size = async (q) => (await (await get(`/invoices/pdf?customer=Deal%20XYZ${q}`)).arrayBuffer()).byteLength;
  assert.ok(await size(`&lines=chosen&line=${encodeURIComponent(lines[0])}`) < await size(''));
  assert.equal((await get('/invoices/pdf?customer=Deal%20XYZ&lines=chosen')).status, 404);
});
