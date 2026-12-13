// Per-customer workspace setup (Settings → Workspace setup), personal API
// keys, and the MCP connector, against a stand-in Campfire.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const PENDING = 1027943, TIME_CATEGORY = 1027888, RECOVERY = 7000123, UNBILLED = 1484989;
const bills = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'));
for (const l of bills[0].lines) l.account = UNBILLED;
const tag = (id, name, group, customer = null) => ({ id, name, group, customer, is_active: true, is_deleted: false });
const tagGroups = [
  { id: 46588, name: 'Deals' }, { id: 46610, name: 'Billback Status' }, { id: 46612, name: 'Billback Customer' },
  { id: 46589, name: 'Recharge Category' }, { id: 47765, name: 'Billing Group' }, { id: 47704, name: 'Class' },
];
const tags = {
  46588: [tag(1027801, 'Deal XYZ', 46588), tag(1027964, 'Fund I', 46588), tag(1027965, 'Fund II', 46588), tag(1028616, 'Fund II - Employees Only', 46588)],
  46612: [tag(1027957, 'Deal XYZ', 46612, 22874410), tag(1027953, 'Fund I', 46612, 22874359), tag(1027955, 'Fund II Main', 46612, 22874366), tag(1027954, 'Fund II Co-Invest', 46612, 22874367), tag(1027956, 'Fund II Employees Only', 46612, 22874368)],
  46610: [['Pending', PENDING], ['Allocated Pending Invoice', 1027946], ['Billed', 1027947], ['To be expensed', 1027949], ['Expensed', 1027950]].map(([n, id]) => tag(id, n, 46610)),
  46589: [tag(1027811, 'Legal', 46589), tag(TIME_CATEGORY, 'Professional Time', 46589)],
  47704: [tag(1099001, 'Private Equity', 47704)],
};
const accounts = [
  { id: UNBILLED, number: '13190', name: 'Unbilled Receivable', name_and_number: '13190 - Unbilled Receivable' },
  { id: RECOVERY, number: '6090', name: 'Salary Recoveries', name_and_number: '6090 - Salary Recoveries' },
  { id: 7000200, number: '6100', name: 'Legal', name_and_number: '6100 - Legal' },
];
const vendors = [
  { id: 501, vendor_type: 'vendor', name: 'Jordan Smith', email: 'jsmith@examplecapital.com', custom_field_hourly_cost_rate: 185 },
  { id: 502, vendor_type: 'vendor', name: 'Aisha Khan', email: 'akhan@examplecapital.com', custom_field_hourly_cost_rate: 140 },
];
const employeePayees = [];
const sent = { jes: [] };
const fake = http.createServer((req, res) => {
  let body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    body = Buffer.concat(body).toString();
    const url = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/coa/api/v1/bill' && req.method === 'GET') return json(200, { results: bills });
    if (url.pathname === '/coa/api/v1/tag_group') return json(200, { results: tagGroups });
    if (url.pathname === '/coa/api/tag') return json(200, { results: tags[url.searchParams.get('group')] || [] });
    // Like Campfire: no account_type = balance-sheet accounts only.
    if (url.pathname === '/coa/api/account/balance-sheet') return json(200, { results: url.searchParams.has('account_type') ? accounts.filter((a) => a.number >= '6') : accounts.filter((a) => a.number < '6') });
    if (url.pathname === '/coa/api/vendor') { const type = url.searchParams.get('vendor_type'); return json(200, { results: type === 'vendor' ? vendors : type === 'employee' ? employeePayees : [] }); }
    if (url.pathname === '/coa/api/journal_entry' && req.method === 'POST') { const je = { id: 8800 + sent.jes.length, ...JSON.parse(body) }; sent.jes.push(je); return json(201, je); }
    res.statusCode = 404; res.end();
  });
});

let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`,
    REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai',
    REKINDLE_WRITE: 'true', REKINDLE_ALLOW_MEMORY_STORE: 'true',
    REKINDLE_TIME_RECOVERY_ACCOUNT_ID: '1', // a Render variable the saved setting must beat
  });
  delete process.env.DATABASE_URL;
  delete process.env.REKINDLE_INVOICE_PRODUCT_ID;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });

const admin = () => `rekindle_session=${makeSession({ email: 'david@campfire.ai', name: 'David', via: 'google' })}`;
const get = (path) => fetch(base + path, { headers: { cookie: admin() }, redirect: 'manual' });
const post = (path, form) => fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie: admin(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
let rpcId = 0;
const rpc = async (key, method, params, { path = '/mcp' } = {}) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, ...(params ? { params } : {}) }) });
  return { status: r.status, body: r.status === 202 ? null : await r.json() };
};
const call = async (key, name, args) => (await rpc(key, 'tools/call', { name, arguments: args })).body.result;
async function makeKey(name, email, scope) {
  const page = await (await post('/settings/api-keys', { name, email, scope })).text();
  return page.match(/id="k-key" readonly value="(rk_[A-Za-z0-9_-]+)"/)[1];
}

test('workspace setup: Find in Campfire fills IDs by name, and saved values win', async () => {
  let page = await (await get('/settings')).text();
  assert.match(page, /Workspace setup/);
  assert.match(page, /Missing: [^<]*Invoice product number/);
  const found = await post('/settings/workspace/find', {});
  assert.match(found.headers.get('location'), /workspace=found&n=\d+/);
  page = await (await get('/settings')).text();
  // Found: the time tag, 13190's ID, the recovery account by name, the entity from the open bills.
  for (const [path, id] of [['time.categoryTagId', TIME_CATEGORY], ['time.unbilledAccountId', UNBILLED], ['time.recoveryAccountId', RECOVERY], ['time.entityId', 57560], ['tagGroups.deals', 46588], ['billbackStatusTags.Pending', PENDING]]) {
    assert.match(page, new RegExp(`name="${path.replace('.', '\\.')}" form="ws-form" value="${id}"`), path);
  }
  assert.match(page, /6090 - Salary Recoveries/);
  // Bad values are refused; good ones saved.
  assert.match((await post('/settings/workspace', { 'invoice.productId': 'abc' })).headers.get('location'), /workspace=bad/);
  assert.match((await post('/settings/workspace', { 'time.rateField': 'hourly rate' })).headers.get('location'), /workspace=bad/);
  assert.equal((await post('/settings/workspace', { 'invoice.productId': '699767' })).headers.get('location'), '/settings?workspace=saved#workspace');
  page = await (await get('/settings')).text();
  assert.match(page, /Everything Rekindle needs is set/);
  assert.doesNotMatch(await (await get('/invoices')).text(), /Invoice product not set/);
});

test('API keys: shown once, listed by prefix, and each belongs to one person', async () => {
  const key = await makeKey('Jordan · Ember', 'jsmith@examplecapital.com', 'time');
  assert.match(key, /^rk_/);
  const settings = await (await get('/settings')).text();
  assert.match(settings, new RegExp(`<code>${key.slice(0, 9)}…</code>`));
  assert.doesNotMatch(settings, new RegExp(key)); // never shown again
  assert.match((await post('/settings/api-keys', { name: '', email: 'x', scope: 'time' })).headers.get('location'), /key=bad/);
});

test('MCP: initialize, tools by scope, and a time key logs only its owner\'s time', async () => {
  const key = await makeKey('Jordan', 'jsmith@examplecapital.com', 'time');
  assert.equal((await rpc(null, 'initialize', {})).status, 401);
  assert.equal((await rpc('rk_nope_nope_nope', 'ping')).status, 401);
  const init = (await rpc(key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).body.result;
  assert.equal(init.protocolVersion, '2025-06-18');
  assert.deepEqual(init.capabilities, { tools: { listChanged: false } });
  assert.equal((await rpc(key, 'notifications/initialized')).status, 202); // id-less → 202, no body
  const tools = (await rpc(key, 'tools/list')).body.result.tools.map((t) => t.name);
  assert.deepEqual(tools, ['log_time', 'list_time', 'list_deals']); // no unbilled amounts on a time key
  assert.equal((await rpc(key, 'nope/method')).body.error.code, -32601);
  assert.equal((await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${key}` } })).status, 405);

  const deals = await call(key, 'list_deals', { search: 'fund' });
  assert.match(deals.content[0].text, /Fund II \(Allocation, split across owners\)/);

  const logged = await call(key, 'log_time', { entry_date: '2026-12-09', hours: 2.5, deal: 'Fund I', description: 'Lender call', tags: { Class: 'Private Equity' } });
  assert.ok(!logged.isError, logged.content[0].text);
  assert.match(logged.content[0].text, /Saved 1 time entry \(2.5 hrs\), waiting for an admin to post:\n2026-12-09 · Jordan Smith · 2.5 hrs · Fund I$/);
  assert.equal(logged.structuredContent.entries[0].costCents, undefined); // no costs on a time key
  const again = await call(key, 'log_time', { entry_date: '2026-12-09', hours: 2.5, deal: 'Fund I', description: 'Lender call', tags: { Class: 'Private Equity' } });
  assert.match(again.content[0].text, /Nothing new to save.\n1 already logged, skipped./);
  const other = await call(key, 'log_time', { entry_date: '2026-12-09', hours: 1, deal: 'Fund I', employee_email: 'akhan@examplecapital.com' });
  assert.equal(other.isError, true);
  assert.match(other.content[0].text, /logs time for jsmith@examplecapital.com only/);
  const bad = await call(key, 'log_time', { entry_date: '2026-12-09', hours: 30, deal: 'Nowhere' });
  assert.match(bad.content[0].text, /Nothing was saved:\nEntry 1: 30 hours in one day/);
  assert.equal((await call(key, 'unbilled_by_deal', {})).isError, true);

  // Key in the URL, for connectors that only take one.
  const viaUrl = (await rpc(null, 'tools/call', { name: 'list_time', arguments: {} }, { path: `/mcp/${key}` })).body.result;
  assert.match(viaUrl.content[0].text, /1 entry, 2.5 hrs:\n2026-12-09 · Jordan Smith · 2.5 hrs · Fund I · waiting to post · Lender call/);
  // The entry is Jordan's: imported by him, waiting on the Time screen.
  assert.match(await (await get('/time')).text(), /Lender call<div class="small muted">Private Equity<\/div>/);
});

test('MCP admin key: anyone\'s time with costs, and unbilled by deal', async () => {
  const key = await makeKey('Finance', 'david@campfire.ai', 'admin');
  assert.ok((await rpc(key, 'tools/list')).body.result.tools.some((t) => t.name === 'unbilled_by_deal'));
  const r = await call(key, 'log_time', { entries: [{ entry_date: '2026-12-10', hours: 4, deal: 'Fund II', employee_email: 'akhan@examplecapital.com', description: 'QoE' }] });
  assert.match(r.content[0].text, /Aisha Khan · 4 hrs · Fund II · \$560.00 at cost/);
  const list = await call(key, 'list_time', {});
  assert.match(list.content[0].text, /^2 entries, 6.5 hrs, \$1,022.50 at cost:/);
  const unbilled = await call(key, 'unbilled_by_deal', { deal: 'fund ii' });
  assert.match(unbilled.content[0].text, /^Fund II: \$12,000.00 unbilled \(1 line\), oldest 2026-11-06, waiting for approval$/);
});

test('posting time uses the saved workspace settings over Render variables', async () => {
  const ids = [...(await (await get('/time')).text()).matchAll(/name="entry" value="(\d+)"/g)].map((m) => m[1]);
  const form = new URLSearchParams({ date: '2026-12-11', confirm: 'yes' });
  for (const id of ids) form.append('entry', id);
  assert.equal((await post('/time/post', form)).headers.get('location'), '/time?posted=complete');
  const je = sent.jes.at(-1);
  assert.ok(je.transactions.filter((t) => t.credit_amount).every((t) => t.account === RECOVERY)); // not the Render variable (1)
  assert.ok(je.transactions.filter((t) => t.debit_amount).every((t) => t.account === UNBILLED && t.tags.some((x) => x.id === TIME_CATEGORY)));
  const unbilled = await call(await makeKey('F2', 'david@campfire.ai', 'admin'), 'unbilled_by_deal', { deal: 'Fund I' });
  assert.match(unbilled.content[0].text, /incl. 2.5 hrs of time = \$462.50/);
});

test('revoked keys stop working; the time API takes personal keys too', async () => {
  const key = await makeKey('Temp', 'akhan@examplecapital.com', 'time');
  const send = (body, k = key) => fetch(`${base}/api/time`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const mine = await (await send({ entries: [{ entry_date: '2026-12-11', hours: 1, deal: 'Deal XYZ', description: 'Call' }] })).json();
  assert.equal(mine.saved, 1); // logged as the key's owner, no email needed
  assert.equal((await send({ entries: [{ entry_date: '2026-12-11', hours: 1, deal: 'Deal XYZ', employee_email: 'jsmith@examplecapital.com' }] })).status, 403);
  const settings = await (await get('/settings')).text();
  const id = [...settings.matchAll(/name="id" value="(\d+)"/g)].map((m) => m[1])[0];
  await post('/settings/api-keys/revoke', { id });
  assert.equal((await rpc(key, 'ping')).status, 401);
  assert.equal((await send({ entries: [] })).status, 401);
});

test('a shared connector key (Ember) logs anyone\'s time, always told whose, hours only', async () => {
  const key = await makeKey('Ember', 'david@campfire.ai', 'shared');
  const tools = (await rpc(key, 'tools/list')).body.result.tools.map((t) => t.name);
  assert.deepEqual(tools, ['log_time', 'list_time', 'list_deals']);
  const nobody = await call(key, 'log_time', { entry_date: '2026-12-12', hours: 1, deal: 'Fund I' });
  assert.equal(nobody.isError, true);
  assert.match(nobody.content[0].text, /Say whose time this is/);
  // An EA logs for two people.
  const r = await call(key, 'log_time', { entries: [
    { entry_date: '2026-12-12', hours: 1.5, deal: 'Fund I', employee_email: 'jsmith@examplecapital.com', description: 'EA logged A' },
    { entry_date: '2026-12-12', hours: 2, deal: 'Deal XYZ', employee_name: 'Aisha Khan', description: 'EA logged C' },
  ] });
  assert.ok(!r.isError, r.content[0].text);
  assert.match(r.content[0].text, /Saved 2 time entries/);
  assert.doesNotMatch(r.content[0].text, /\$/); // hours only
  const list = await call(key, 'list_time', { employee_email: 'akhan@examplecapital.com' });
  assert.match(list.content[0].text, /Aisha Khan · 2 hrs · Deal XYZ · waiting to post · EA logged C/);
  assert.doesNotMatch(list.content[0].text, /\$/);
  assert.equal((await call(key, 'unbilled_by_deal', {})).isError, true);
  // The Time screen says who it's for and that it came via Ember.
  assert.match(await (await get('/time')).text(), /Aisha Khan<div class="small muted">akhan@examplecapital.com<\/div><div class="small muted">Logged via Ember<\/div>/);
  // Ember says who asked: shown as "Logged via Ember by …" (Rekindle can't check it).
  const tools2 = (await rpc(key, 'tools/list')).body.result.tools;
  assert.ok(tools2.find((t) => t.name === 'log_time').inputSchema.properties.logged_by);
  const ea = await call(key, 'log_time', { entry_date: '2026-12-13', hours: 0.5, deal: 'Fund I', employee_email: 'jsmith@examplecapital.com', description: 'EA logged with name', logged_by: 'Pat Lee <pat@examplecapital.com>\n' });
  assert.ok(!ea.isError, ea.content[0].text);
  assert.match(await (await get('/time')).text(), /Logged via Ember by Pat Lee &lt;pat@examplecapital.com&gt;<\/div>/);
  // The time API: same rules, no costs back.
  const api = await (await fetch(`${base}/api/time`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: [{ entry_date: '2026-12-12', hours: 1, deal: 'Fund I', employee_email: 'akhan@examplecapital.com' }] }) })).json();
  assert.equal(api.saved, 1);
  assert.equal(api.costCents, undefined);
});
