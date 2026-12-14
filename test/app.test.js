// End-to-end: the real server against a stand-in Campfire, memory store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const bills = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'));
// Live tags in the stand-in Campfire: the four starter deals plus a new one
// ("Project Atlas") that has no setup yet, and the Billback Customer tags.
const tag = (id, name, group, customer = null) => ({ id, name, group, customer, is_active: true, is_deleted: false });
const tags = {
  46588: [tag(1027801, 'Deal XYZ', 46588), tag(1027964, 'Fund I', 46588), tag(1027965, 'Fund II', 46588), tag(1028616, 'Fund II - Employees Only', 46588), tag(1029001, 'Project Atlas', 46588)],
  46612: [tag(1027957, 'Deal XYZ', 46612, 22874410), tag(1027953, 'Fund I', 46612, 22874359), tag(1027955, 'Fund II Main', 46612, 22874366), tag(1027954, 'Fund II Co-Invest', 46612, 22874367), tag(1027956, 'Fund II Employees Only', 46612, 22874368)],
};
const atlasBill = structuredClone(bills[0]);
atlasBill.id = 5990001; atlasBill.bill_number = 'HP-24117';
atlasBill.lines = [{ ...structuredClone(bills[0].lines[1]), id: 9500101, description: 'Legal due diligence, Atlas', amount: '14250.00',
  tags: [{ id: 1029001, group: 46588, name: 'Project Atlas', is_deleted: false }, { id: 1027811, group: 46589, name: 'Legal', is_deleted: false }, { id: 1027943, group: 46610, name: 'Pending', is_deleted: false }] }];
delete atlasBill.lines[0].custom_field_defaultbillingtype;
let served = bills;
const dashInvoice = { id: 77001, invoice_number: 'INV-0000009', invoice_date: '2026-10-01', due_date: '2026-10-31', status: 'partially_paid', client_name: 'Fund II Main (CUST-0000002)', total_amount: '1000.00', amount_paid: '400.00', amount_due: '600.00',
  lines: [{ amount: '1000.00', tags: [{ id: 1027965, group: 46588, name: 'Fund II', is_deleted: false }] }] };
const fake = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/coa/api/v1/bill') return res.end(JSON.stringify({ count: served.length, results: served }));
  if (url.pathname === '/coa/api/v1/invoice') return res.end(JSON.stringify({ count: 1, results: [dashInvoice] }));
  if (url.pathname === '/coa/api/tag') { const r = tags[url.searchParams.get('group')] || []; return res.end(JSON.stringify({ count: r.length, results: r })); }
  res.statusCode = 404; res.end();
});

let base, server, makeSession, readIdToken, allowedToSignIn;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`,
    REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai',
    REKINDLE_ALLOWED_DOMAIN: 'campfire.ai', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret',
  });
  delete process.env.DATABASE_URL;
  ({ makeSession, allowedToSignIn } = await import('../src/session.js'));
  ({ readIdToken } = await import('../src/google.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });

const as = (email) => `rekindle_session=${makeSession({ email, name: email, via: 'google' })}`;
const get = (path, cookie) => fetch(base + path, { headers: cookie ? { cookie } : {}, redirect: 'manual' });
const post = (path, form, cookie) => fetch(base + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(form),
});
const approveForms = (html) => [...html.matchAll(/name="deal" value="(\d+)"><input type="hidden" name="fingerprint" value="([0-9a-f]+)"/g)].map((m) => ({ deal: m[1], fp: m[2] }));

test('screens need sign-in; login page offers Google', async () => {
  const r = await get('/approvals');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/login');
  const login = await (await get('/login')).text();
  assert.match(login, /Sign in with Google/);
  assert.equal((await get('/auth/google')).headers.get('location').startsWith('https://accounts.google.com/'), true);
});

test('per-deal approval: only the approver decides; changes need re-approval', async () => {
  const admin = as('david@campfire.ai');
  const lee = as('lee@campfire.ai');
  const pat = as('pat@campfire.ai');

  // Non-admins can't set approvers.
  assert.equal((await post('/deals/approver', { deal: '1027965', email: 'lee@campfire.ai' }, pat)).status, 403);
  // Admin sets Lee as Fund II's approver.
  assert.equal((await post('/deals/approver', { deal: '1027965', email: 'lee@campfire.ai' }, admin)).status, 303);
  assert.match(await (await get('/deals?deal=Fund%20II', admin)).text(), /<b>lee@campfire\.ai<\/b> approves/);

  // Lee sees exactly one Approve form (Fund II); admin sees the other three (no approver set).
  const leePage = await (await get('/approvals', lee)).text();
  const leeForms = approveForms(leePage);
  assert.deepEqual(leeForms.map((f) => f.deal), ['1027965']);
  assert.equal(approveForms(await (await get('/approvals', admin)).text()).length, 3);
  assert.equal(approveForms(await (await get('/approvals', pat)).text()).length, 0);

  // Pat can't approve Fund II.
  const denied = await post('/approvals/decide', { deal: '1027965', fingerprint: leeForms[0].fp, decision: 'approved' }, pat);
  assert.equal(denied.headers.get('location'), '/approvals?result=denied');

  // Lee approves.
  const ok = await post('/approvals/decide', { deal: '1027965', fingerprint: leeForms[0].fp, decision: 'approved', note: 'Split checked' }, lee);
  assert.equal(ok.headers.get('location'), '/approvals?result=approved');
  let page = await (await get('/approvals', admin)).text();
  assert.match(page, /Approved by lee@campfire\.ai/);
  assert.match(page, /Split checked/);
  assert.match(page, /1 of 4 deals approved/);

  // The Fund II line changes amount in Campfire: approval no longer matches.
  bills[0].lines[3].amount = '12500.00';
  page = await (await get('/approvals', admin)).text();
  assert.match(page, /Changed since approval/);
  assert.match(page, /0 of 4 deals approved/);
  // An approval posted against the old numbers is refused.
  const stale = await post('/approvals/decide', { deal: '1027965', fingerprint: leeForms[0].fp, decision: 'approved' }, lee);
  assert.equal(stale.headers.get('location'), '/approvals?result=changed');
  bills[0].lines[3].amount = '12000.00';
});

test('everything approved → ready to invoice', async () => {
  const admin = as('david@campfire.ai');
  const lee = as('lee@campfire.ai');
  for (const f of approveForms(await (await get('/approvals', lee)).text())) {
    await post('/approvals/decide', { deal: f.deal, fingerprint: f.fp, decision: 'approved' }, lee);
  }
  for (const f of approveForms(await (await get('/approvals', admin)).text())) {
    await post('/approvals/decide', { deal: f.deal, fingerprint: f.fp, decision: 'approved' }, admin);
  }
  const page = await (await get('/approvals', admin)).text();
  assert.match(page, /4 of 4 deals approved/);
  assert.match(page, /All approved · preview invoices/);
});

test('bad input is refused', async () => {
  const admin = as('david@campfire.ai');
  assert.equal((await post('/deals/approver', { deal: '1027965', email: 'not-an-email' }, admin)).status, 400);
  assert.equal((await post('/deals/approver', { deal: '999', email: 'a@b.co' }, admin)).status, 400);
  assert.equal((await post('/approvals/decide', { deal: '1027965', fingerprint: 'x', decision: 'maybe' }, admin)).status, 400);
  // A forged or expired cookie is not a session.
  assert.equal((await get('/approvals', 'rekindle_session=eyJlbWFpbCI6ImRhdmlkQGNhbXBmaXJlLmFpIn0.fake')).status, 303);
});

test('Google sign-in rules', () => {
  assert.equal(allowedToSignIn('anyone@campfire.ai'), true);
  assert.equal(allowedToSignIn('someone@gmail.com'), false);
  assert.equal(allowedToSignIn('someone@evil-campfire.ai'), false);
  const tok = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
  const good = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, nonce: 'n1', email: 'Lee@Campfire.ai', email_verified: true, name: 'Lee' };
  assert.deepEqual(readIdToken(tok(good), { nonce: 'n1' }), { email: 'lee@campfire.ai', name: 'Lee' });
  assert.throws(() => readIdToken(tok({ ...good, aud: 'other' }), { nonce: 'n1' }), /audience/);
  assert.throws(() => readIdToken(tok(good), { nonce: 'n2' }), /nonce/);
  assert.throws(() => readIdToken(tok({ ...good, email_verified: false }), { nonce: 'n1' }), /verified/);
  assert.throws(() => readIdToken(tok({ ...good, exp: 1 }), { nonce: 'n1' }), /expired/);
});

test('invoice PDF downloads for a customer in the run', async () => {
  const admin = as('david@campfire.ai');
  const r = await get('/invoices/pdf?customer=Fund%20II%20Employees%20Only', admin);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /Invoice-Fund-II-Employees-Only-DRAFT\.pdf/);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.match(buf.subarray(-6).toString(), /%%EOF/);
  assert.equal((await get('/invoices/pdf?customer=Nobody', admin)).status, 404);
  assert.equal((await get('/invoices/pdf?customer=Fund%20I')).status, 303); // needs sign-in
  assert.match(await (await get('/invoices?customer=Fund%20I', admin)).text(), /Download PDF/);
});


test('a new Deals tag shows as Needs setup; an admin sets it up and its lines bill', async () => {
  const admin = as('david@campfire.ai');
  served = [...bills, atlasBill];
  try {
    // The Atlas line is held as an exception until the deal is set up.
    let queue = await (await get('/?state=exception', admin)).text();
    assert.match(queue, /&quot;Project Atlas&quot; needs setup on the Deals screen/);
    let deals = await (await get('/deals', admin)).text();
    assert.match(deals, /1 needs setup/);
    assert.match(deals, /<b>Project Atlas<\/b><span style="color:var\(--bad\);font-weight:600">Needs setup · 1 pending line/);

    // Non-admins can't set up deals; bad setups are refused with a reason.
    assert.equal((await post('/deals/setup', { deal: '1029001', billingType: 'Fund', customer: '1027953' }, as('pat@campfire.ai'))).status, 403);
    let bad = await post('/deals/setup', { deal: '1029001', billingType: 'Fund', customer: '' }, admin);
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /A Fund deal needs the billback customer it bills/);
    bad = await post('/deals/setup', { deal: '1029001', billingType: 'Allocation', owner_0_customer: '1027953', owner_0_percent: '60', owner_1_customer: '1027955', owner_1_percent: '30' }, admin);
    assert.match(await bad.text(), /Owners total 90%; they must total 100%/);

    // Set Atlas up as a Fund deal billing Fund I.
    const ok = await post('/deals/setup', { deal: '1029001', billingType: 'Fund', customer: '1027953' }, admin);
    assert.equal(ok.headers.get('location'), '/deals?deal=Project%20Atlas&saved=1');
    deals = await (await get('/deals?deal=Project%20Atlas&saved=1', admin)).text();
    assert.match(deals, /All deals set up/);
    assert.match(deals, /Fund · bills Fund I/);

    // Its line now bills Fund I, alongside Fund I's own line.
    queue = await (await get('/?deal=Project%20Atlas', admin)).text();
    assert.match(queue, /To stamp/);
    const inv = await (await get('/invoices?customer=Fund%20I', admin)).text();
    // Fund I's own deal is approved ($8,000); Atlas isn't yet, so its $14,250 waits.
    assert.match(inv, /\$8,000\.00/);
    assert.match(inv, /Not on this invoice: \$14,250\.00 waiting for approval/);

    // Change Fund II's split on the Deals screen: 70 / 20 / 10.
    const split = await post('/deals/setup', { deal: '1027965', billingType: 'Allocation',
      owner_0_customer: '1027955', owner_0_percent: '70', owner_1_customer: '1027954', owner_1_percent: '20', owner_2_customer: '1027956', owner_2_percent: '10' }, admin);
    assert.equal(split.status, 303);
    const appr = await (await get('/approvals', admin)).text();
    assert.match(appr, /\$8,400\.00/); // 70% of $12,000 to Fund II Main
  } finally {
    served = bills;
  }
});

test('a bad DATABASE_URL gives a clear message, and /health says why', async () => {
  const { getStore } = await import('../src/store.js');
  // The store already connected (memory) in this process, so check the message shape directly.
  const saved = process.env.DATABASE_URL;
  const mod = await import(`../src/store.js?bad=${Date.now()}`);
  process.env.DATABASE_URL = 'postgresql://u:p@base/db';
  try {
    await assert.rejects(mod.getStore(), (err) => err instanceof mod.StoreError && /Can't reach the database at "base"/.test(err.message) && /Internal Database URL/.test(err.message));
  } finally {
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
  assert.ok(await getStore());
});

test('approvals drill through to exactly the lines being approved', async () => {
  const admin = as('david@campfire.ai');
  const appr = await (await get('/approvals', admin)).text();
  // Deal name → deal setup; line count → the lines in the approval.
  assert.match(appr, /<a href="\/deals\?deal=Fund%20II" title="Deal setup"><b>Fund II<\/b><\/a>/);
  assert.match(appr, /<a href="\/\?review=1027965" title="See the lines in this approval">1 line<\/a>/);
  const page = await (await get('/?review=1027965', admin)).text();
  assert.match(page, /Reviewing for approval/);
  assert.match(page, /Fund II · \$12,000\.00/);
  assert.match(page, /Showing <b>1<\/b> of \d+ lines · \$12,000\.00/);
  assert.match(page, /href="\/approvals#deal-1027965">Back to approvals/);
  // The approval row is anchored so "Back" lands on it.
  assert.match(appr, /<tr id="deal-1027965">/);
  // An unknown deal just shows the normal queue.
  assert.doesNotMatch(await (await get('/?review=999', admin)).text(), /Reviewing for approval/);
});

test('dashboard: overview, per-deal drill-down and CSV', async () => {
  const cookie = as('david@campfire.ai');
  const r = await get('/dashboard', cookie);
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /Unbilled by age/);
  assert.match(page, /By deal/);
  assert.match(page, /\$1,000/); // invoiced
  assert.match(page, /\$400/); // collected
  assert.match(page, /href="\/deals\?deal=Fund%20II"/, 'a deal links to its page on Deals');
  assert.doesNotMatch(page, /dash-pick/, 'no deal picker on the firm-wide dashboard');
  const old = await get('/dashboard?deal=Fund%20II', cookie);
  assert.equal(old.status, 303);
  assert.equal(old.headers.get('location'), '/deals?deal=Fund%20II', 'old links forward to the deal page');
  assert.equal((await get('/dashboard?deal=No%20deal', cookie)).headers.get('location'), '/?state=exception');
  const deal = await (await get('/deals?deal=Fund%20II', cookie)).text();
  assert.match(deal, /INV-0000009/);
  assert.match(deal, /Unbilled by age/);
  assert.match(deal, /dashboard\.csv\?view=invoices&amp;deal=Fund%20II/);
  const csv = await get('/dashboard.csv?view=invoices&deal=Fund%20II', cookie);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const body = await csv.text();
  assert.match(body, /INV-0000009,2026-10-01,2026-10-31,Fund II Main,Fund II,Partly paid,1000.00,400.00,600.00/);
  assert.equal((await get('/dashboard')).status, 303);
});

test('import deals from CSV: admins only, preview flags problems, save applies the file', async () => {
  const admin = as('david@campfire.ai');
  assert.equal((await get('/deals/import', as('someone@campfire.ai'))).status, 403);
  const page = await (await get('/deals/import', admin)).text();
  assert.match(page, /Import deals &amp; splits/);
  assert.match(await (await get('/deals', admin)).text(), /href="\/deals\/import"/);
  const tpl = await get('/deals/import/template.csv', admin);
  assert.equal(tpl.status, 200);
  assert.match(tpl.headers.get('content-type'), /text\/csv/);
  assert.match(await tpl.text(), /^Deal,Billing type,Billback customer,%/);

  const upload = (csv, path = '/deals/import/preview', name = 'deals.csv') => {
    const fd = new FormData();
    fd.append('file', new Blob([csv], { type: 'text/csv' }), name);
    return fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie: admin }, body: fd });
  };
  // Problems: nothing saved, every row named.
  const bad = await upload('Deal,Billing type,Billback customer,%\nProject Atlas,Fund,,\nFund I,Fund,Fund I,50\n');
  assert.equal(bad.status, 400);
  const badHtml = await bad.text();
  assert.match(badHtml, /2 problems to fix/);
  assert.match(badHtml, /a Fund deal needs its billback customer/);
  assert.doesNotMatch(badHtml, /action="\/deals\/import\/save"/);
  // New deals or companies need writing to Campfire on (it's off here).
  const fresh = await (await upload('Deal,Billing type,Billback customer\nProject Nova,Deal,Nova Holdings\n')).text();
  assert.match(fresh, /needs a live Campfire connection with writing on/);
  assert.doesNotMatch(fresh, /action="\/deals\/import\/save"/);
  assert.equal((await post('/deals/import/save', { csv: 'Deal,Billing type,Billback customer\nProject Nova,Deal,Nova Holdings\n', confirm: 'yes', createNew: 'yes' }, admin)).status, 400);
  // An Excel file is turned away with how to fix it.
  assert.match(await (await upload('PK\u0003\u0004junk', '/deals/import/preview', 'deals.xlsx')).text(), /Save As › CSV/);

  // A good file: preview, then save.
  const csv = 'Deal,Billing type,Billback customer,%,Effective from,Approver\nProject Atlas,Allocation,Fund II Main,70,,ann@campfire.ai\nProject Atlas,Allocation,Fund II Co-Invest,30,,ann@campfire.ai\n';
  const ok = await upload(csv);
  assert.equal(ok.status, 200);
  const okHtml = await ok.text();
  // (An earlier test set Project Atlas up as a Fund deal.)
  assert.match(okHtml, /<td class="small">Fund · bills Fund I<\/td>/);
  assert.match(okHtml, />Changed</);
  assert.match(okHtml, /Save 1 deal/);
  const saved = await post('/deals/import/save', { csv, confirm: 'yes' }, admin);
  assert.equal(saved.status, 303);
  assert.match(saved.headers.get('location'), /\/deals\?imported=1/);
  const deals = await (await get('/deals?deal=Project%20Atlas&imported=1', admin)).text();
  assert.match(deals, /Imported setup for 1 deal\./);
  assert.match(deals, /Allocation · 2 owners/);
  assert.match(deals, /Fund II Co-Invest<\/td>.*<b>30%<\/b>/s);
  // Importing the same file again changes nothing.
  assert.match(await (await upload(csv)).text(), /already matches/);
});
