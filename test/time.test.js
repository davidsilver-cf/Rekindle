// Billing back time end to end, against a stand-in Campfire: import a CSV
// of hours, value them at each employee's Hourly Cost Rate (a vendor custom
// field), post the time journal entry, then approve and invoice the time
// with the deal's expenses. The same entries are never imported twice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const PENDING = 1027943, BILLED = 1027947, PARTLY = 1027946;
const TIME_CATEGORY = 1027888, RECOVERY = 7000123, UNBILLED = 1484989;
const bills = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'));
for (const l of bills[0].lines) l.account = UNBILLED;
const statusNames = { [PENDING]: 'Pending', [BILLED]: 'Billed', [PARTLY]: 'Allocated Pending Invoice' };
const tag = (id, name, group, customer = null) => ({ id, name, group, customer, is_active: true, is_deleted: false });
const CLASS_PE = 1099001;
const tagGroups = [{ id: 46588, name: 'Deals' }, { id: 47704, name: 'Class' }, { id: 48000, name: 'Location' }];
const tags = {
  47704: [tag(CLASS_PE, 'Private Equity', 47704), tag(1099002, 'Real Estate', 47704)],
  48000: [tag(1099100, 'New York', 48000)],
  46588: [tag(1027801, 'Deal XYZ', 46588), tag(1027964, 'Fund I', 46588), tag(1027965, 'Fund II', 46588), tag(1028616, 'Fund II - Employees Only', 46588)],
  46612: [tag(1027957, 'Deal XYZ', 46612, 22874410), tag(1027953, 'Fund I', 46612, 22874359), tag(1027955, 'Fund II Main', 46612, 22874366), tag(1027954, 'Fund II Co-Invest', 46612, 22874367), tag(1027956, 'Fund II Employees Only', 46612, 22874368)],
};
// Employees are vendors; the rate is a custom field on the vendor record.
const vendors = [
  { id: 501, vendor_type: 'vendor', name: 'Jordan Smith', email: 'jsmith@examplecapital.com', custom_field_hourly_cost_rate: 185, status: 'ACTIVE' },
  { id: 502, vendor_type: 'vendor', name: 'Aisha Khan', email: 'akhan@examplecapital.com', custom_field_hourly_cost_rate: '140.50', status: 'ACTIVE' },
  { id: 503, vendor_type: 'vendor', name: 'No Rate', email: 'norate@examplecapital.com', status: 'ACTIVE' },
  { id: 504, vendor_type: 'vendor', name: 'Law Firm LLP', status: 'ACTIVE' },
];
// Jordan is also an Employee payee (EMP-…): that record, with its rate, wins over his vendor record.
const employeePayees = [{ id: 601, vendor_type: 'employee', name: 'Jordan Smith', email: 'jsmith@examplecapital.com', custom_field_hourly_cost_rate: 185 }];
vendors[0].custom_field_hourly_cost_rate = null; // the vendor record has no rate
const sent = { jes: [], invoices: [], patches: [] };
let failJe = null;
let nextId = 9000;
const fake = http.createServer((req, res) => {
  let body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    body = Buffer.concat(body).toString();
    const url = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/coa/api/v1/bill' && req.method === 'GET') return json(200, { results: bills });
    const bm = url.pathname.match(/^\/coa\/api\/v1\/bill\/(\d+)$/);
    if (bm && req.method === 'GET') return json(200, bills.find((b) => b.id === Number(bm[1])));
    if (bm && req.method === 'PATCH') {
      const b = bills.find((x) => x.id === Number(bm[1]));
      const update = JSON.parse(body);
      sent.patches.push(update);
      for (const l of b.lines) {
        const u = update.lines.find((x) => x.id === l.id);
        l.tags = u.tags.map((t) => b.lines.flatMap((x) => x.tags).find((x) => x.id === t.id) || { id: t.id, group: 46610, name: statusNames[t.id], is_deleted: false });
      }
      return json(200, b);
    }
    if (url.pathname === '/coa/api/v1/tag_group') return json(404, {});
    if (url.pathname === '/coa/api/tag_group') return json(200, { results: tagGroups });
    if (url.pathname === '/coa/api/tag') { const r = tags[url.searchParams.get('group')] || []; return json(200, { results: r }); }
    if (url.pathname === '/coa/api/vendor' && req.method === 'GET') {
      const type = url.searchParams.get('vendor_type');
      return json(200, { results: type === 'vendor' ? vendors : type === 'employee' ? employeePayees : [] });
    }
    if (url.pathname === '/coa/api/journal_entry' && req.method === 'POST') {
      if (failJe === '400') { failJe = null; return json(400, { error: 'account closed' }); }
      if (failJe === '502') { failJe = null; return json(502, { error: 'bad gateway' }); }
      const je = { id: ++nextId, order: 300 + sent.jes.length, ...JSON.parse(body) };
      sent.jes.push(je);
      return json(201, je);
    }
    if (url.pathname === '/coa/api/v1/invoice' && req.method === 'POST') {
      const inv = JSON.parse(body);
      const id = ++nextId;
      sent.invoices.push({ id, ...inv });
      return json(201, { id, invoice_number: `INV-${id}`, ...inv, lines: inv.lines.map(({ tags: t, ...l }, i) => ({ ...l, id: id * 10 + i, tag_ids: t.map((x) => x.id) })) });
    }
    if (url.pathname === '/ca/api/file/upload') return json(200, {});
    res.statusCode = 404; res.end();
  });
});

let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`,
    REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai',
    REKINDLE_WRITE: 'true', REKINDLE_INVOICE_PRODUCT_ID: '777', REKINDLE_ALLOW_MEMORY_STORE: 'true',
    REKINDLE_TIME_RECOVERY_ACCOUNT_ID: String(RECOVERY), REKINDLE_TIME_CATEGORY_TAG_ID: String(TIME_CATEGORY),
  });
  delete process.env.DATABASE_URL;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });

const admin = () => `rekindle_session=${makeSession({ email: 'david@campfire.ai', name: 'David', via: 'google' })}`;
const viewer = () => `rekindle_session=${makeSession({ email: 'viewer@campfire.ai', name: 'V', via: 'google' })}`;
const get = (path, cookie = admin()) => fetch(base + path, { headers: { cookie }, redirect: 'manual' });
const post = (path, form) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie: admin(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form instanceof URLSearchParams ? form : new URLSearchParams(form) });

const CSV = [
  'entry_date,employee_email,employee_name,hours,deal,description,external_id,class,Location',
  '2026-12-07,jsmith@examplecapital.com,Jordan Smith,2.5,Fund I,Lender diligence call,,private equity,New York',
  '12/7/2026,,Aisha Khan,4,Fund II,QoE review,,,',
  '2026-12-08,JSmith@ExampleCapital.com,,1.25,deal xyz,Board deck prep,,,',
].join('\n');

test('time pages are admin-only (they show cost rates)', async () => {
  assert.equal((await get('/time', viewer())).status, 403);
  const page = await (await get('/time')).text();
  assert.match(page, /<h1 class="title">Time<\/h1>/);
  assert.match(page, /No open time entries/);
  const tpl = await (await get('/time/import/template.csv')).text();
  assert.match(tpl, /jsmith@examplecapital\.com,Jordan Smith/); // real employees with a rate
  // A column per tag group, except the ones Rekindle sets itself (Deals).
  assert.match(tpl, /^entry_date,employee_email,employee_name,hours,deal,description,external_id,Class,Location\r\n.*,Private Equity,New York\r\n/);
});

test('preview lists every problem by row and saves nothing', async () => {
  const bad = [
    'entry_date,employee_email,hours,deal,description',
    'yesterday,jsmith@examplecapital.com,2,Fund I,x',
    '2026-12-07,jsmith@examplecapital.com,2,Project Nowhere,x',
    '2026-12-07,ghost@examplecapital.com,2,Fund I,x',
    '2026-12-07,norate@examplecapital.com,2,Fund I,x',
    '2026-12-07,jsmith@examplecapital.com,25,Fund I,x',
    '2026-12-07,jsmith@examplecapital.com,1.333,Fund I,x',
  ].join('\n');
  const r = await post('/time/import/preview', { csv: bad });
  assert.equal(r.status, 400);
  const page = await r.text();
  assert.match(page, /6 problems to fix/);
  assert.match(page, /Row 2: &quot;yesterday&quot; isn&#39;t a date/);
  assert.match(page, /Row 3: no deal called &quot;Project Nowhere&quot;/);
  assert.match(page, /Row 4: no Campfire Employee or Vendor payee for ghost@examplecapital.com/);
  assert.match(page, /Row 5: No Rate has no Hourly Cost Rate/);
  assert.match(page, /Row 6: 25 hours in one day/);
  assert.match(page, /Row 7: 1.333 hours: use at most two decimals/);
  assert.match(page, /Add the Hourly Cost Rate on the payee record of: No Rate/);
  const tagged = await (await post('/time/import/preview', { csv: 'date,email,hours,deal,Class,Locaton\n2026-12-07,jsmith@examplecapital.com,1,Fund I,Venture,NYC' })).text();
  assert.match(tagged, /Row 2: no Class tag called &quot;Venture&quot;/);
  assert.match(tagged, /Column &quot;Locaton&quot; isn&#39;t a time field or tag group, so it&#39;s ignored/);
  assert.match(await (await get('/time')).text(), /No open time entries/);
});

test('import values each entry at its rate, and the same file twice adds nothing', async () => {
  const preview = await (await post('/time/import/preview', { csv: CSV })).text();
  assert.match(preview, /What will be imported/);
  assert.match(preview, /<td class="small">Private Equity, New York<\/td>/);
  assert.match(preview, /3 entries · 7.75 hrs · \$1,255.75 at cost/); // 2.5×185 + 4×140.50 + 1.25×185
  const saved = await post('/time/import/save', { csv: CSV, confirm: 'yes' });
  assert.equal(saved.headers.get('location'), '/time?imported=3&skipped=0');
  const page = await (await get('/time')).text();
  assert.match(page, /3 ready to post · 7.75 hrs · \$1,255.75/);
  assert.match(page, /Lender diligence call/);
  const again = await (await post('/time/import/preview', { csv: CSV })).text();
  assert.match(again, /Nothing new to import/);
  assert.match(again, /3 rows were already imported and will be skipped/);
  // Not posted yet: not on the Billback Queue.
  assert.doesNotMatch(await (await get('/')).text(), /TIME-/);
});

test('posting makes one journal entry: Dr unbilled / Cr time recovery, tagged with the deal', async () => {
  const ids = [...(await (await get('/time')).text()).matchAll(/name="entry" value="(\d+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 3);
  const form = new URLSearchParams({ date: '2026-12-10' });
  for (const id of ids) form.append('entry', id);
  const confirm = await (await post('/time/post', form)).text();
  assert.match(confirm, /Post 3 time entries · 7.75 hrs · \$1,255.75/);
  assert.match(confirm, /Cr time recovery account/);
  assert.equal(sent.jes.length, 0);

  failJe = '400';
  form.set('confirm', 'yes');
  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?posted=failed');
  assert.match(await (await get('/time')).text(), /Campfire refused the journal entry/);

  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?posted=complete');
  assert.equal(sent.jes.length, 1);
  const je = sent.jes[0];
  assert.equal(je.date, '2026-12-10');
  assert.equal(je.entity, 57560);
  assert.equal(je.transactions.length, 6);
  const dr = je.transactions.filter((t) => t.debit_amount);
  const cr = je.transactions.filter((t) => t.credit_amount);
  assert.ok(dr.every((t) => t.account === UNBILLED) && cr.every((t) => t.account === RECOVERY));
  assert.equal(dr.reduce((s, t) => s + t.debit_amount, 0), 1255.75);
  assert.equal(cr.reduce((s, t) => s + t.credit_amount, 0), 1255.75);
  const fundI = dr.find((t) => t.tags.some((x) => x.id === 1027964));
  assert.deepEqual(fundI.tags.map((x) => x.id).sort(), [1027964, TIME_CATEGORY, CLASS_PE, 1099100, PENDING].sort());
  assert.ok(cr.find((t) => t.tags.some((x) => x.id === 1027964)).tags.some((x) => x.id === CLASS_PE));
  assert.equal(fundI.vendor, 601); // the Employee payee
  assert.ok(!cr.some((t) => t.tags.some((x) => x.id === PENDING))); // only the unbilled side is Pending
  // Posting again does nothing: the entries are posted.
  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?nothing=1');
  assert.equal(sent.jes.length, 1);
});

test('posted time is on the queue, split on the day the work was done, and invoiced at cost', async () => {
  const queue = await (await get('/')).text();
  assert.equal(new Set(queue.match(/TIME-\d+/g) || []).size, 3);
  assert.match(queue, /Jordan Smith, 2.5 hrs at \$185.00\/hr: Lender diligence call/);
  // Fund II's 4 hours (562.00) split 80/15/5 like its expenses.
  const fundII = await (await get('/invoices?customer=Fund%20II%20Co-Invest')).text();
  assert.match(fundII, /Professional Time · Fund II allocation \(15[.0]*%\)/);
  assert.match(fundII, /15[.0]*% of \$562\.00 · TIME-\d+/); // 15% of 4 hrs × $140.50

  const approvals = await (await get('/approvals')).text();
  for (const m of approvals.matchAll(/name="deal" value="(\d+)"><input type="hidden" name="fingerprint" value="([0-9a-f]+)"/g)) {
    await post('/approvals/decide', { deal: m[1], fingerprint: m[2], decision: 'approved' });
  }
  const r = await post('/invoices/create', { customer: 'Fund I', confirm: 'yes' });
  assert.match(r.headers.get('location'), /done=1/);
  const inv = sent.invoices.at(-1);
  const timeLine = inv.lines.find((l) => /Jordan Smith/.test(l.description));
  assert.equal(timeLine.amount, 462.5);
  assert.equal(timeLine.service_date, '2026-12-07');
  assert.ok(timeLine.tags.some((t) => t.id === TIME_CATEGORY));
  assert.ok(timeLine.tags.some((t) => t.id === BILLED));
  assert.ok(timeLine.tags.some((t) => t.id === CLASS_PE)); // the Class column reaches the invoice line
  // No Campfire bill was touched for the time line; the entry is Billed in Rekindle.
  assert.ok(sent.patches.every((p) => p.lines.every((l) => l.id > 0)));
  const all = await (await get('/time?show=all')).text();
  assert.match(all, /Billed/);
  assert.doesNotMatch(await (await get('/')).text(), /Lender diligence call/);
});

test('the time API takes entries from any source, with the same checks and no duplicates', async () => {
  const send = (body, token = 'tok') => fetch(`${base}/api/time`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await send({ entries: [] }, 'wrong')).status, 401);
  const entries = [
    { entry_date: '2026-12-09', employee_email: 'akhan@examplecapital.com', hours: 3, deal: 'Deal XYZ', description: 'Mgmt meeting', external_id: 'H-1', Class: 'Real Estate' },
    { entry_date: '2026-12-09', employee_email: 'akhan@examplecapital.com', hours: 1, deal: 'Deal XYZ', description: 'Follow-up', external_id: 'H-2' },
  ];
  const first = await (await send({ source: 'harvest', entries })).json();
  assert.deepEqual([first.saved, first.skippedAlreadyImported, first.costCents], [2, 0, 56200]);
  const again = await (await send({ source: 'harvest', entries })).json();
  assert.deepEqual([again.saved, again.skippedAlreadyImported], [0, 2]);
  const bad = await send({ entries: [{ entry_date: '2026-12-09', employee_email: 'akhan@examplecapital.com', hours: 1, deal: 'Nope' }] });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).errors[0], /Entry 1: no deal called "Nope"/);
  const page = await (await get('/time')).text();
  assert.match(page, /2 ready to post/);
  assert.match(page, /Mgmt meeting<div class="small muted">Real Estate<\/div>/);
});

test('entries not yet posted can be deleted; posted ones can\'t', async () => {
  const page = await (await get('/time?show=all')).text();
  const ready = [...page.matchAll(/name="entry" value="(\d+)"/g)].map((m) => m[1]);
  assert.equal(ready.length, 2);
  const form = new URLSearchParams();
  for (const id of [...ready, '1']) form.append('entry', id); // 1 is posted
  assert.equal((await post('/time/delete', form)).headers.get('location'), '/time?deleted=2');
  assert.match(await (await get('/time?show=all')).text(), /Lender diligence call/);
});

test("a post Campfire didn't confirm is held until someone checks", async () => {
  const csv = 'entry_date,employee_email,hours,deal,description\n2026-12-11,jsmith@examplecapital.com,1,Fund I,Call';
  await post('/time/import/save', { csv, confirm: 'yes' });
  const id = [...(await (await get('/time')).text()).matchAll(/name="entry" value="(\d+)"/g)].map((m) => m[1])[0];
  failJe = '502';
  const form = new URLSearchParams({ date: '2026-12-11', confirm: 'yes', entry: id });
  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?posted=unknown');
  const page = await (await get('/time')).text();
  assert.match(page, /Check Campfire/);
  assert.match(page, /posting…/); // the entry is held, not offered for posting again
  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?nothing=1');
  const run = page.match(/action="\/time\/resolve"><input type="hidden" name="run" value="(\d+)"/)[1];
  assert.equal((await post('/time/resolve', { run, outcome: 'found', campfire_id: '4242' })).headers.get('location'), '/time?posted=complete');
  assert.match(await (await get('/')).text(), /Jordan Smith, 1 hr at \$185.00\/hr: Call/);
});

test('import rules: dedupe keys, identical rows, external ids, settings', async () => {
  const { planTimeImport, settingsProblems } = await import('../src/time.js');
  const config = { deals: [{ dealsTag: 'Fund I', dealsTagId: 1, billingType: 'Fund' }, { dealsTag: 'Firm', dealsTagId: 2, billingType: 'Expense' }, { dealsTag: 'New', dealsTagId: 3, billingType: null }] };
  const employees = [{ id: 9, name: 'Pat Lee', email: 'pat@x.com', rate: 100 }];
  const twoSame = 'date,employee,hours,deal\n2026-12-01,Pat Lee,1,Fund I\n2026-12-01,pat lee,1,fund i';
  const r = planTimeImport(twoSame, { config, employees });
  assert.equal(r.entries.length, 2); // two identical hours are two entries…
  assert.notEqual(r.entries[0].key, r.entries[1].key);
  const again = planTimeImport(twoSame, { config, employees, existingKeys: new Set(r.entries.map((e) => e.key)) });
  assert.deepEqual([again.entries.length, again.duplicates], [0, 2]); // …and the same file again adds neither
  const ext = planTimeImport('date,email,hours,deal,external_id\n2026-12-01,pat@x.com,1,Fund I,A\n2026-12-02,pat@x.com,1,Fund I,A', { config, employees });
  assert.match(ext.errors[0], /external_id "A" is used twice/);
  const exp = planTimeImport('date,email,hours,deal\n2026-12-01,pat@x.com,1,Firm\n2026-12-01,pat@x.com,1,New', { config, employees });
  assert.match(exp.errors[0], /"New" needs setup/);
  assert.match(exp.warnings[0], /"Firm" is an Expense deal/);
  for (const k of ['REKINDLE_TIME_RECOVERY_ACCOUNT_ID', 'REKINDLE_TIME_CATEGORY_TAG_ID']) delete process.env[k];
  assert.equal(settingsProblems({ time: {} }).length, 4);
});
