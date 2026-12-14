// Document review: attachments beside their lines.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { normalizeAttachment, attachmentsOf, sniffType, createAttachmentService, safeFilename } from '../src/attachments.js';
import { sourceGroups, reviewPage, readReviewFilters } from '../src/review-ui.js';
import { queuePage } from '../src/ui.js';
import { planBills } from '../src/engine.js';
import { effectiveConfig } from '../src/setup.js';

const bills = JSON.parse(readFileSync(new URL('./fixtures/ABC_261106.json', import.meta.url), 'utf8'));
const config = effectiveConfig(JSON.parse(readFileSync(new URL('../config/rekindle.json', import.meta.url), 'utf8')));
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const HTMLFILE = Buffer.from('<html><script>alert(1)</script></html>');

test('attachments are read from the shapes Campfire uses', () => {
  assert.deepEqual(normalizeAttachment({ id: 7, name: 'inv.pdf', content_type: 'application/pdf', size: 10, created_at: 'x' }), { id: 7, name: 'inv.pdf', type: 'application/pdf', size: 10, createdAt: 'x' });
  assert.equal(normalizeAttachment({ file: { id: 8, file_name: 'Receipt 1.jpg' } }).name, 'Receipt 1.jpg');
  assert.equal(normalizeAttachment(9).id, 9);
  assert.equal(normalizeAttachment({ id: 10, is_deleted: true }), null);
  assert.equal(attachmentsOf({ lines: [] }), null, 'no attachments field = unknown, not none');
  assert.deepEqual(attachmentsOf({ attachments: [] }), []);
});

test('only PDFs and images are shown inline, by their bytes', () => {
  assert.equal(sniffType(PDF), 'application/pdf');
  assert.equal(sniffType(PNG), 'image/png');
  assert.equal(sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffType(HTMLFILE), null);
  assert.equal(sniffType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(safeFilename('a"b\r\n.pdf'), 'a_b_.pdf');
});

test('the service serves only files on billback records, and caches by file id', async () => {
  const bill = { id: 1, lines: [{ account_number: '13190' }], attachments: [{ id: 50, name: 'inv.pdf' }] };
  const other = { id: 2, lines: [{ account_number: '6000' }], attachments: [{ id: 60, name: 'x.pdf' }] };
  let downloads = 0;
  const svc = createAttachmentService({
    unbilledAccountNumber: '13190',
    api: {
      getBill: async (id) => ({ 1: bill, 2: other })[id] || null,
      getJournalEntry: async () => null,
      fileDownloadUrl: async (id) => `https://s3.example/${id}`,
      fetchFileBytes: async () => { downloads++; return PDF; },
    },
  });
  assert.deepEqual((await svc.list('bill', 1)).attachments.map((a) => a.id), [50]);
  const f = await svc.file('bill', 1, 50);
  assert.equal(f.type, 'application/pdf');
  await svc.file('bill', 1, 50);
  assert.equal(downloads, 1, 'second view comes from the cache');
  await assert.rejects(svc.file('bill', 1, 60), /not on this record/);
  await assert.rejects(svc.list('bill', 2), /Not a billback record/);
  await assert.rejects(svc.list('invoice', 1), /unknown record type/);
});

test('review groups lines by bill and warns when there is no backup', () => {
  const b = structuredClone(bills);
  b[0].attachments = [];
  const plan = planBills(b, config);
  const groups = sourceGroups(plan.lines);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 0);
  assert.equal(groups[0].lines.length, plan.lines.length);
  const ctx = { config, plan, demo: true, write: false, loadedAt: 'now' };
  const page = reviewPage(ctx, readReviewFilters(new URLSearchParams()), { attachments: [] });
  assert.match(page, /No backup/);
  assert.match(page, /can still be approved and invoiced/);
  // With no attachments field the count is unknown, not a warning.
  const unknown = reviewPage({ ...ctx, plan: planBills(bills, config) }, readReviewFilters(new URLSearchParams()), null);
  assert.match(unknown, /📎 \?/);
});

test('the Billback Queue opens a pop-up per bill', () => {
  const b = structuredClone(bills);
  b[0].attachments = [];
  const plan = planBills(b, config);
  const page = queuePage({ config, plan, demo: true, write: false, loadedAt: 'now' });
  assert.match(page, /<dialog class="docs" id="docs"/);
  assert.match(page, new RegExp(`<template id="src-bill:${b[0].id}" data-kind="bill" data-id="${b[0].id}" data-expects="1" data-count="0">`));
  assert.equal((page.match(/<tr class="openable" data-src="bill:/g) || []).length, plan.lines.length);
  assert.match(page, /class="small docs-link"[^>]*>No backup<\/a>/);
  assert.match(page, /\/static\/docs\.js/);
  assert.ok(!page.includes('Document review</span>'), 'no separate tab in the menu');
});

test('file names and bill values are escaped on the review screen', () => {
  const b = structuredClone(bills);
  b[0].bill_number = '"><img src=x onerror=alert(1)>';
  const ctx = { config, plan: planBills(b, config), demo: true, write: false, loadedAt: 'now' };
  const page = reviewPage(ctx, readReviewFilters(new URLSearchParams()), { attachments: [{ id: 1, name: '<script>x</script>.pdf' }, { id: 2, name: 'b.pdf' }] });
  assert.ok(!page.includes('<img src=x'));
  assert.ok(!page.includes('<script>x</script>'));
});

// ---- End to end against a stand-in Campfire.
const live = structuredClone(bills[0]);
live.attachments = [{ id: 501, name: 'ABC invoice.pdf' }, { id: 502, name: 'notes.html' }];
const files = { 501: PDF, 502: HTMLFILE };
const fake = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/coa/api/v1/bill') return res.end(JSON.stringify({ count: 1, results: [live] }));
  if (url.pathname === `/coa/api/v1/bill/${live.id}`) return res.end(JSON.stringify(live));
  const m = url.pathname.match(/^\/ca\/api\/file\/(\d+)\/temp-download-url$/);
  if (m) return res.end(JSON.stringify({ url: `http://localhost:${fake.address().port}/s3/${m[1]}` }));
  const s = url.pathname.match(/^\/s3\/(\d+)$/);
  if (s && files[s[1]]) return res.end(files[s[1]]);
  if (url.pathname === '/coa/api/tag' || url.pathname === '/coa/api/v1/tag' || url.pathname === '/coa/api/v1/invoice') return res.end(JSON.stringify({ count: 0, results: [] }));
  res.statusCode = 404; res.end();
});

let base, server, makeSession;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    CAMPFIRE_API_KEY: 'fake', CAMPFIRE_BASE_URL: `http://localhost:${fake.address().port}`,
    REKINDLE_ADMIN_TOKEN: 'tok', SESSION_SECRET: 'test-secret', REKINDLE_ADMINS: 'david@campfire.ai', REKINDLE_ALLOWED_DOMAIN: 'campfire.ai',
  });
  delete process.env.DATABASE_URL;
  delete process.env.REKINDLE_DEMO;
  ({ makeSession } = await import('../src/session.js'));
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fake.close(); });
const cookie = () => `rekindle_session=${makeSession({ email: 'david@campfire.ai', name: 'David', via: 'google' })}`;
const get = (path, c = cookie()) => fetch(base + path, { headers: c ? { cookie: c } : {}, redirect: 'manual' });

test('review screen and files need sign-in', async () => {
  assert.equal((await get('/review', null)).status, 303);
  assert.equal((await get(`/review/file?kind=bill&id=${live.id}&file=501`, null)).status, 401);
});

test('review screen shows the bill with its document beside it', async () => {
  const r = await get('/review');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /frame-src 'self'/);
  const page = await r.text();
  assert.match(page, /Document review/);
  assert.match(page, /📎 2/);
  assert.match(page, new RegExp(`<iframe class="doc" title="ABC invoice.pdf" src="/review/file\\?kind=bill&amp;id=${live.id}&amp;file=501&amp;t=[^"]+"`), 'the frame carries the view pass');
  assert.ok(!page.includes('<img alt="ABC invoice.pdf"'), 'a PDF goes in a frame, not an image tag');
  assert.match(page, /notes\.html/, 'second file is a tab');
});

test('a PDF is served inline; an HTML attachment is never rendered', async () => {
  const pdf = await get(`/review/file?kind=bill&id=${live.id}&file=501`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^inline/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

  const h = await get(`/review/file?kind=bill&id=${live.id}&file=502`);
  const body = await h.text();
  assert.match(body, /can't be shown here/);
  assert.ok(!body.includes('alert(1)'));
  const dl = await get(`/review/file?kind=bill&id=${live.id}&file=502&download=1`);
  assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
  assert.match(dl.headers.get('content-disposition'), /^attachment; filename="notes\.html"/);
});

test('a file that is not on the bill is refused', async () => {
  assert.equal((await get(`/review/file?kind=bill&id=${live.id}&file=999`)).status, 404);
  const j = await get(`/review/attachments?kind=bill&id=${live.id}`);
  assert.deepEqual((await j.json()).attachments.map((a) => a.id), [501, 502]);
});

test('inside Campfire without a cookie, the page view pass loads the documents (read-only)', async () => {
  const { makeViewToken } = await import('../src/session.js');
  const page = await (await get('/')).text();
  const t = page.match(/data-t="([^"]+)"/)[1];
  assert.ok(t, 'the queue carries a view pass');
  const pass = encodeURIComponent(t.replace(/&amp;/g, '&'));
  assert.equal((await get(`/review/attachments?kind=bill&id=${live.id}&t=${pass}`, null)).status, 200);
  assert.equal((await get(`/review/file?kind=bill&id=${live.id}&file=501&t=${pass}`, null)).status, 200);
  // A session cookie value isn't a view pass, and a view pass isn't a sign-in.
  const sessionValue = cookie().split('=')[1];
  assert.equal((await get(`/review/file?kind=bill&id=${live.id}&file=501&t=${encodeURIComponent(sessionValue)}`, null)).status, 401);
  assert.equal((await get('/', `rekindle_session=${makeViewToken({ email: 'david@campfire.ai', name: 'D', via: 'google' })}`)).status, 303);
  assert.equal((await get('/review/file?kind=bill&id=1&file=501&t=garbage', null)).status, 401);
});

test('PDF.js ships with Rekindle for drawing PDFs inside Campfire', async () => {
  const lib = await get('/static/pdfjs/pdf.min.mjs', null);
  assert.equal(lib.status, 200);
  assert.match(lib.headers.get('content-type'), /javascript/);
  assert.equal((await get('/static/pdfjs/wasm/openjpeg.wasm', null)).headers.get('content-type'), 'application/wasm');
  assert.equal((await get('/static/pdfjs/standard_fonts/LiberationSans-Regular.ttf', null)).status, 200);
  assert.equal((await get('/static/pdfjs/..%2Fdocs.js', null)).status, 404);
  assert.equal((await get('/static/pdfjs/.hidden', null)).status, 404);
  const page = await get('/');
  assert.match(page.headers.get('content-security-policy'), /font-src 'self' data:/);
});
