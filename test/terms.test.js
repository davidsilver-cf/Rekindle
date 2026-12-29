// Payment terms: read from the customer in Campfire, used on its invoices and PDFs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { planBills } from '../src/engine.js';
import { prepareInvoice, termsFor, termsBranding } from '../src/invoicing.js';
import { invoiceData } from '../src/invoice-pdf.js';

const config = JSON.parse(readFileSync(new URL('../config/rekindle.json', import.meta.url), 'utf8'));
const bills = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'));
const vendors = {
  1: { id: 1, payment_term: 501 },
  2: { id: 2, payment_term: null, terms: 'net_45' },
  3: { id: 3, payment_term: null, terms: null },
  4: { id: 4, payment_term: 999, payment_term_name_display: 'Net 60' }, // not in the list
  5: { id: 5, payment_term: 998, payment_term_name_display: 'Quarterly' }, // days can't be told
  6: { id: 6, payment_term: 502 },
};
let createdBody = null;
const fake = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (url.pathname === '/coa/api/payment-term') {
      return json(200, { results: [
        { id: 500, name: '2% 10 Net 30', payment_due_days: 30, discount_percentage: '2.00', active: true, applies_to_invoices: true },
        { id: 503, name: 'Net 30 (bills)', payment_due_days: 30, active: true, applies_to_invoices: false },
        { id: 501, name: 'Net 30', payment_due_days: 30, discount_percentage: null, active: true, applies_to_invoices: true },
        { id: 502, name: 'Due on Receipt', payment_due_days: 0, active: true, applies_to_invoices: true },
      ] });
    }
    if (url.pathname === '/coa/api/vendor' && req.method === 'POST') { createdBody = JSON.parse(body); return json(201, { id: 7, ...createdBody }); }
    const m = url.pathname.match(/^\/coa\/api\/vendor\/(\d+)$/);
    if (m && vendors[m[1]]) return json(200, vendors[m[1]]);
    return json(404, {});
  });
});
let cf;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, { CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}` });
  delete process.env.DATABASE_URL;
  cf = await import('../src/campfire.js');
});
after(() => fake.close());

test("a customer's terms are read from Campfire, by ID or by code", async () => {
  assert.deepEqual(await cf.customerTerms(1), { name: 'Net 30', days: 30, payment_term: 501 });
  assert.deepEqual(await cf.customerTerms(2), { name: 'Net 45', days: 45, terms: 'net_45' });
  assert.equal(await cf.customerTerms(3), null);
  assert.deepEqual(await cf.customerTerms(4), { name: 'Net 60', days: 60, payment_term: 999 });
  assert.equal(await cf.customerTerms(5), null);
  assert.deepEqual(await cf.customerTerms(6), { name: 'Due on Receipt', days: 0, payment_term: 502 });
});

test('a new customer gets the plain Net 30 term, not a discount or bills-only one', async () => {
  const made = await cf.createCustomer({ name: 'Ember Co' });
  assert.equal(createdBody.payment_term, 501);
  assert.equal(createdBody.terms, 'net_30');
  assert.equal(made.termsSet, true);
});

test("the invoice and its PDF follow the customer's terms from the invoice date", () => {
  const plan = planBills(bills, config);
  const customer = plan.customers[0];
  const args = { customer, plan, config: { ...config, invoice: { ...config.invoice, productId: 777 } }, date: '2026-12-14', ref: 'RK-T' };
  const terms = { name: 'Net 30', days: 30, payment_term: 501 };
  const prep = prepareInvoice({ ...args, terms });
  assert.equal(prep.request.due_date, '2027-01-13');
  assert.equal(prep.request.payment_term, 501);
  assert.equal(prep.run.due_date, '2027-01-13');
  assert.deepEqual(prep.run.payload.pdfInput.terms, terms); // so a rebuilt PDF keeps them
  const pdf = invoiceData({ customer, plan, branding: { ...config.invoice, ...termsBranding(terms) }, invoice: { date: '2026-12-14' } });
  assert.equal(pdf.terms, 'Net 30');
  assert.equal(pdf.due, '2027-01-13');
  // No terms on the customer: as before.
  const bare = prepareInvoice(args).request;
  assert.equal(bare.due_date, '2026-12-14');
  assert.ok(!('payment_term' in bare) && !('terms' in bare));
});

test("terms that can't be read never block an invoice", async () => {
  const customer = { customer: { customerId: 1 } };
  assert.equal(await termsFor(customer, { api: { customerTerms: async () => { throw new Error('403'); } } }), null);
});
