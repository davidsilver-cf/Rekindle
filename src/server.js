// Rekindle web service (Render).
// Screens (sign in with Google, or with REKINDLE_ADMIN_TOKEN as an admin):
//   GET  /                 Billback Queue
//   GET  /deals            Deals & Allocations (admins set each deal's approver)
//   GET  /approvals        Approve or send back, per deal
//   GET  /invoices         Invoice preview
//   POST /run-now          Stamp pending lines (only when REKINDLE_WRITE=true)
//   GET  /review           Each bill's lines beside its attachments (the queue's pop-up without script)
// Machine endpoints:
//   GET  /health                          is it up, and is writing on?
//   GET  /dry-run?token=…[&bill=NUMBER]   text report
//   POST /run?token=…                     process all bills with lines to bill back, paid or not (backfill)
//   POST /webhooks/campfire               Bill and JournalEntry created / updated from Campfire
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { listJournalLines, listBills, getBill, updateBill, createInvoice, uploadFile, getInvoice, updateInvoice, createJournalEntry, listExpenseAccounts, listTags, createTag, createCustomer, customerTerms, findCustomerByName, entityInvoiceMessage, listInvoices, entityLogo, fetchLogo, renameTag, retireTag, tagUsage } from './campfire.js';
import { dashboardData } from './dashboard.js';
import { dashboardPage, dashboardCsv } from './dashboard-ui.js';
import { validateNewDeal, createDeal, ensureCompany, ensureDealTag } from './newdeal.js';
import { waitingLines, prepareReclass, startReclass, advanceReclass, todayISO, matchAccount } from './reclass.js';
import { processBills } from './process.js';
import { planBills, planLine, customersFor } from './engine.js';
import { formatPlan } from './report.js';
import { journalBills, linesOfEntry, JOURNAL_BASE } from './journals.js';
import { verifySignature } from './webhook.js';
import { loadConfig, writeEnabled, demoMode } from './config.js';
import { validateSetup, validateOwners } from './setup.js';
import { lineKey, apiKeyCreatedPage, queuePage, dealsPage, approvalsPage, invoicesPage, confirmInvoicesPage, loginPage, readFilters, settingsPage, panelPage, linkPage, reclassPage, confirmReclassPage, newDealPage, allocationsPage, deleteDealPage, importPage, timePage, timeImportPage, confirmTimePostPage } from './ui.js';
import { planImport, templateCsv, readUpload, looksLikeExcel, resolveCreated } from './import.js';
import { planTimeImport, timeTemplateCsv, importTagGroups, timeBills, timeSettings, settingsProblems, startTimePost, prepareTimePost } from './time.js';
import { listEmployees, listTagGroups, listAccounts, getJournalEntry, fileDownloadUrl, fetchFileBytes } from './campfire.js';
import { createAttachmentService, safeFilename } from './attachments.js';
import { reviewPage, readReviewFilters, selectedGroup, notPreviewablePage } from './review-ui.js';
import { callerFor, keyFrom, newKey, SCOPES } from './apikeys.js';
import { handleMessage, cleanLoggedBy } from './mcp.js';
import { FIELDS, setupCheck, findInCampfire, readSettingsForm, SETTINGS_KEY } from './workspace.js';
import { makeViewToken, readViewToken, SESSION_COOKIE, makeSession, readSession, sessionCookie, cookieValue, isAdmin, allowedToSignIn, allowedWorkspace, linkedEmail, LINK_COOKIE, makeLinkToken, readLinkToken, isUnlinkedCampfireUser, setSettingsAdmins, envAdmins } from './session.js';
import { googleConfigured, startLogin, finishLogin } from './google.js';
import { oauthConfigured, startAuth, finishAuth, verifyContext, revoke, discovery } from './campfire-oauth.js';
import { connectionLoaded, connection, saveConnection, clearConnection, loadConnection, fallbacks } from './campfire.js';
import { getStore, StoreError, ShareTakenError } from './store.js';

const campfireApi = { createInvoice, uploadFile, getBill, updateBill, getInvoice, updateInvoice, createJournalEntry, entityInvoiceMessage, entityLogo, fetchLogo, customerTerms };
import { dealGroups, withStatus, groupForPicks, wholeDeal, undecidedLines, canDecide, customerReady, groupsInDates, inBillDates, approvedLineIds } from './approvals.js';
import { startInvoice, advanceRun, prepareInvoice, retagRun, paymentInfoFor, termsFor, termsBranding, logoFor, rebuildPdf, todayET, productId } from './invoicing.js';
import { buildInvoicePdf, invoiceFilename } from './invoice-pdf.js';

const STATIC = {
  '/static/invoices.js': { file: '../public/invoices.js', type: 'text/javascript; charset=utf-8' },
  '/static/approvals.js': { file: '../public/approvals.js', type: 'text/javascript; charset=utf-8' },
  '/static/queue.js': { file: '../public/queue.js', type: 'text/javascript; charset=utf-8' },
  '/static/docs.js': { file: '../public/docs.js', type: 'text/javascript; charset=utf-8' },
  '/static/deals.js': { file: '../public/deals.js', type: 'text/javascript; charset=utf-8' },
  '/static/dashboard.js': { file: '../public/dashboard.js', type: 'text/javascript; charset=utf-8' },
  '/static/link.js': { file: '../public/link.js', type: 'text/javascript; charset=utf-8' },
  '/static/newdeal.js': { file: '../public/newdeal.js', type: 'text/javascript; charset=utf-8' },
  // The Rekindle flame as the browser-tab icon (/favicon.ico for browsers that ask for it directly).
  '/favicon.svg': { file: '../public/favicon.svg', type: 'image/svg+xml' },
  '/favicon.ico': { file: '../public/favicon.svg', type: 'image/svg+xml' },
};
const BILL_TOPICS = new Set(['Bill.created', 'Bill.updated']);
const JOURNAL_TOPICS = new Set(['JournalEntry.created', 'JournalEntry.updated']);
const OAUTH_COOKIE = 'rekindle_oauth';
const CF_COOKIE = 'rekindle_cf';
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;


// Card charges and other journal entries on 13190, as bills (see journals.js).
async function toJournalBills(lines, config) {
  const store = await getStore();
  const [ownEntries, rows] = await Promise.all([store.ownEntries(), store.recordedLines(JOURNAL_BASE)]);
  const recorded = new Map();
  for (const r of rows) recorded.set(r.bill_id, [...(recorded.get(r.bill_id) || []), r.line_id]);
  return journalBills(lines, config, { ownEntries, recorded });
}
// If Campfire won't list them, the bills still load and the queue says so.
async function loadJournalBills(config, notes) {
  const account = timeSettings(config).unbilledAccountId;
  if (!account) { notes.journalError = "13190's Campfire ID isn't set (Settings → Workspace setup)."; return []; }
  let lines;
  try { lines = await listJournalLines(account); } catch (err) {
    console.log(JSON.stringify({ event: 'journal_lines_failed', error: err.message }));
    notes.journalError = err.message;
    return [];
  }
  return toJournalBills(lines, config);
}

async function loadBills(q, notes = {}) {
  const bills = demoMode()
    ? JSON.parse(await readFile(new URL('../test/fixtures/ABC_261106.json', import.meta.url), 'utf8'))
    : await listBills({ q });
  // Posted time entries are billed back like bill lines (see time.js).
  if (!q) {
    const store = await getStore();
    const posted = store.postedTimeEntries ? await store.postedTimeEntries() : [];
    if (posted.length) bills.push(...timeBills(posted, await loadConfig()));
    if (!demoMode()) bills.push(...await loadJournalBills(await loadConfig(), notes));
  }
  return bills;
}

// Document review: attachments on bills and journal entries, one service per
// unbilled account number (it holds the file cache). Demo mode reads the
// fixture bills, which have no files.
let attachmentSvc = null;
async function attachmentService() {
  const config = await loadConfig();
  const account = config.unbilledAccountNumber;
  if (attachmentSvc?.account === account) return attachmentSvc.svc;
  const api = demoMode()
    ? { getBill: async (id) => (await loadBills()).find((b) => b.id === id) || null, getJournalEntry: async () => null, fileDownloadUrl: async () => { throw new Error('Demo data has no files'); }, fetchFileBytes }
    : { getBill, getJournalEntry, fileDownloadUrl, fetchFileBytes };
  attachmentSvc = { account, svc: createAttachmentService({ api, unbilledAccountNumber: account }) };
  return attachmentSvc.svc;
}
const reviewError = (err) => (err.status === 404 ? 'not found in Campfire, or not a billback record' : err.message);

// Invoices carrying a Deals tag, for the Deals screen's dashboard (cached 2
// minutes in campfire.js). A refusal shows as a note, never a broken page.
async function dealInvoices() {
  if (demoMode()) return { invoices: [] };
  try {
    return { invoices: await listInvoices({ keepGroup: (await loadConfig()).tagGroups.deals }) };
  } catch (err) {
    console.log(JSON.stringify({ event: 'deal_invoices_failed', error: err.message }));
    return { invoices: [], invoicesError: err.message };
  }
}

// Tag groups and their tags, for the time import's tag columns. Never blocks
// an import: if Campfire won't list them, the columns just aren't offered.
let tagGroupCache = null;
async function loadTimeTagGroups(config, { fresh = false } = {}) {
  if (demoMode()) return [];
  if (!fresh && tagGroupCache && tagGroupCache.at > Date.now() - 300_000) return tagGroupCache.rows;
  try {
    const groups = importTagGroups(await listTagGroups(), config);
    const rows = await Promise.all(groups.map(async (g) => ({ ...g, tags: (await listTags(g.id)).map((t) => ({ id: Number(t.id), name: t.name })) })));
    tagGroupCache = { at: Date.now(), rows };
    return rows;
  } catch (err) {
    console.log(JSON.stringify({ event: 'tag_groups_failed', error: err.message }));
    return tagGroupCache?.rows || [];
  }
}

// Employees (Campfire vendors) with their Hourly Cost Rate, for time.
async function loadEmployees(config, { fresh = false } = {}) {
  if (demoMode()) return config.time?.demoEmployees || [];
  return listEmployees({ rateField: timeSettings(config).rateField, fresh });
}

function safeEqual(want, got) {
  if (!want || !got) return false;
  const a = Buffer.from(String(want));
  const b = Buffer.from(String(got));
  return a.length === b.length && timingSafeEqual(a, b);
}

const currentUser = (req) => readSession(cookieValue(req, SESSION_COOKIE));

// Machine endpoints (/dry-run, /run): the access token, or a signed-in admin.
function machineOk(url, req) {
  const want = process.env.REKINDLE_ADMIN_TOKEN;
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return safeEqual(want, url.searchParams.get('token')) || safeEqual(want, bearer) || isAdmin(currentUser(req));
}

// Who may show Rekindle inside a frame: Rekindle itself and Campfire.
const frameAncestors = () => process.env.REKINDLE_FRAME_ANCESTORS || "'self' https://*.meetcampfire.com https://meetcampfire.com https://*.campfire.ai";

// Shown inside Campfire (a panel or navigation entry)?
const isEmbedded = (req, url) => req.headers['sec-fetch-dest'] === 'iframe' || url.searchParams.get('embed') === '1';

// Refuse form posts that come from another site (the session cookie is
// SameSite=None so it works inside Campfire).
function crossSitePost(req) {
  if (req.method !== 'POST') return false;
  // Browsers say where a request came from; trust that first.
  const site = req.headers['sec-fetch-site'];
  if (site) return site === 'cross-site';
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return false;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return origin !== `${proto}://${req.headers.host}`;
}

// The Rekindle user for a verified Campfire context: by email when Campfire
// sends one, else by Campfire user ID within an allowed workspace, as the
// email that ID is linked to (REKINDLE_CAMPFIRE_USERS, or linked by the
// person themselves), else as an unlinked Campfire user.
async function contextUser(who) {
  if (who.email) return allowedToSignIn(who.email) ? { email: who.email, name: who.name, via: 'campfire', campfireUserId: who.userId } : null;
  if (who.userId == null || !allowedWorkspace(who.workspace)) return null;
  const linked = await linkedFor(who.userId);
  if (linked) return { email: linked, name: linked, via: 'campfire', campfireUserId: who.userId, workspace: who.workspace };
  return { email: `campfire-user-${who.userId}`, name: `Campfire user ${who.userId}`, via: 'campfire', campfireUserId: who.userId, workspace: who.workspace };
}
async function linkedFor(campfireUserId) {
  const fromEnv = linkedEmail(campfireUserId);
  if (fromEnv) return fromEnv;
  try {
    const l = await (await getStore()).getUserLink(campfireUserId);
    return l && allowedToSignIn(l.email) ? l.email : null;
  } catch { return null; }
}

// After a sign-in in a tab opened by "Link my account": tie the Campfire user to this email.
const campfireSignIn = () => oauthConfigured() && process.env.REKINDLE_CAMPFIRE_SIGNIN === 'true';
const linkUrlFor = (user, req) => (isUnlinkedCampfireUser(user) ? `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}/link/start?t=${encodeURIComponent(makeLinkToken(user))}` : null);
const linkPending = (req) => readLinkToken(cookieValue(req, LINK_COOKIE));
const clearLink = (req) => `${LINK_COOKIE}=; HttpOnly; Path=/; Max-Age=0${req.headers['x-forwarded-proto'] === 'https' ? '; Secure; SameSite=Lax' : '; SameSite=Lax'}`;

// Diagnostics for a cf_ctx that didn't verify: its header and claim names, never values.
function describeToken(t) {
  try {
    const [h, p] = String(t).split('.');
    return { header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')), claims: Object.keys(JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))) };
  } catch { return { shape: `${String(t).split('.').length} parts, ${String(t).length} chars` }; }
}

function send(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...(type.startsWith('text/html') ? { 'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'self'; connect-src 'self'; form-action 'self' https://accounts.google.com; frame-ancestors ${frameAncestors()}` } : {}),
    ...headers,
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2));
}
// Every page gets the person's choice on <html>: Auto (the default)
// adds Campfire's colors (class "cf"); data-theme forces light or dark, from
// Light/Dark or, under Auto, from Campfire's ?theme= (none = the device).
const html = (res, body, status = 200) => {
  let b = String(body);
  if ((res.rekindleTheme || 'campfire') === 'campfire') b = b.replace('<html lang="en">', '<html lang="en" class="cf">');
  if (res.rekindleMode) b = b.replace('<html lang="en"', `<html lang="en" data-theme="${res.rekindleMode}"`);
  return send(res, status, b, 'text/html; charset=utf-8');
};
const THEME_COOKIE = 'rekindle_theme';
const THEMES = ['light', 'dark', 'campfire'];
const modeOf = (v) => (v === 'light' || v === 'dark' ? v : null);
const redirect = (res, to, headers = {}) => { res.writeHead(303, { Location: to, ...headers }); res.end(); };

function readBody(req) {
  return readRawBody(req).then((b) => b.toString('utf8'));
}
function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleWebhook(req, res) {
  const rawBody = await readBody(req);
  const check = verifySignature({
    secret: process.env.CAMPFIRE_WEBHOOK_SECRET,
    timestamp: req.headers['campfire-webhook-request-timestamp'],
    signature: req.headers['campfire-webhook-signature-v1'],
    rawBody,
  });
  if (!check.ok) {
    console.log(JSON.stringify({ event: 'webhook_rejected', reason: check.reason }));
    return send(res, 401, 'invalid signature');
  }

  // Acknowledge first; Campfire shouldn't wait on our API calls.
  send(res, 200, 'ok');

  let payload;
  try { payload = JSON.parse(rawBody); } catch { return; }
  const journal = JOURNAL_TOPICS.has(payload.topic);
  if ((!journal && !BILL_TOPICS.has(payload.topic)) || !payload.data?.id) return;

  try {
    if (journal) {
      const found = await toJournalBills(linesOfEntry(await getJournalEntry(payload.data.id)), await loadConfig());
      if (found.length) await processBills(found);
      return;
    }
    // Re-read the bill so we act on its current state, not the event snapshot.
    const bill = await getBill(payload.data.id);
    await processBills([bill]);
  } catch (err) {
    console.log(JSON.stringify({ event: 'webhook_error', topic: payload.topic, id: payload.data.id, error: err.message }));
  }
}

async function screenContext(user) {
  const store = await getStore();
  const notes = {};
  const [config, bills, invoiced, reclassed] = await Promise.all([loadConfig(), loadBills(null, notes), store.invoicedShares(), store.reclassedLines()]);
  const plan = planBills(bills, config, { invoiced, reclassed });
  const [approvers, decisions, lineDecisions, runs, reclassAccounts, reclassRuns, timeReady] = await Promise.all([store.getApprovers(), store.latestDecisions(), store.latestLineDecisions(), store.listRuns(30), store.getReclassAccounts(), store.listReclass(30), store.listTimeEntries ? store.listTimeEntries({ status: 'imported' }).then((x) => x.filter((e) => !e.time_run_id).length) : 0]);
  const groups = withStatus(dealGroups(plan, config), approvers, decisions, lineDecisions).map((g) => ({ ...g, canDecide: canDecide(user, g) }));
  const readiness = new Map(plan.customers.map((c) => [c.customer.name, customerReady(c, plan, groups)]));
  return {
    config,
    plan,
    journalError: notes.journalError || null,
    reclass: { waiting: waitingLines(plan, reclassed), accounts: reclassAccounts, runs: reclassRuns },
    timeReady,
    groups,
    approvers,
    readiness,
    runs,
    productMissing: !(productId(config) > 0),
    productValue: config.saved?.['invoice.productId'] != null ? String(config.saved['invoice.productId']) : (process.env.REKINDLE_INVOICE_PRODUCT_ID || '').trim(),
    user,
    admin: isAdmin(user),
    storeKind: store.kind,
    demo: demoMode(),
    via: connection() ? 'Campfire app' : 'API key',
    write: writeEnabled(),
    loadedAt: new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET',
  };
}

// Record one decision on a deal's open lines, and log it.
async function saveDecision(store, user, g, decision, note, detail = {}) {
  const lineIds = g.openLines.map((l) => l.lineId);
  await store.recordDecision({
    dealsTagId: g.deal.dealsTagId, fingerprint: g.openPrint, decision, actorEmail: user.email,
    note, amountCents: g.openCents, lineIds, linePrints: Object.fromEntries(lineIds.map((id) => [id, g.linePrints[id]])),
  });
  await store.audit(user.email, decision, { deal: g.deal.dealsTag, amountCents: g.openCents, lines: lineIds, ...detail });
}

const n = (s, k) => Number(s.get(k)) || 0;
// Where a form may send you back to: only a Rekindle panel path.
const backTo = (form, fallback) => (/^\/campfire\/panel\/(bill|invoice)\/\d+$/.test(form.get('back') || '') ? form.get('back') : fallback);
// What happened to the lines ticked on Approvals.
function pickedFlash(s, done, skipped) {
  const back = s.get('decision') === 'sent_back';
  const lines = (k) => `${k} line${k === 1 ? '' : 's'}`;
  return { ok: done > 0 && !skipped, text: [
    done ? `${back ? 'Sent back' : 'Approved'} ${lines(done)} · $${(n(s, 'cents') / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}${s.has('noted') ? `, with your note on ${done === 1 ? 'it' : 'each'}` : ''}.` : '',
    skipped ? `${lines(skipped)} not ${back ? 'sent back' : 'approved'}: already approved, or changed while you were looking.` : '',
  ].filter(Boolean).join(' ') };
}
const noTermsNote = (url) => (url.searchParams.has('noterms') ? ' Campfire didn\'t keep Net 30 on a new customer; set its payment terms in Campfire under Settings → Payees.' : '');
const SCREENS = {
  '/reclass': (ctx, url) => {
    const s = url.searchParams;
    let flash = null;
    if (s.has('done')) {
      flash = { ok: n(s, 'failed') === 0 && n(s, 'held') === 0 && n(s, 'partial') === 0, text: [
        n(s, 'done') ? `Posted ${n(s, 'done')} reclass journal entr${n(s, 'done') === 1 ? 'y' : 'ies'} in Campfire and marked the lines Expensed.` : '',
        n(s, 'partial') ? `${n(s, 'partial')} posted but the lines weren't all marked; see Reclass history and press Retry.` : '',
        n(s, 'held') ? `${n(s, 'held')} need${n(s, 'held') === 1 ? 's' : ''} checking in Campfire; see Reclass history.` : '',
        n(s, 'failed') ? `${n(s, 'failed')} not posted; see Reclass history for why.` : '',
      ].filter(Boolean).join('\n') };
    } else if (s.has('nothing')) {
      flash = { ok: false, text: 'Select at least one line that is ready to reclass.' };
    } else if (s.has('problems')) {
      flash = { ok: false, text: s.get('problems') };
    } else if (s.has('retried')) {
      flash = { ok: s.get('retried') === 'complete', text: s.get('retried') === 'complete' ? 'Finished.' : 'Still not finished; see the message in Reclass history.' };
    }
    return reclassPage(ctx, flash);
  },
  '/': (ctx, url) => {
    const s = url.searchParams;
    let flash = null;
    if (s.has('stamped')) {
      flash = {
        ok: n(s, 'failed') === 0,
        text: `Stamped ${n(s, 'lines')} line${n(s, 'lines') === 1 ? '' : 's'} on ${n(s, 'stamped')} bill${n(s, 'stamped') === 1 ? '' : 's'}${n(s, 'failed') ? `; ${n(s, 'failed')} bill${n(s, 'failed') === 1 ? '' : 's'} failed (see Render logs)` : ''}.`,
      };
    } else if (s.has('nothing')) {
      flash = { ok: false, text: 'Nothing selected to stamp.' };
    } else if (s.has('approved')) {
      const [done, skipped] = [n(s, 'approved'), n(s, 'skipped')];
      flash = { ok: done > 0 && !skipped, text: !done && !skipped ? 'Nothing selected to approve.' : [
        done ? `Approved ${done} line${done === 1 ? '' : 's'} · $${(n(s, 'cents') / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}.` : '',
        skipped ? `${skipped} line${skipped === 1 ? '' : 's'} not approved: already approved, changed while you were looking, or not yours to approve.` : '',
      ].filter(Boolean).join(' ') };
    }
    return queuePage(ctx, flash, readFilters(s));
  },
  '/deals': (ctx, url) => dealsPage({ ...ctx, setupOpen: url.searchParams.has('setup') }, url.searchParams.get('deal'), url.searchParams.has('created')
    ? { ok: true, text: (url.searchParams.has('owners') ? 'Deal created in Campfire. Add its owners and shares below, then Save setup.' : 'Deal created in Campfire and set up. AP can code bills to it now.') + noTermsNote(url) }
    : url.searchParams.has('saved') ? { ok: true, text: 'Deal setup saved. The queue and approvals use it right away.' }
      : url.searchParams.has('renamed') ? { ok: true, text: 'Deal renamed, here and on its Deals tag in Campfire.' }
        : url.searchParams.has('deleted') ? { ok: true, text: `Deal "${url.searchParams.get('deleted')}" deleted: its Deals tag is retired in Campfire and its setup removed here.` }
          : url.searchParams.has('imported') ? { ok: true, text: `Imported setup for ${Number(url.searchParams.get('imported')) || 0} deal${url.searchParams.get('imported') === '1' ? '' : 's'}${Number(url.searchParams.get('new')) ? `, ${Number(url.searchParams.get('new'))} of them new in Campfire` : ''}. The queue and approvals use it right away.${noTermsNote(url)}` } : null),
  '/allocations': (ctx, url) => {
    const s = url.searchParams;
    const text = s.has('created') ? 'Allocation created. Pick it in each Allocation deal\'s Setup.' : s.has('saved') ? 'Allocation saved. Every deal using it follows from now on.' : s.has('deleted') ? 'Allocation deleted.' : null;
    return allocationsPage(ctx, { selected: s.get('a'), creating: s.has('new'), flash: text ? { ok: true, text } : null });
  },
  '/approvals': (ctx, url) => {
    const s = url.searchParams;
    const r = s.get('result');
    const { from, to } = invoiceFilter(s);
    const done = Number(s.get('n')) || 0;
    const skipped = Number(s.get('skipped')) || 0;
    const flash = {
      approved_all: { ok: !skipped, text: `Approved ${done} deal${done === 1 ? '' : 's'}.${skipped ? ` ${skipped} not approved because ${skipped === 1 ? 'its' : 'their'} lines changed while you were looking. Review and approve again.` : ''}` },
      approved: { ok: true, text: 'Approved.' },
      sent_back: { ok: true, text: 'Sent back.' },
      changed: { ok: false, text: 'The lines for that deal changed while you were looking. Review the new amounts and decide again.' },
      denied: { ok: false, text: "You're not the approver for that deal." },
      lines: pickedFlash(s, done, skipped),
    }[r] || null;
    return approvalsPage(ctx, flash, { from, to }, s.get('open'));
  },
  '/invoices': (ctx, url) => {
    const s = url.searchParams;
    let flash = null;
    if (s.has('done')) {
      flash = { ok: n(s, 'failed') === 0 && n(s, 'held') === 0 && n(s, 'partial') === 0, text: [
        n(s, 'done') ? `Created ${n(s, 'done')} invoice${n(s, 'done') === 1 ? '' : 's'} in Campfire.` : '',
        n(s, 'partial') ? `${n(s, 'partial')} created but not finished; see Invoice history and press Retry.` : '',
        n(s, 'held') ? `${n(s, 'held')} need${n(s, 'held') === 1 ? 's' : ''} checking in Campfire; see Invoice history.` : '',
        n(s, 'failed') ? `${n(s, 'failed')} not created; see Invoice history for why.` : '',
      ].filter(Boolean).join('\n') };
    } else if (s.has('baddate')) {
      flash = { ok: false, text: 'Pick a valid invoice date.' };
    } else if (s.has('changed')) {
      flash = { ok: false, text: 'Nothing was created: some of the lines you picked changed or were invoiced while you were looking. Review and pick again.' };
    } else if (s.has('nothing')) {
      flash = { ok: false, text: 'Select at least one customer that is ready to invoice, with at least one line.' };
    } else if (s.has('rebuilt')) {
      const r = s.get('rebuilt');
      flash = { ok: r === 'yes', text: { yes: 'New PDF attached to the invoice in Campfire, with the logo. The earlier PDF is still there too.', nologo: "New PDF attached, but without a logo: Rekindle couldn't use the entity's logo (it needs a PNG or JPEG). See entity_logo_failed in Render's Logs.", failed: "The PDF couldn't be attached; see Render's Logs (pdf_rebuild_failed).", no: 'Only issued invoices can have their PDF rebuilt.' }[r] || 'Done.' };
    } else if (s.has('retagged')) {
      flash = { ok: s.get('retagged') === 'yes', text: s.get('retagged') === 'yes' ? 'Tags and departments applied to the invoice lines in Campfire.' : "Tags weren't applied; see the message in Invoice history." };
    } else if (s.has('retried')) {
      flash = { ok: s.get('retried') === 'complete', text: s.get('retried') === 'complete' ? 'Finished.' : 'Still not finished; see the message in Invoice history.' };
    }
    return invoicesPage(invoiceView(ctx, invoiceFilter(s)), s.get('customer'), flash);
  },
};

// A saved allocation that split a line now on an invoice or reclass is used:
// from then on it can't be deleted.
async function markUsedAllocations(lineIds, ctx, store) {
  const want = new Set(lineIds.map(Number));
  const ids = new Set();
  for (const l of ctx.plan.lines) {
    if (!want.has(Number(l.lineId))) continue;
    const deal = ctx.config.deals.find((d) => d.dealsTag === l.dealsTag);
    if (deal?.allocation) ids.add(deal.allocation.id);
  }
  if (ids.size && store.markAllocationsUsed) await store.markAllocationsUsed([...ids]).catch(() => {});
}

// What stops a deal being deleted: transactions booked to it. Bills and
// invoices in Campfire with a line tagged to it, open lines Rekindle is
// working on, and Rekindle invoices or reclass entries that included it.
async function dealBlockers(deal, ctx, store) {
  const blockers = [];
  const open = ctx.plan.lines.filter((l) => l.dealsTag === deal.dealsTag).length;
  if (open) blockers.push(`${open} open bill line${open === 1 ? '' : 's'} on the Billback Queue`);
  const hist = await store.dealHistory(deal.dealsTag);
  if (hist.invoices) blockers.push(`${hist.invoices} Rekindle invoice${hist.invoices === 1 ? '' : 's'}`);
  if (hist.reclass) blockers.push(`${hist.reclass} reclass journal entr${hist.reclass === 1 ? 'y' : 'ies'}`);
  if (!ctx.demo) {
    try {
      const u = await tagUsage(deal.dealsTagId);
      if (u.bills.length) blockers.push(`bills in Campfire (${u.bills.map((b) => b.number).join(', ')}${u.bills.length >= 5 ? ', …' : ''})`);
      if (u.invoices.length) blockers.push(`invoices in Campfire (${u.invoices.map((i) => i.number).join(', ')}${u.invoices.length >= 5 ? ', …' : ''})`);
    } catch (err) {
      blockers.push(`Rekindle couldn't check Campfire for transactions on this deal (${err.message}), so it won't delete it`);
    }
  }
  return blockers;
}

// Change the split from a date: the existing owners end the day before (rows
// starting on or after it are replaced) and the new owners start that day.
// Returns owner rows for validateOwners/validateSetup, or null if none given.
function newSplitRows(form, date, existing) {
  const fresh = [];
  for (let i = 0; i < 20; i++) {
    const c = form.get(`new_${i}_customer`);
    const amount = form.get(`new_${i}_amount`) || '';
    const pct = form.get(`new_${i}_percent`);
    if (!c && !pct && !amount) continue;
    fresh.push({ customerTagId: c, amount, percent: pct, start: date, end: '' });
  }
  if (!fresh.length) return null;
  const dayBefore = new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10);
  const kept = [];
  for (const o of existing) {
    if (o.start && o.start >= date) continue; // replaced by the new split
    const end = !o.end || o.end >= date ? dayBefore : o.end;
    // Old rows keep their shares, as $ or % as they were entered.
    const amount = o.amount === null || o.amount === undefined ? '' : String(o.amount);
    kept.push({ customerTagId: String(o.customer?.billbackTagId ?? ''), amount, percent: String(o.percent), start: o.start || '', end });
  }
  return [...kept, ...fresh];
}

// The Invoices screen's filters, from a query string or a posted form:
// billing group ("none" = deals without one), bill dates from/to, customer.
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function invoiceFilter(params) {
  const day = (k) => (ISO_DAY.test(params.get(k) || '') ? params.get(k) : '');
  return { group: params.get('group') || '', from: day('from'), to: day('to'), cust: params.get('cust') || '' };
}
export function filterQuery(f) {
  return ['group', 'from', 'to', 'cust'].filter((k) => f?.[k]).map((k) => `${k}=${encodeURIComponent(f[k])}`).join('&');
}

// What can be invoiced now: only approved lines, within the
// filters (billing group, bill date range, customer). Each customer's amount,
// lines and PDF count only those; lines not yet approved are
// listed as waiting and stay for a later invoice, and lines outside the
// filters stay for their own invoices.
function invoiceView(ctx, filter = {}) {
  const f = typeof filter === 'string' ? { group: filter } : { group: '', from: '', to: '', cust: '', ...filter };
  const group = f.group;
  const groupOf = new Map(ctx.config.deals.map((d) => [d.dealsTag, d.billingGroup ? String(d.billingGroup.id) : 'none']));
  const inGroup = (l) => (!group || groupOf.get(l.dealsTag) === String(group)) && inBillDates(l, f);
  const approved = approvedLineIds(ctx.groups);
  const ready = customersFor(ctx.plan, (l) => inGroup(l) && approved.has(l.lineId));
  const held = customersFor(ctx.plan, (l) => inGroup(l) && !approved.has(l.lineId));
  const byId = new Map(ctx.plan.lines.map((l) => [l.lineId, l]));
  const waiting = new Map(held.map((c) => [c.customer.name, { cents: c.cents, sources: c.sources, deals: [...new Set(c.sources.map((x) => byId.get(x.lineId)?.dealsTag).filter(Boolean))].sort() }]));
  // Customers with nothing approved yet still get a row, with nothing to invoice.
  const allCustomers = [...ready, ...held.filter((c) => !ready.some((r) => r.customer.name === c.customer.name)).map((c) => ({ customer: c.customer, cents: 0, sources: [], categories: new Map() }))];
  const customers = f.cust ? allCustomers.filter((c) => c.customer.name === f.cust) : allCustomers;
  const shown = new Set(customers.map((c) => c.customer.name));
  const plan = { ...ctx.plan, customers, totals: { ...ctx.plan.totals, billedCents: ready.filter((c) => shown.has(c.customer.name)).reduce((t, c) => t + c.cents, 0) } };
  const readiness = new Map(customers.map((c) => [c.customer.name, { ready: c.cents > 0, waitingOn: waiting.get(c.customer.name)?.deals || [] }]));
  const customerNames = allCustomers.map((c) => c.customer.name).sort((a, b) => a.localeCompare(b));
  return { ...ctx, plan, readiness, waiting, billingGroupFilter: group ? String(group) : '', invoiceFilter: { ...f, group: group ? String(group) : '' }, customerNames };
}
const byBillingGroup = invoiceView;

// Keep only the lines ticked on the Invoices screen (posted as lines=chosen and
// one `line` each). It can only narrow what invoiceView allows, so an
// unapproved or already invoiced line stays out whatever is posted. Lines left
// off are untouched: still approved, for a later invoice. Without lines=chosen,
// every line is kept.
function pickLines(customer, params) {
  if (params.get('lines') !== 'chosen') return customer;
  const picked = new Set(params.getAll('line'));
  const isPicked = (x) => picked.has(lineKey(x.lineId, customer.customer.name));
  const sources = customer.sources.filter(isPicked);
  const off = customer.sources.filter((x) => !isPicked(x));
  if (!off.length) return customer;
  const sum = (xs) => xs.reduce((t, x) => t + x.cents, 0);
  return { ...customer, sources, cents: sum(sources), leftOff: { count: off.length, cents: sum(off) } };
}

// Admins from Settings, re-read from the database at most every 15 seconds.
let adminsAt = 0;
async function refreshAdmins(force = false) {
  if (!force && Date.now() - adminsAt < 15_000) return;
  adminsAt = Date.now();
  try { setSettingsAdmins((await (await getStore()).listAdmins()).map((a) => a.email)); } catch { /* keep the last copy */ }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  await refreshAdmins();
  let user = currentUser(req);
  await connectionLoaded();
  const embed = isEmbedded(req, url);
  const chosen = cookieValue(req, THEME_COOKIE);
  res.rekindleTheme = THEMES.includes(chosen) ? chosen : 'campfire'; // an old "auto" cookie means Auto too
  res.rekindleMode = res.rekindleTheme === 'campfire' ? modeOf(url.searchParams.get('theme')) : res.rekindleTheme;

  // Light / Dark / Auto, remembered in a cookie. Harmless to follow as a link.
  if (req.method === 'GET' && url.pathname === '/theme') {
    const set = url.searchParams.get('set');
    const back = url.searchParams.get('back') || '/';
    const to = /^\/(?!\/)[^\s]*$/.test(back) ? back : '/';
    const https = req.headers['x-forwarded-proto'] === 'https';
    // Over HTTPS the choice is always a partitioned cookie: Rekindle's own site
    // and Rekindle inside Campfire each keep their own, so a choice made on one
    // can't override the other. An older unpartitioned cookie (from before
    // this) is cleared, because browsers send it inside Campfire too, where it
    // would win over the new choice.
    const attrs = `HttpOnly; Path=/; ${https ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax'}`;
    const cookie = set === 'light' || set === 'dark' ? `${THEME_COOKIE}=${set}; ${attrs}; Max-Age=31536000` : `${THEME_COOKIE}=; ${attrs}; Max-Age=0`;
    // The clear goes first: Firefox ignores Partitioned, so a clear after the
    // new cookie would delete it.
    const cookies = https ? [`${THEME_COOKIE}=; HttpOnly; Path=/; SameSite=None; Secure; Max-Age=0`, cookie] : [cookie];
    return redirect(res, to, { 'Set-Cookie': cookies });
  }

  // Signed in from Campfire before linking: pick up a link made since.
  if (isUnlinkedCampfireUser(user)) {
    const linked = await linkedFor(user.campfireUserId);
    if (linked) {
      user = { email: linked, name: linked, via: 'campfire', campfireUserId: user.campfireUserId, workspace: user.workspace };
      res.setHeader('Set-Cookie', sessionCookie(makeSession(user), req));
    }
  }

  // Server-to-server and token calls carry no cookie; everything else must come from Rekindle's own pages.
  const tokenCall = url.searchParams.has('token') || /^Bearer\s/i.test(req.headers.authorization || '');
  const keyCall = url.pathname === '/mcp' || url.pathname.startsWith('/mcp/');
  if (url.pathname !== '/webhooks/campfire' && !tokenCall && !keyCall && crossSitePost(req)) {
    console.log(JSON.stringify({ event: 'cross_site_post_refused', path: url.pathname, origin: req.headers.origin || null }));
    return send(res, 403, 'Refused: this form was sent from another site.');
  }

  // Campfire adds a signed cf_ctx when it opens a Rekindle page (Manage URL,
  // panels, navigation, buttons). A valid one signs the person in.
  if (url.searchParams.has('cf_ctx') && url.pathname !== '/campfire/manage') {
    const t = url.searchParams.get('cf_ctx');
    try {
      const who = await verifyContext(t);
      const u = await contextUser(who);
      if (u) {
        user = u;
        res.setHeader('Set-Cookie', sessionCookie(makeSession(user), req));
        console.log(JSON.stringify({ event: 'cf_ctx_signed_in', campfireUser: who.userId, workspace: who.workspace, signedWith: who.signedWith, admin: isAdmin(user) }));
      } else {
        console.log(JSON.stringify({ event: 'cf_ctx_not_allowed', email: who.email || null, campfireUser: who.userId, workspace: who.workspace }));
      }
    } catch (err) {
      console.log(JSON.stringify({ event: 'cf_ctx_rejected', error: err.message, token: describeToken(t) }));
    }
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    let database = false;
    let databaseError;
    try { database = (await getStore()).kind === 'postgres'; } catch (err) { databaseError = err.message; }
    return send(res, 200, { ok: true, write: writeEnabled(), demo: demoMode(), database, ...(databaseError ? { databaseError } : {}), google: googleConfigured(), campfireApp: oauthConfigured(), campfireConnected: Boolean(connection()), apiKey: Boolean(process.env.CAMPFIRE_API_KEY) }, 'application/json');
  }

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const { file, type } = STATIC[url.pathname];
    return send(res, 200, await readFile(new URL(file, import.meta.url), 'utf8'), type, { 'Cache-Control': 'public, max-age=300' });
  }

  // PDF.js, for showing PDFs in the document pop-up (Chrome won't run its own
  // PDF viewer inside Campfire's frame). Files ship with Rekindle, unmodified.
  const pdfjsFile = req.method === 'GET' && url.pathname.match(/^\/static\/pdfjs\/((?:standard_fonts\/|wasm\/)?[\w-][\w.-]*)$/);
  if (pdfjsFile) {
    const name = pdfjsFile[1];
    const ext = name.split('.').pop();
    const type = { mjs: 'text/javascript; charset=utf-8', js: 'text/javascript; charset=utf-8', wasm: 'application/wasm', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8' }[ext] || 'application/octet-stream';
    try {
      const buf = await readFile(new URL(`../public/pdfjs/${name}`, import.meta.url));
      return send(res, 200, buf, type, { 'Cache-Control': 'public, max-age=86400' });
    } catch {
      return send(res, 404, 'not found');
    }
  }

  if (req.method === 'POST' && url.pathname === '/webhooks/campfire') {
    return handleWebhook(req, res);
  }

  // ---- Sign in / out
  // "Sign in with Campfire" needs the app to be allowed openid/email/profile,
  // which Campfire doesn't offer yet, so it's off unless REKINDLE_CAMPFIRE_SIGNIN=true.
  const loginOpts = { google: googleConfigured(), campfire: campfireSignIn(), token: Boolean(process.env.REKINDLE_ADMIN_TOKEN), embed };
  if (url.pathname === '/login') {
    if (req.method === 'GET') return html(res, loginPage(null, loginOpts));
    if (req.method === 'POST') {
      const token = new URLSearchParams(await readBody(req)).get('token');
      if (!safeEqual(process.env.REKINDLE_ADMIN_TOKEN, token)) return html(res, loginPage('That token is not right.', loginOpts), 401);
      return redirect(res, '/', { 'Set-Cookie': sessionCookie(makeSession({ email: 'admin@token', name: 'Admin (token)', via: 'token' }), req) });
    }
  }
  if (req.method === 'POST' && url.pathname === '/logout') {
    return redirect(res, '/login', { 'Set-Cookie': sessionCookie('', req, 0) });
  }
  if (req.method === 'GET' && url.pathname === '/auth/google') {
    if (!googleConfigured()) return redirect(res, '/login');
    const { url: to, state, nonce } = startLogin(req);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return redirect(res, to, { 'Set-Cookie': `${OAUTH_COOKIE}=${state}.${nonce}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${secure}` });
  }
  if (req.method === 'GET' && url.pathname === '/auth/google/callback') {
    const [state, nonce] = (cookieValue(req, OAUTH_COOKIE) || '').split('.');
    const clear = `${OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=0`;
    if (!state || !safeEqual(state, url.searchParams.get('state')) || !url.searchParams.get('code')) {
      return html(res, loginPage('Sign-in expired or was interrupted. Try again.', loginOpts), 400);
    }
    try {
      const who = await finishLogin(req, url.searchParams.get('code'), nonce);
      if (!allowedToSignIn(who.email)) {
        console.log(JSON.stringify({ event: 'login_denied', email: who.email }));
        return html(res, loginPage(`${who.email} isn't allowed to use Rekindle. Ask an admin to add you.`, loginOpts), 403);
      }
      const store = await getStore();
      await store.audit(who.email, 'sign_in', { via: 'google' });
      res.writeHead(303, { Location: linkPending(req) ? '/link/finish' : '/', 'Set-Cookie': [...sessionCookie(makeSession({ ...who, via: 'google' }), req), clear] });
      return res.end();
    } catch (err) {
      console.log(JSON.stringify({ event: 'login_error', error: err.message }));
      return html(res, loginPage('Google sign-in failed. Try again.', loginOpts), 400);
    }
  }

  // ---- Link my account: a Campfire user (known only by ID) ties themselves to
  // their email by signing in once in a new tab.
  if (req.method === 'GET' && url.pathname === '/link/start') {
    const t = url.searchParams.get('t');
    const link = readLinkToken(t);
    if (!link) return html(res, linkPage({ state: 'expired', loginOpts }), 400);
    const cookie = `${LINK_COOKIE}=${t}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
    // Already signed in here with a real email (not the access token): link now.
    if (user?.email && user.via !== 'token' && !isUnlinkedCampfireUser(user) && allowedToSignIn(user.email)) {
      return redirect(res, '/link/finish', { 'Set-Cookie': cookie });
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': cookie, 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'`, 'Referrer-Policy': 'same-origin' });
    // An admin signed in with the access token (no email) says which email it is.
    return res.end(linkPage({ state: isAdmin(user) ? 'assign' : 'signin', link, loginOpts }));
  }
  if (req.method === 'GET' && url.pathname === '/link/finish') {
    const link = linkPending(req);
    if (!link) return html(res, linkPage({ state: 'expired', loginOpts }), 400);
    if (!user?.email || user.via === 'token' || isUnlinkedCampfireUser(user) || !allowedToSignIn(user.email)) {
      return html(res, linkPage({ state: 'signin', loginOpts }));
    }
    if (!allowedWorkspace(link.workspace)) return html(res, linkPage({ state: 'workspace', loginOpts }), 403);
    const store = await getStore();
    await store.saveUserLink({ campfireUserId: link.campfireUserId, workspace: link.workspace, email: user.email });
    await store.audit(user.email, 'campfire_user_linked', { campfireUserId: link.campfireUserId, workspace: link.workspace });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': clearLink(req) });
    return res.end(linkPage({ state: 'done', email: user.email, loginOpts }));
  }
  // An admin links a Campfire user to an email they name (when Campfire won't say who signed in).
  if (req.method === 'POST' && url.pathname === '/link/assign') {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can link people.');
    const link = linkPending(req);
    if (!link) return html(res, linkPage({ state: 'expired', loginOpts }), 400);
    const email = String(new URLSearchParams(await readBody(req)).get('email') || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || !allowedToSignIn(email)) return html(res, linkPage({ state: 'assign', link, loginOpts, error: `${email || 'That'} isn't an email Rekindle allows (REKINDLE_ALLOWED_DOMAIN, REKINDLE_ALLOWED_EMAILS or REKINDLE_ADMINS).` }), 400);
    if (!allowedWorkspace(link.workspace)) return html(res, linkPage({ state: 'workspace', loginOpts }), 403);
    const store = await getStore();
    await store.saveUserLink({ campfireUserId: link.campfireUserId, workspace: link.workspace, email });
    await store.audit(user.email, 'campfire_user_linked', { campfireUserId: link.campfireUserId, workspace: link.workspace, email, by: 'admin' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': clearLink(req) });
    return res.end(linkPage({ state: 'done', email, loginOpts }));
  }
  // Admins managed on Settings.
  if (req.method === 'POST' && (url.pathname === '/admins/add' || url.pathname === '/admins/remove')) {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change admins.');
    const email = String(new URLSearchParams(await readBody(req)).get('email') || '').trim().toLowerCase();
    const store = await getStore();
    if (url.pathname === '/admins/add') {
      if (!EMAIL_RE.test(email)) return redirect(res, '/settings?admin=bad');
      await store.addAdmin(email, user.email);
      await store.audit(user.email, 'admin_added', { email });
    } else {
      if (email === String(user.email).toLowerCase()) return redirect(res, '/settings?admin=self');
      await store.removeAdmin(email);
      await store.audit(user.email, 'admin_removed', { email });
    }
    await refreshAdmins(true);
    return redirect(res, `/settings?admin=${url.pathname === '/admins/add' ? 'added' : 'removed'}`);
  }

  if (req.method === 'POST' && url.pathname === '/link/remove') {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can unlink people.');
    const id = new URLSearchParams(await readBody(req)).get('campfire_user');
    if (id) {
      const store = await getStore();
      await store.deleteUserLink(id);
      await store.audit(user.email, 'campfire_user_unlinked', { campfireUserId: id });
    }
    return redirect(res, '/settings');
  }

  // ---- Campfire OAuth app.
  // /connect/campfire is the app's Connect URL (Campfire's Connections page
  // sends people here): Rekindle gets API access to the workspace.
  // /auth/campfire is "Sign in with Campfire": only who you are.
  if (req.method === 'GET' && (url.pathname === '/connect/campfire' || url.pathname === '/auth/campfire')) {
    if (!oauthConfigured()) return html(res, loginPage('The Campfire app isn\'t set up yet: add CAMPFIRE_CLIENT_ID and CAMPFIRE_CLIENT_SECRET on Render.', loginOpts), 503);
    const purpose = url.pathname === '/connect/campfire' ? 'connect' : 'login';
    if (purpose === 'login' && !campfireSignIn()) return redirect(res, '/login');
    try {
      const a = await startAuth(req, purpose);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return redirect(res, a.url, { 'Set-Cookie': `${CF_COOKIE}=${[a.state, a.nonce, a.verifier, a.purpose].join('.')}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=600${secure}` });
    } catch (err) {
      console.log(JSON.stringify({ event: 'campfire_auth_error', error: err.message }));
      return html(res, loginPage(err.message, loginOpts), 502);
    }
  }
  if (req.method === 'GET' && url.pathname === '/auth/campfire/callback') {
    const [state, nonce, verifier, purpose] = (cookieValue(req, CF_COOKIE) || '').split('.');
    const clear = `${CF_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=0`;
    const fail = (msg, status = 400) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': clear }); res.end(loginPage(msg, loginOpts)); };
    if (url.searchParams.get('error')) return fail(`Campfire said: ${url.searchParams.get('error_description') || url.searchParams.get('error')}.`);
    if (!state || !safeEqual(state, url.searchParams.get('state')) || !url.searchParams.get('code')) return fail('Campfire sign-in expired or was interrupted. Try again.');
    try {
      const { who: found, connection: conn } = await finishAuth(req, url.searchParams.get('code'), { verifier, nonce });
      // Connecting from Rekindle while signed in as an admin doesn't need
      // Campfire to say who you are; signing in does.
      const who = found || (purpose === 'connect' && isAdmin(user) ? { email: user.email, name: user.name, workspace: null, fromSession: true } : null);
      if (!who) {
        return fail(purpose === 'connect'
          ? "Campfire connected but didn't say who you are, so Rekindle can't tell you're an admin. Sign in to Rekindle first (Google or token), then press Connect Campfire on Settings."
          : "Campfire didn't say who you are (no email), so Rekindle can't sign you in. Add the openid, email and profile scopes to the Rekindle app in Campfire, or sign in with Google.");
      }
      if (!who.fromSession && !allowedToSignIn(who.email)) {
        console.log(JSON.stringify({ event: 'login_denied', email: who.email, via: 'campfire' }));
        return fail(`${who.email} isn't allowed to use Rekindle. Ask an admin to add you.`, 403);
      }
      const store = await getStore();
      let to = '/';
      if (purpose === 'connect') {
        // Only an admin may (re)point Rekindle at a Campfire workspace.
        if (!isAdmin(who) && !isAdmin(user)) return fail(`Only Rekindle admins can connect Campfire. ${who.email} isn't in REKINDLE_ADMINS.`, 403);
        await saveConnection({ ...conn, workspace: conn.workspace || who.workspace || null }, { connectedBy: who.email, fresh: true });
        await store.audit(who.email, 'campfire_connected', { scope: conn.scope || null });
        to = '/settings?connected=1';
      } else {
        await store.audit(who.email, 'sign_in', { via: 'campfire' });
      }
      const session = who.fromSession ? [] : sessionCookie(makeSession({ email: who.email, name: who.name, via: 'campfire' }), req);
      res.writeHead(303, { Location: purpose === 'login' && linkPending(req) ? '/link/finish' : to, 'Set-Cookie': [...session, clear] });
      return res.end();
    } catch (err) {
      console.log(JSON.stringify({ event: 'campfire_callback_error', error: err.message }));
      return fail(`Campfire sign-in failed: ${err.message}`);
    }
  }
  // The app's Manage URL: Campfire opens it with a signed cf_ctx naming the
  // person and workspace. A valid one signs them straight in; otherwise they
  // go through "Sign in with Campfire" (one click if they're signed in there).
  if (req.method === 'GET' && url.pathname === '/campfire/manage') {
    const ctxToken = url.searchParams.get('cf_ctx');
    if (ctxToken) {
      try {
        const who = await verifyContext(ctxToken);
        const u = await contextUser(who);
        if (u) {
          const store = await getStore();
          await store.audit(u.email, 'sign_in', { via: 'campfire_manage', workspace: who.workspace });
          return redirect(res, '/', { 'Set-Cookie': sessionCookie(makeSession(u), req) });
        }
        console.log(JSON.stringify({ event: 'manage_denied', email: who.email, campfireUser: who.userId, workspace: who.workspace }));
      } catch (err) {
        console.log(JSON.stringify({ event: 'manage_ctx_rejected', error: err.message, token: describeToken(ctxToken) }));
      }
    }
    if (user) return redirect(res, '/');
    return redirect(res, campfireSignIn() ? '/auth/campfire' : '/login');
  }

  // ---- Settings: the Campfire connection
  if (req.method === 'GET' && url.pathname === '/settings') {
    if (!user) return redirect(res, '/login');
    let ctx;
    try { ctx = await screenContext(user); } catch (err) {
      // Still show Settings when Campfire can't be read: that's where it's fixed.
      const store = await getStore().catch(() => ({ kind: 'error' }));
      ctx = { config: { deals: [] }, plan: { lines: [], customers: [] }, groups: null, user, admin: isAdmin(user), storeKind: store.kind, demo: demoMode(), write: writeEnabled(), loadedAt: '—', loadError: err.message };
    }
    let endpoints = null;
    if (oauthConfigured()) {
      try { const d = await discovery(); endpoints = { authorize: d.authorization_endpoint, token: d.token_endpoint, scopes: d.scopes_supported || null, from: d._from || 'Render settings' }; }
      catch (err) { endpoints = { error: err.message }; }
    }
    const conn = connection();
    const s = url.searchParams;
    const flash = s.has('connected') ? { ok: true, text: 'Connected to Campfire. Rekindle now reads and writes with this connection.' }
      : s.has('disconnected') ? { ok: true, text: 'Disconnected from Campfire.' }
      : s.get('reclass') === 'saved' ? { ok: true, text: 'Reclass account saved.' }
      : s.get('reclass') === 'bad' ? { ok: false, text: 'Pick an account (or enter its ID).' }
      : s.get('reclass') === 'filled' ? { ok: true, text: `Filled ${s.get('n') || 0} categor${s.get('n') === '1' ? 'y' : 'ies'} by name. Check them below; change any that are wrong.` }
      : s.get('reclass') === 'fillfailed' ? { ok: false, text: `Couldn't read categories or accounts from Campfire: ${s.get('why') || ''}` }
      : s.get('reclass') === 'demo' ? { ok: false, text: 'Connect Campfire first; demo mode has no chart of accounts.' }
      : s.get('admin') === 'added' ? { ok: true, text: 'Admin added. They have admin rights the next time they load a page.' }
      : s.get('admin') === 'removed' ? { ok: true, text: 'Admin removed.' }
      : s.get('admin') === 'self' ? { ok: false, text: "You can't remove yourself. Ask another admin." }
      : s.get('admin') === 'bad' ? { ok: false, text: "That isn't an email address." }
      : s.get('workspace') === 'saved' ? { ok: true, text: 'Workspace setup saved. Every screen uses it from now on.' }
      : s.get('workspace') === 'found' ? { ok: !s.get('missing'), text: `Found ${s.get('n') || 0} setting${s.get('n') === '1' ? '' : 's'} in Campfire and saved them.${s.get('missing') ? ` Not found: ${s.get('missing')}. Create ${s.get('missing').includes(',') ? 'them' : 'it'} in Campfire and press Find again, or enter the ID below.` : ''}` }
      : s.get('workspace') === 'bad' ? { ok: false, text: s.get('why') || 'Check the values.' }
      : s.get('workspace') === 'demo' ? { ok: false, text: 'Connect Campfire first; demo mode has nothing to find.' }
      : s.get('key') === 'revoked' ? { ok: true, text: 'API key revoked. Anything using it stops working now.' }
      : s.get('key') === 'bad' ? { ok: false, text: s.get('why') || 'Check the values.' } : null;
    const links = isAdmin(user) ? await (await getStore()).listUserLinks().catch(() => []) : [];
    const admins = isAdmin(user) ? { settings: await (await getStore()).listAdmins().catch(() => []), env: envAdmins() } : null;
    let reclassSetup = null;
    if (isAdmin(user)) {
      const config = ctx.config?.tagGroups ? ctx.config : await loadConfig().catch(() => null);
      let categories = [];
      let accounts = null;
      let accountsError = null;
      if (!demoMode() && config) {
        categories = await listTags(config.tagGroups.rechargeCategory).then((t) => t.map((x) => ({ id: x.id, name: x.name }))).catch(() => []);
        accounts = await listExpenseAccounts().catch((err) => { accountsError = err.message; return null; });
      } else if (ctx.plan) {
        const seen = new Map(ctx.plan.lines.filter((l) => l.rechargeCategoryId).map((l) => [l.rechargeCategoryId, l.rechargeCategory]));
        categories = [...seen].map(([id, name]) => ({ id, name }));
      }
      const suggestions = new Map(accounts ? categories.map((c) => [Number(c.id), matchAccount(c, accounts)]).filter(([, a]) => a) : []);
      reclassSetup = { categories, accounts, accountsError, suggestions, saved: await (await getStore()).getReclassAccounts().catch(() => new Map()) };
    }
    const workspace = isAdmin(user) ? { check: setupCheck(ctx.config?.tagGroups ? ctx.config : await loadConfig().catch(() => ({}))) } : null;
    const apiKeys = isAdmin(user) ? await (await getStore()).listApiKeys().catch(() => []) : [];
    return html(res, settingsPage({ ...ctx, embed, theme: res.rekindleTheme, path: '/settings', linkUrl: linkUrlFor(user, req), links, admins, reclassSetup, workspace, apiKeys, mcpUrl: `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}/mcp`, settings: {
      appConfigured: oauthConfigured(),
      apiKey: Boolean(process.env.CAMPFIRE_API_KEY),
      scopesWanted: process.env.CAMPFIRE_OAUTH_SCOPES || '',
      endpoints,
      fallbacks: conn ? fallbacks() : [],
      connection: conn && { connectedBy: conn.connected_by, connectedAt: conn.connected_at, expiresAt: conn.expires_at, scope: conn.scope, workspace: conn.workspace, refreshable: Boolean(conn.refresh_token) },
    } }, flash));
  }
  if (req.method === 'POST' && url.pathname === '/connect/campfire/disconnect') {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can disconnect Campfire.');
    const conn = connection();
    if (conn) {
      await revoke(conn).catch(() => {});
      await clearConnection();
      await (await getStore()).audit(user.email, 'campfire_disconnected', {});
    }
    return redirect(res, '/settings?disconnected=1');
  }

  // ---- Inside Campfire: panels on bills and invoices, and the invoice PDF button.
  const panel = req.method === 'GET' && url.pathname.match(/^\/campfire\/panel\/(bill|invoice)\/(\d+)$/);
  if (panel) {
    if (!user) return redirect(res, '/login');
    const id = Number(panel[2]);
    const store = await getStore();
    const base = { user, admin: isAdmin(user), write: writeEnabled(), demo: demoMode(), back: url.pathname, flash: url.searchParams.get('retagged'), linkUrl: linkUrlFor(user, req) };
    try {
      if (panel[1] === 'bill') {
        const [config, bill] = await Promise.all([loadConfig(), demoMode() ? loadBills().then((b) => b.find((x) => x.id === id)) : getBill(id)]);
        if (!bill) return html(res, panelPage({ ...base, kind: 'bill', missing: true }));
        const lines = (bill.lines || []).filter((l) => l.account_number === config.unbilledAccountNumber);
        const invoices = lines.length ? await store.invoicesForLines(lines.map((l) => l.id)) : [];
        const reclasses = lines.length ? await store.reclassForLines(lines.map((l) => l.id)) : [];
        return html(res, panelPage({ ...base, kind: 'bill', bill, config, lines: lines.map((l) => ({ line: l, plan: planLine(bill, l, config) })), invoices, reclasses }));
      }
      const run = await store.runByInvoice(id);
      const items = run ? await store.runItems(run.id) : [];
      return html(res, panelPage({ ...base, kind: 'invoice', run, items }));
    } catch (err) {
      console.log(JSON.stringify({ event: 'panel_error', path: url.pathname, error: err.message }));
      return html(res, panelPage({ ...base, kind: panel[1], error: err.message }), 502);
    }
  }
  const invPdf = req.method === 'GET' && url.pathname.match(/^\/campfire\/invoice\/(\d+)\/pdf$/);
  if (invPdf) {
    if (!user) return redirect(res, '/login');
    const run = await (await getStore()).runByInvoice(Number(invPdf[1]));
    if (!run?.pdf) return html(res, panelPage({ user, kind: 'invoice', run: null, items: [] }), 404);
    return redirect(res, `/invoices/run/${run.id}/pdf`);
  }

  // ---- Screens and actions need a signed-in user
  if (req.method === 'GET' && (url.pathname === '/dashboard' || url.pathname === '/dashboard.csv')) {
    if (!user) return redirect(res, '/login');
    // One deal's view lives on Deals now; old links (bookmarks, the guide) forward there.
    if (url.pathname === '/dashboard' && url.searchParams.get('deal')) {
      const name = url.searchParams.get('deal');
      return redirect(res, name === 'No deal' ? '/?state=exception' : `/deals?deal=${encodeURIComponent(name)}`);
    }
    const ctx = await screenContext(user);
    let invoices = [];
    let invoicesError = null;
    if (!ctx.demo) {
      try { invoices = await listInvoices({ keepGroup: ctx.config.tagGroups.deals }); } catch (err) {
        invoicesError = err.message;
        console.log(JSON.stringify({ event: 'dashboard_invoices_failed', error: err.message }));
      }
    }
    const deal = url.searchParams.get('deal') || null;
    const d = dashboardData({ plan: ctx.plan, groups: ctx.groups, invoices, config: ctx.config, today: todayET(), deal });
    if (url.pathname === '/dashboard.csv') {
      const view = ['deals', 'customers', 'invoices', 'unbilled'].includes(url.searchParams.get('view')) ? url.searchParams.get('view') : 'unbilled';
      const name = `Rekindle-${view}${deal ? `-${deal.replace(/[^A-Za-z0-9]+/g, '-')}` : ''}-${d.today}.csv`;
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end('\uFEFF' + dashboardCsv(d, view));
    }
    return html(res, dashboardPage({ ...ctx, embed, theme: res.rekindleTheme, path: url.pathname + url.search, linkUrl: linkUrlFor(user, req) }, d, { invoicesError }));
  }

  // ---- Document review: lines beside their bill's attachments.
  if (req.method === 'GET' && url.pathname === '/review') {
    if (!user) return redirect(res, '/login');
    const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: url.pathname + url.search, linkUrl: linkUrlFor(user, req), viewToken: makeViewToken(user) };
    const filters = readReviewFilters(url.searchParams);
    // The selected record's files are read here, so the page works without script.
    let viewer = null;
    const sel = selectedGroup(ctx, filters);
    if (sel && sel.expectsBackup && ['bill', 'journal_entry'].includes(sel.kind)) {
      try { viewer = await (await attachmentService()).list(sel.kind, sel.id); } catch (err) { viewer = { error: reviewError(err) }; }
    }
    return html(res, reviewPage(ctx, filters, viewer));
  }
  // The pop-up's lookups: the session cookie, or the page's view pass (t=).
  const viewer = url.pathname.startsWith('/review/') && req.method === 'GET' ? (user || readViewToken(url.searchParams.get('t'))) : null;
  if (req.method === 'GET' && url.pathname === '/review/attachments') {
    if (!viewer) return send(res, 401, { error: 'Sign in again.' }, 'application/json');
    try {
      const out = await (await attachmentService()).list(url.searchParams.get('kind'), Number(url.searchParams.get('id')));
      return send(res, 200, out, 'application/json', { 'Cache-Control': 'private, no-store' });
    } catch (err) {
      return send(res, err.status || 502, { error: reviewError(err) }, 'application/json');
    }
  }
  if (req.method === 'GET' && url.pathname === '/review/file') {
    if (!viewer) return send(res, 401, 'Sign in again.');
    const kind = url.searchParams.get('kind');
    const id = Number(url.searchParams.get('id'));
    const fileId = Number(url.searchParams.get('file'));
    let f;
    try {
      f = await (await attachmentService()).file(kind, id, fileId);
    } catch (err) {
      if (err.tooLarge) return send(res, 200, notPreviewablePage('This file is too large to preview', `/review/file?kind=${encodeURIComponent(kind)}&id=${id}&file=${fileId}&download=1${url.searchParams.get('t') ? `&t=${encodeURIComponent(url.searchParams.get('t'))}` : ''}`), 'text/html; charset=utf-8');
      console.log(JSON.stringify({ event: 'review_file_failed', kind, id, fileId, error: err.message }));
      return send(res, err.status || 502, `Couldn't load that file: ${reviewError(err)}`);
    }
    const name = safeFilename(f.name);
    if (url.searchParams.get('download') === '1') {
      return send(res, 200, f.buf, 'application/octet-stream', { 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, max-age=3600' });
    }
    if (!f.type) {
      return send(res, 200, notPreviewablePage(f.name, `/review/file?kind=${encodeURIComponent(kind)}&id=${id}&file=${fileId}&download=1${url.searchParams.get('t') ? `&t=${encodeURIComponent(url.searchParams.get('t'))}` : ''}`), 'text/html; charset=utf-8');
    }
    // Shown inline only when its bytes say PDF or image; framed only by Rekindle (and Campfire around it).
    const csp = f.type === 'application/pdf' ? `frame-ancestors ${frameAncestors()}` : `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors ${frameAncestors()}`;
    return send(res, 200, f.buf, f.type, { 'Content-Disposition': `inline; filename="${name}"`, 'Content-Security-Policy': csp, 'Cache-Control': 'private, max-age=3600' });
  }

  if (req.method === 'GET' && SCREENS[url.pathname]) {
    if (!user) return redirect(res, '/login');
    return html(res, SCREENS[url.pathname]({ ...(await screenContext(user)), ...(url.pathname === '/deals' ? await dealInvoices() : {}), embed, theme: res.rekindleTheme, path: url.pathname + url.search, linkUrl: linkUrlFor(user, req), viewToken: makeViewToken(user) }, url));
  }

  if (req.method === 'GET' && url.pathname === '/invoices/pdf') {
    if (!user) return redirect(res, '/login');
    const store = await getStore();
    const [config, bills, invoiced] = await Promise.all([loadConfig(), loadBills(), store.invoicedShares()]);
    const plan = invoiceView(await screenContext(user), invoiceFilter(url.searchParams)).plan;
    const found = plan.customers.find((c) => c.customer.name === url.searchParams.get('customer'));
    const customer = found && pickLines(found, url.searchParams);
    if (!customer?.sources.length) return send(res, 404, 'No invoice for that customer in the current run.');
    const paymentInfo = await paymentInfoFor(customer, plan, { config, api: campfireApi, log: console.log });
    const logo = await logoFor(customer, plan, { config, api: campfireApi, log: console.log });
    const terms = await termsFor(customer, { api: campfireApi, log: console.log });
    const pdf = buildInvoicePdf({ customer, plan, branding: { ...(config.invoice || {}), ...termsBranding(terms), ...(paymentInfo ? { paymentInfo } : {}), ...(logo ? { logo } : {}) }, invoice: { draft: true } });
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${invoiceFilename(customer.customer.name)}"`,
      'Content-Length': pdf.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    return res.end(pdf);
  }

  // ---- Invoicing
  const invoiceRoute = ['/invoices/confirm', '/invoices/create', '/invoices/retry', '/invoices/resolve', '/invoices/retag', '/invoices/rebuild-pdf'].includes(url.pathname);
  if (req.method === 'POST' && invoiceRoute) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can create invoices.');
    if (demoMode() || !writeEnabled()) return redirect(res, '/invoices');
    const form = new URLSearchParams(await readBody(req));
    const store = await getStore();
    // What's been invoiced must survive restarts, or a partly invoiced split
    // could be billed again. Only tests may use the in-memory store.
    if (store.kind !== 'postgres' && process.env.REKINDLE_ALLOW_MEMORY_STORE !== 'true') {
      return send(res, 409, 'Connect the database (DATABASE_URL) before creating invoices, so Rekindle keeps a permanent record of what it has billed.');
    }

    if (url.pathname === '/invoices/confirm' || url.pathname === '/invoices/create') {
      const ctx = invoiceView({ ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/invoices' }, invoiceFilter(form));
      const names = new Set(form.getAll('customer'));
      // Approval is advice, not a gate: people decide when lines are charged.
      // The screens and the confirmation page say which deals aren't approved.
      const chosen = ctx.plan.customers.filter((c) => names.has(c.customer.name) && c.customer.customerId).map((c) => pickLines(c, form)).filter((c) => c.cents > 0);
      ctx.linesChosen = form.get('lines') === 'chosen';
      const back = filterQuery(ctx.invoiceFilter) ? `&${filterQuery(ctx.invoiceFilter)}` : '';
      if (!chosen.length) return redirect(res, `/invoices?nothing=1${back}`);
      // Invoice date: today unless the person picked another (backdating allowed).
      const date = form.get('date') || todayISO();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return redirect(res, `/invoices?baddate=1${back}`);

      if (url.pathname === '/invoices/confirm' || form.get('confirm') !== 'yes') {
        const preview = [];
        for (const customer of chosen) {
          const terms = await termsFor(customer, { api: campfireApi, log: console.log });
          preview.push({ customer, terms, ...prepareInvoice({ customer, plan: ctx.plan, config: ctx.config, date, ref: 'preview', terms }) });
        }
        return html(res, confirmInvoicesPage(ctx, preview, date));
      }

      // Create exactly what was confirmed: if a confirmed line has since been
      // invoiced, changed or sent back, stop and let the person look again.
      if (ctx.linesChosen) {
        const now = new Set(chosen.flatMap((c) => c.sources.map((x) => lineKey(x.lineId, c.customer.name))));
        if (form.getAll('line').some((k) => !now.has(k))) return redirect(res, `/invoices?changed=1${back}`);
      }

      const tally = { done: 0, partial: 0, held: 0, failed: 0 };
      for (const customer of chosen) {
        try {
          const out = await startInvoice({ customer, plan: ctx.plan, config: ctx.config, store, api: campfireApi, user, date, log: console.log });
          if (out.ok) await markUsedAllocations(customer.sources.map((x) => x.lineId), ctx, store);
          if (!out.ok) { tally.failed++; console.log(JSON.stringify({ event: 'invoice_blocked', customer: customer.customer.name, problems: out.problems })); continue; }
          const st = out.run.status;
          if (st === 'complete') tally.done++;
          else if (st === 'unknown') tally.held++;
          else if (st === 'failed') tally.failed++;
          else tally.partial++;
        } catch (err) {
          tally.failed++;
          console.log(JSON.stringify({ event: 'invoice_error', customer: customer.customer.name, error: err.message, taken: err instanceof ShareTakenError }));
        }
      }
      return redirect(res, `/invoices?done=${tally.done}&partial=${tally.partial}&held=${tally.held}&failed=${tally.failed}${back}`);
    }

    const run = await store.getRun(Number(form.get('run')));
    if (!run) return send(res, 404, 'No such invoice run.');
    const config = await loadConfig();

    if (url.pathname === '/invoices/retag') {
      if (!run.campfire_invoice_id) return redirect(res, '/invoices');
      try {
        const note = await retagRun(run.id, { store, api: campfireApi, config, log: console.log });
        await store.audit(user.email, 'invoice_retag', { ref: run.ref, ok: !note });
        return redirect(res, `${backTo(form, '/invoices')}?retagged=${note ? 'no' : 'yes'}`);
      } catch (err) {
        await store.updateRun(run.id, { error: `Re-apply tags failed: ${err.message}` });
        return redirect(res, `${backTo(form, '/invoices')}?retagged=no`);
      }
    }

    if (url.pathname === '/invoices/rebuild-pdf') {
      try {
        const out = await rebuildPdf(run.id, { store, api: campfireApi, config, log: console.log });
        await store.audit(user.email, 'invoice_pdf_rebuilt', { ref: run.ref, ok: out.ok, logo: out.logo ?? null });
        return redirect(res, `${backTo(form, '/invoices')}?rebuilt=${out.ok ? (out.logo ? 'yes' : 'nologo') : 'no'}`);
      } catch (err) {
        console.log(JSON.stringify({ event: 'pdf_rebuild_failed', run: run.id, error: err.message }));
        return redirect(res, `${backTo(form, '/invoices')}?rebuilt=failed`);
      }
    }

    if (url.pathname === '/invoices/retry') {
      if (!['created', 'pdf_attached'].includes(run.status)) return redirect(res, '/invoices');
      const after = await advanceRun(run.id, { store, api: campfireApi, config, log: console.log });
      await store.audit(user.email, 'invoice_retry', { ref: run.ref, status: after.status });
      return redirect(res, `/invoices?retried=${after.status}`);
    }

    // Resolve a run whose outcome was unknown, after checking Campfire.
    if (run.status !== 'unknown') return redirect(res, '/invoices');
    if (form.get('outcome') === 'not_created') {
      await store.releaseRun(run.id, `Checked in Campfire by ${user.email}: not created. Lines released.`);
      await store.audit(user.email, 'invoice_resolve', { ref: run.ref, outcome: 'not_created' });
      return redirect(res, '/invoices');
    }
    const id = Number(form.get('campfire_id'));
    if (!Number.isInteger(id) || id <= 0) return send(res, 400, 'Enter the Campfire invoice ID you found.');
    await store.updateRun(run.id, { status: 'created', campfire_invoice_id: id, invoice_number: String(id), error: null });
    await store.audit(user.email, 'invoice_resolve', { ref: run.ref, outcome: 'found', campfireInvoiceId: id });
    const after = await advanceRun(run.id, { store, api: campfireApi, config, log: console.log });
    return redirect(res, `/invoices?retried=${after.status}`);
  }

  // ---- MCP connector (mcp.js): Streamable HTTP, answered as plain JSON.
  //   POST /mcp         Authorization: Bearer <API key>
  //   POST /mcp/<key>   for connectors that only take a URL
  if (keyCall) {
    if (req.method !== 'POST') return send(res, 405, { error: 'Rekindle answers MCP requests by POST only (no event stream).' }, 'application/json', { Allow: 'POST' });
    const store = await getStore();
    const caller = await callerFor(keyFrom(req, url), store);
    if (!caller) return send(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown or revoked Rekindle API key. Make one on Settings → API keys.' } }, 'application/json', { 'WWW-Authenticate': 'Bearer realm="rekindle"' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 'application/json'); }
    const deps = {
      store,
      config: () => loadConfig(),
      employees: (config) => loadEmployees(config),
      tagGroups: (config) => loadTimeTagGroups(config),
      plan: () => screenContext({ email: caller.email, name: caller.name }),
      log: console.log,
    };
    const msgs = Array.isArray(body) ? body : [body];
    const out = (await Promise.all(msgs.map((m) => handleMessage(m, caller, deps)))).filter(Boolean);
    if (!out.length) { res.writeHead(202); return res.end(); }
    return send(res, 200, Array.isArray(body) ? out : out[0], 'application/json', { 'Cache-Control': 'no-store' });
  }

  // ---- Time: billing back time at cost (time.js)
  //   GET  /time                        time entries, post them, history
  //   GET  /time/import                 upload form
  //   GET  /time/import/template.csv    the columns, with example rows
  //   POST /time/import/preview         what would be imported, or every problem
  //   POST /time/import/save            re-checks the same file, then saves it
  //   POST /time/post                   confirm page, then (confirm=yes) post the JE
  //   POST /time/delete                 remove entries not yet posted
  //   POST /time/resolve                a post Rekindle couldn't confirm
  //   POST /api/time                    JSON entries from any other source
  if (url.pathname === '/api/time') {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST JSON: { "entries": [ { "entry_date", "employee_email", "employee_name", "hours", "deal", "description", "external_id" } ], "source": "..." }' }, 'application/json');
    const store = await getStore();
    const caller = isAdmin(user) ? { email: user.email, scope: 'admin', keyId: null } : await callerFor(keyFrom(req, url), store);
    if (!caller) return send(res, 401, { error: 'Send a Rekindle API key (Settings → API keys) as Authorization: Bearer <key>.' }, 'application/json');
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'The body must be JSON.' }, 'application/json'); }
    const list = Array.isArray(body) ? body : body?.entries;
    const source = String((Array.isArray(body) ? null : body?.source) || 'api').replace(/[^\w.-]/g, '').slice(0, 40) || 'api';
    const config = await loadConfig();
    // A time key logs its owner's time only.
    if (caller.scope === 'time' && Array.isArray(list)) {
      const other = list.find((e) => e?.employee_email && String(e.employee_email).toLowerCase() !== caller.email.toLowerCase());
      if (other) return send(res, 403, { error: `This key logs time for ${caller.email} only.` }, 'application/json');
      for (const e of list) if (e && typeof e === 'object') { e.employee_email = caller.email; delete e.employee_name; }
    }
    let employees;
    try { employees = await loadEmployees(config); } catch (err) { return send(res, 502, { error: `Couldn't read employees (vendors) from Campfire: ${err.message}` }, 'application/json'); }
    const result = planTimeImport(Array.isArray(list) ? list : [], { config, employees, existingKeys: await store.timeKeys(), source, tagGroups: await loadTimeTagGroups(config) });
    if (result.errors.length) return send(res, 400, { saved: 0, errors: result.errors, warnings: result.warnings }, 'application/json');
    const by = cleanLoggedBy(Array.isArray(body) ? '' : body?.logged_by);
    const actor = caller.scope === 'shared' || (caller.scope === 'admin' && caller.keyId && by) ? `via ${caller.name}${by ? ` by ${by}` : ''}` : caller.email;
    const added = result.entries.length ? await store.addTimeEntries(result.entries, actor, { via: 'api', source, key: caller.keyId, rows: result.entries.length }) : 0;
    console.log(JSON.stringify({ event: 'time_imported', via: 'api', source, added, duplicates: result.duplicates }));
    return send(res, 200, { saved: added, skippedAlreadyImported: result.duplicates, warnings: result.warnings, ...(caller.scope === 'admin' ? { costCents: result.entries.reduce((t, e) => t + e.costCents, 0) } : {}) }, 'application/json');
  }

  if (url.pathname === '/time' || url.pathname.startsWith('/time/')) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can see and post time (it shows cost rates).');
    const store = await getStore();
    const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: url.pathname + url.search, linkUrl: linkUrlFor(user, req) };
    const timeScreen = async (flash = null, status = 200) => {
      const [entries, runs] = await Promise.all([store.listTimeEntries({ status: url.searchParams.get('show') === 'all' ? null : ['imported', 'posted'] }), store.listTimeRuns(30)]);
      return html(res, timePage(ctx, { entries, runs, problems: settingsProblems(ctx.config), show: url.searchParams.get('show') === 'all' ? 'all' : 'open', flash }), status);
    };
    if (req.method === 'GET' && url.pathname === '/time') {
      const s = url.searchParams;
      let flash = null;
      if (s.has('imported')) flash = { ok: true, text: `Imported ${n(s, 'imported')} time entr${n(s, 'imported') === 1 ? 'y' : 'ies'}${n(s, 'skipped') ? `; ${n(s, 'skipped')} already imported were skipped` : ''}. Select them and Post when you're ready.` };
      else if (s.has('posted')) flash = { ok: s.get('posted') === 'complete', text: { complete: 'Time posted to Campfire. The entries are on the Billback Queue now, waiting for their deals\' approval.', failed: "Campfire refused the journal entry; nothing was posted. See the message under Time journal entries.", unknown: "Rekindle couldn't tell whether Campfire posted the journal entry. Check Campfire for its reference before posting again." }[s.get('posted')] || 'Done.' };
      else if (s.has('deleted')) flash = { ok: true, text: `Deleted ${n(s, 'deleted')} time entr${n(s, 'deleted') === 1 ? 'y' : 'ies'}.` };
      else if (s.has('nothing')) flash = { ok: false, text: 'Select at least one time entry that is ready to post.' };
      else if (s.has('problems')) flash = { ok: false, text: s.get('problems') };
      else if (s.has('taken')) flash = { ok: false, text: 'Some of those entries were posted by someone else meanwhile. Check the list and try again.' };
      return timeScreen(flash);
    }
    if (req.method === 'GET' && url.pathname === '/time/import') return html(res, timeImportPage(ctx));
    if (req.method === 'GET' && url.pathname === '/time/import/template.csv') {
      const employees = await loadEmployees(ctx.config).catch(() => []);
      return send(res, 200, timeTemplateCsv(ctx.config, employees.filter((e) => Number(e.rate) > 0), await loadTimeTagGroups(ctx.config, { fresh: true })), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="rekindle-time-import.csv"', 'Cache-Control': 'no-store' });
    }
    if (req.method !== 'POST') return send(res, 405, 'Method not allowed');

    if (url.pathname === '/time/import/preview' || url.pathname === '/time/import/save') {
      let upload;
      try { upload = readUpload(req.headers['content-type'], await readRawBody(req)); }
      catch { return html(res, timeImportPage(ctx, { error: 'That file is too large (5 MB at most).' }), 413); }
      const { text, filename } = upload;
      if (looksLikeExcel(text, filename)) return html(res, timeImportPage(ctx, { error: 'That looks like an Excel file. In Excel, use File › Save As › CSV, then upload the CSV (or copy the cells and paste them).' }), 400);
      if (!text.trim()) return html(res, timeImportPage(ctx, { error: 'Choose a CSV file, or paste the rows.' }), 400);
      let employees;
      try { employees = await loadEmployees(ctx.config, { fresh: true }); }
      catch (err) { return html(res, timeImportPage(ctx, { text, error: `Couldn't read employees (vendors) from Campfire: ${err.message}. Check the app's Vendors and Payees permission.` }), 502); }
      const result = planTimeImport(text, { config: ctx.config, employees, existingKeys: await store.timeKeys(), source: 'csv', tagGroups: await loadTimeTagGroups(ctx.config, { fresh: url.pathname.endsWith('/preview') }) });
      if (url.pathname === '/time/import/preview' || upload.fields.get('confirm') !== 'yes' || result.errors.length || !result.entries.length) {
        return html(res, timeImportPage(ctx, { result, text, filename }), result.errors.length ? 400 : 200);
      }
      const added = await store.addTimeEntries(result.entries, user.email, { via: 'csv', rows: result.entries.length, duplicates: result.duplicates });
      console.log(JSON.stringify({ event: 'time_imported', via: 'csv', by: user.email, added, duplicates: result.duplicates }));
      return redirect(res, `/time?imported=${added}&skipped=${result.duplicates + (result.entries.length - added)}`);
    }

    const form = new URLSearchParams(await readBody(req));
    if (url.pathname === '/time/delete') {
      const ids = form.getAll('entry').map(Number).filter((x) => x > 0);
      if (!ids.length) return redirect(res, '/time?nothing=1');
      return redirect(res, `/time?deleted=${await store.deleteTimeEntries(ids, user.email)}`);
    }
    if (url.pathname === '/time/post' || url.pathname === '/time/resolve') {
      if (demoMode() || !writeEnabled()) return redirect(res, '/time');
      if (store.kind !== 'postgres' && process.env.REKINDLE_ALLOW_MEMORY_STORE !== 'true') {
        return send(res, 409, 'Connect the database (DATABASE_URL) before posting time, so Rekindle keeps a permanent record of what it has posted.');
      }
    }
    if (url.pathname === '/time/post') {
      const ids = form.getAll('entry').map(Number).filter((x) => x > 0);
      const entries = ids.length ? (await store.getTimeEntries(ids)).filter((e) => e.status === 'imported' && !e.time_run_id) : [];
      if (!entries.length) return redirect(res, '/time?nothing=1');
      const date = form.get('date') || todayET();
      if (form.get('confirm') !== 'yes') {
        const preview = prepareTimePost({ entries, config: ctx.config, date, ref: 'preview' });
        return html(res, confirmTimePostPage(ctx, { entries, date, problems: preview.problems }));
      }
      try {
        const out = await startTimePost({ entries, config: ctx.config, store, api: campfireApi, user, date, log: console.log });
        if (!out.ok) return redirect(res, `/time?problems=${encodeURIComponent(out.problems.join(' '))}`);
        return redirect(res, `/time?posted=${out.run.status}`);
      } catch (err) {
        console.log(JSON.stringify({ event: 'time_post_error', error: err.message, taken: err instanceof ShareTakenError }));
        return redirect(res, err instanceof ShareTakenError ? '/time?taken=1' : `/time?problems=${encodeURIComponent(err.message)}`);
      }
    }
    if (url.pathname === '/time/resolve') {
      const run = await store.getTimeRun(Number(form.get('run')));
      if (!run || run.status !== 'unknown') return redirect(res, '/time');
      if (form.get('outcome') === 'not_created') {
        await store.releaseTimePost(run.id, `Checked in Campfire by ${user.email}: not created. Entries released.`);
        await store.audit(user.email, 'time_resolve', { ref: run.ref, outcome: 'not_created' });
        return redirect(res, '/time');
      }
      const id = Number(form.get('campfire_id'));
      if (!Number.isInteger(id) || id <= 0) return send(res, 400, 'Enter the Campfire journal entry ID you found.');
      await store.finishTimePost(run.id, { campfire_je_id: id, je_number: String(id) });
      await store.audit(user.email, 'time_resolve', { ref: run.ref, outcome: 'found', campfireJeId: id });
      return redirect(res, '/time?posted=complete');
    }
    return send(res, 404, 'Not found');
  }

  // ---- Reclass: Expense lines moved off the unbilled account by journal entry.
  const reclassRoute = ['/reclass/confirm', '/reclass/create', '/reclass/retry', '/reclass/resolve'].includes(url.pathname);
  if (req.method === 'POST' && reclassRoute) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can post reclass entries.');
    if (demoMode() || !writeEnabled()) return redirect(res, '/reclass');
    const form = new URLSearchParams(await readBody(req));
    const store = await getStore();
    if (store.kind !== 'postgres' && process.env.REKINDLE_ALLOW_MEMORY_STORE !== 'true') {
      return send(res, 409, 'Connect the database (DATABASE_URL) before posting reclasses, so Rekindle keeps a permanent record of what it has posted.');
    }
    if (url.pathname === '/reclass/confirm' || url.pathname === '/reclass/create') {
      const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/reclass' };
      const ids = new Set(form.getAll('line').map(Number));
      const lines = ctx.reclass.waiting.filter((l) => ids.has(l.lineId));
      if (!lines.length) return redirect(res, '/reclass?nothing=1');
      const date = form.get('date') || todayISO();
      if (url.pathname === '/reclass/confirm' || form.get('confirm') !== 'yes') {
        const preview = prepareReclass({ lines, accounts: ctx.reclass.accounts, config: ctx.config, date, ref: 'preview' });
        return html(res, confirmReclassPage(ctx, { lines, date, preview }));
      }
      const tally = { done: 0, partial: 0, held: 0, failed: 0 };
      try {
        const out = await startReclass({ lines, accounts: ctx.reclass.accounts, config: ctx.config, store, api: campfireApi, user, date, log: console.log });
        if (!out.ok) return redirect(res, `/reclass?problems=${encodeURIComponent(out.problems.join(' '))}`);
        await markUsedAllocations(lines.map((l) => l.lineId), ctx, store);
        for (const r of out.runs) {
          if (r.status === 'complete') tally.done++;
          else if (r.status === 'unknown') tally.held++;
          else if (r.status === 'failed') tally.failed++;
          else tally.partial++;
        }
      } catch (err) {
        tally.failed++;
        console.log(JSON.stringify({ event: 'reclass_error', error: err.message, taken: err instanceof ShareTakenError }));
      }
      return redirect(res, `/reclass?done=${tally.done}&partial=${tally.partial}&held=${tally.held}&failed=${tally.failed}`);
    }
    const run = await store.getReclass(Number(form.get('run')));
    if (!run) return send(res, 404, 'No such reclass run.');
    const config = await loadConfig();
    if (url.pathname === '/reclass/retry') {
      if (run.status !== 'created') return redirect(res, '/reclass');
      const after = await advanceReclass(run.id, { store, api: campfireApi, config, log: console.log });
      await store.audit(user.email, 'reclass_retry', { ref: run.ref, status: after.status });
      return redirect(res, `/reclass?retried=${after.status}`);
    }
    if (run.status !== 'unknown') return redirect(res, '/reclass');
    if (form.get('outcome') === 'not_created') {
      await store.releaseReclass(run.id, `Checked in Campfire by ${user.email}: not created. Lines released.`);
      await store.audit(user.email, 'reclass_resolve', { ref: run.ref, outcome: 'not_created' });
      return redirect(res, '/reclass');
    }
    const id = Number(form.get('campfire_id'));
    if (!Number.isInteger(id) || id <= 0) return send(res, 400, 'Enter the Campfire journal entry ID you found.');
    await store.updateReclass(run.id, { status: 'created', campfire_je_id: id, je_number: String(id), error: null });
    await store.audit(user.email, 'reclass_resolve', { ref: run.ref, outcome: 'found', campfireJeId: id });
    const after = await advanceReclass(run.id, { store, api: campfireApi, config, log: console.log });
    return redirect(res, `/reclass?retried=${after.status}`);
  }

  // ---- Settings → Workspace setup (workspace.js) and API keys (apikeys.js)
  if (req.method === 'POST' && ['/settings/workspace', '/settings/workspace/find', '/settings/api-keys', '/settings/api-keys/revoke'].includes(url.pathname)) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change workspace setup and API keys.');
    const form = new URLSearchParams(await readBody(req));
    const store = await getStore();
    const savedNow = (await store.getSettings())[SETTINGS_KEY] || { values: {}, labels: {} };
    if (url.pathname === '/settings/workspace') {
      const { values, errors } = readSettingsForm(form);
      if (errors.length) return redirect(res, `/settings?workspace=bad&why=${encodeURIComponent(errors.join(' '))}#workspace`);
      const next = { values: { ...savedNow.values }, labels: { ...savedNow.labels } };
      for (const [k, v] of Object.entries(values)) {
        if (v === null) { delete next.values[k]; delete next.labels[k]; }
        else { if (next.values[k] !== v) delete next.labels[k]; next.values[k] = v; }
      }
      await store.saveSettings({ [SETTINGS_KEY]: next }, user.email);
      return redirect(res, '/settings?workspace=saved#workspace');
    }
    if (url.pathname === '/settings/workspace/find') {
      if (demoMode()) return redirect(res, '/settings?workspace=demo#workspace');
      const config = await loadConfig();
      let found;
      try {
        const [tagGroups, accounts, bills] = await Promise.all([listTagGroups(), listAccounts().catch(() => []), listBills().catch(() => [])]);
        found = await findInCampfire(config, { tagGroups, tagsIn: (g) => listTags(g), accounts, entities: bills.map((b) => b.entity) });
      } catch (err) {
        return redirect(res, `/settings?workspace=bad&why=${encodeURIComponent(`Couldn't read Campfire: ${err.message}`)}#workspace`);
      }
      // Found values fill only what isn't saved yet; anything an admin set stays.
      const next = { values: { ...found.values, ...savedNow.values }, labels: { ...found.labels, ...savedNow.labels } };
      await store.saveSettings({ [SETTINGS_KEY]: next }, user.email);
      tagGroupCache = null;
      return redirect(res, `/settings?workspace=found&n=${found.found.length}${found.notFound.length ? `&missing=${encodeURIComponent(found.notFound.join(', '))}` : ''}#workspace`);
    }
    if (url.pathname === '/settings/api-keys') {
      const name = String(form.get('name') || '').trim().slice(0, 80);
      const email = String(form.get('email') || '').trim().toLowerCase();
      const scope = form.get('scope');
      if (!name || !EMAIL_RE.test(email) || !SCOPES.includes(scope)) return redirect(res, `/settings?key=bad&why=${encodeURIComponent('Give the key a name, the email of the person it belongs to, and what it can do.')}#api-keys`);
      const k = newKey();
      const id = await store.createApiKey({ name, email, scope, key_hash: k.hash, prefix: k.prefix, created_by: user.email });
      await store.audit(user.email, 'api_key_create', { id, name, email, scope });
      const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/settings', linkUrl: linkUrlFor(user, req) };
      const base = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      res.setHeader('Cache-Control', 'no-store');
      return html(res, apiKeyCreatedPage(ctx, { key: k.key, name, email, scope, base }));
    }
    await store.revokeApiKey(Number(form.get('id')), user.email);
    return redirect(res, '/settings?key=revoked#api-keys');
  }

  // Settings → Reclass accounts: the expense account for each Recharge Category.
  // Fill every unset Recharge Category with its best-guess account by name.
  if (req.method === 'POST' && url.pathname === '/settings/reclass-accounts/fill') {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can set reclass accounts.');
    if (demoMode()) return redirect(res, '/settings?reclass=demo#reclass-accounts');
    const config = await loadConfig();
    const store = await getStore();
    let filled = 0;
    try {
      const [categories, accounts, saved] = await Promise.all([listTags(config.tagGroups.rechargeCategory), listExpenseAccounts(), store.getReclassAccounts()]);
      for (const c of categories) {
        if (saved.get(Number(c.id))) continue;
        const a = matchAccount(c, accounts);
        if (!a) continue;
        await store.saveReclassAccount({ categoryTagId: c.id, categoryName: c.name, accountId: a.id, accountLabel: a.label, by: user.email });
        filled++;
      }
    } catch (err) {
      return redirect(res, `/settings?reclass=fillfailed&why=${encodeURIComponent(err.message.slice(0, 200))}#reclass-accounts`);
    }
    await store.audit(user.email, 'reclass_accounts_filled', { filled });
    return redirect(res, `/settings?reclass=filled&n=${filled}#reclass-accounts`);
  }

  if (req.method === 'POST' && url.pathname === '/settings/reclass-account') {
    if (!isAdmin(user)) return send(res, 403, 'Only admins can set reclass accounts.');
    const form = new URLSearchParams(await readBody(req));
    const categoryTagId = Number(form.get('category'));
    const store = await getStore();
    if (!Number.isInteger(categoryTagId) || categoryTagId <= 0) return redirect(res, '/settings?reclass=bad');
    if (form.get('clear') === '1') {
      await store.deleteReclassAccount(categoryTagId);
    } else {
      const [accountId, ...label] = String(form.get('account') || '').split('|');
      if (!(Number(accountId) > 0)) return redirect(res, '/settings?reclass=bad');
      await store.saveReclassAccount({ categoryTagId, categoryName: form.get('category_name') || String(categoryTagId), accountId: Number(accountId), accountLabel: label.join('|') || null, by: user.email });
    }
    await store.audit(user.email, 'reclass_account', { categoryTagId, account: form.get('account') || null });
    return redirect(res, '/settings?reclass=saved#reclass-accounts');
  }

  const pdfMatch = req.method === 'GET' && url.pathname.match(/^\/invoices\/run\/(\d+)\/pdf$/);
  if (pdfMatch) {
    if (!user) return redirect(res, '/login');
    const run = await (await getStore()).getRun(Number(pdfMatch[1]));
    if (!run?.pdf) return send(res, 404, 'No PDF for that invoice.');
    const pdf = Buffer.from(run.pdf);
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Invoice-${String(run.invoice_number || run.ref).replace(/[^A-Za-z0-9-]+/g, '-')}.pdf"`, 'Content-Length': pdf.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    return res.end(pdf);
  }

  // ---- New deal: create it in Campfire (and a new company, if asked) and set it up.
  if (url.pathname === '/deals/new' || url.pathname === '/deals/create') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can create deals.');
    const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/deals/new' };
    const canCreate = !demoMode() && writeEnabled();
    if (req.method === 'GET' && url.pathname === '/deals/new') return html(res, newDealPage(ctx, { canCreate }));
    if (req.method !== 'POST' || url.pathname !== '/deals/create') return send(res, 405, 'Method not allowed');
    const form = Object.fromEntries(new URLSearchParams(await readBody(req)));
    if (!canCreate) return html(res, newDealPage(ctx, { canCreate, form, errors: [demoMode() ? 'Demo mode: connect Campfire to create deals.' : 'Writing to Campfire is off (REKINDLE_WRITE).'] }), 400);
    const plan = validateNewDeal(form, ctx.config);
    if (plan.errors.length) return html(res, newDealPage(ctx, { canCreate, form, errors: plan.errors }), 400);
    try {
      const store = await getStore();
      const out = await createDeal(plan, { config: ctx.config, store, api: { createTag, createCustomer, findCustomerByName, listTags }, user, log: console.log });
      const next = plan.billingType === 'Allocation' ? '&owners=1' : '';
      return redirect(res, `/deals?deal=${encodeURIComponent(plan.name)}&created=1${out.noTerms.length ? '&noterms=1' : ''}${next}`);
    } catch (err) {
      console.log(JSON.stringify({ event: 'deal_create_failed', deal: plan.name, error: err.message }));
      return html(res, newDealPage(ctx, { canCreate, form, errors: [`Campfire refused part of this: ${err.message}. Anything already created is kept and will be reused when you try again.`] }), 502);
    }
  }

  // ---- Import deal setup and allocation splits from a CSV file (admins).
  //   GET  /deals/import               upload form
  //   GET  /deals/import/template.csv  the columns, with example rows
  //   POST /deals/import/preview       what would change, or every problem
  //   POST /deals/import/save          re-checks the same file, creates any new
  //                                    deals and companies in Campfire, then saves
  if (url.pathname === '/deals/import' || url.pathname.startsWith('/deals/import/')) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can import deals.');
    const ctx = { ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/deals/import' };
    const canCreate = !ctx.demo && writeEnabled();
    if (req.method === 'GET' && url.pathname === '/deals/import') return html(res, importPage(ctx));
    if (req.method === 'GET' && url.pathname === '/deals/import/template.csv') {
      return send(res, 200, templateCsv(ctx.config, { example: true }), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="rekindle-deals-import.csv"', 'Cache-Control': 'no-store' });
    }
    if (req.method !== 'POST' || !['/deals/import/preview', '/deals/import/save'].includes(url.pathname)) return send(res, 405, 'Method not allowed');
    let upload;
    try { upload = readUpload(req.headers['content-type'], await readRawBody(req)); }
    catch { return html(res, importPage(ctx, { error: 'That file is too large (5 MB at most).' }), 413); }
    const { text, filename } = upload;
    if (looksLikeExcel(text, filename)) return html(res, importPage(ctx, { error: 'That looks like an Excel file. In Excel, use File › Save As › CSV, then upload the CSV (or copy the cells and paste them).' }), 400);
    if (!text.trim()) return html(res, importPage(ctx, { error: 'Choose a CSV file, or paste the rows.' }), 400);
    const result = planImport(text, ctx.config, { approvers: ctx.approvers });
    const changing = result.deals.filter((d) => d.change !== 'No change');
    const creating = result.newDeals.length + result.newCompanies.length;
    const page = (extra = {}, status = 200) => html(res, importPage(ctx, { result, text, filename, canCreate, ...extra }), status);
    if (url.pathname === '/deals/import/preview' || upload.fields.get('confirm') !== 'yes' || result.errors.length || !changing.length) {
      return page({}, result.errors.length ? 400 : 200);
    }
    if (creating && !canCreate) return page({}, 400);
    if (creating && upload.fields.get('createNew') !== 'yes') return page({ error: 'Tick the box to confirm creating the new deals and companies in Campfire.' }, 400);

    // 1. Campfire: new companies, then new Deals tags. Each is looked up by
    //    name first, so trying again after a failure reuses what was made.
    const store = await getStore();
    const api = { createTag, createCustomer, findCustomerByName, listTags };
    const done = [];
    const noTerms = [];
    const say = (event, extra = {}) => console.log(JSON.stringify({ event, via: 'import', ...extra }));
    const companies = new Map();
    const dealIds = new Map();
    try {
      if (result.newCompanies.length) {
        const tags = await listTags(ctx.config.tagGroups.billbackCustomer);
        for (const c of result.newCompanies) companies.set(c.tempId, await ensureCompany({ name: c.name, email: c.email }, { config: ctx.config, store, api, user, tags, done, noTerms, say }));
      }
      if (result.newDeals.length) {
        const tags = await listTags(ctx.config.tagGroups.deals);
        for (const d of result.deals.filter((x) => x.deal.new)) dealIds.set(d.deal.dealsTagId, (await ensureDealTag(d.deal.dealsTag, { config: ctx.config, api, tags, done, say })).id);
      }
    } catch (err) {
      console.log(JSON.stringify({ event: 'import_create_failed', error: err.message, done }));
      return page({ error: `Campfire refused part of this: ${err.message}. Nothing was saved in Rekindle.${done.length ? ` Already done in Campfire (kept, and reused when you try again): ${done.join('; ')}.` : ''}` }, 502);
    }

    // 2. Rekindle: every deal's setup, owners and approver, in one go.
    const items = resolveCreated(changing, dealIds, companies);
    try {
      await store.importSetups(items, user.email, { deals: items.map((i) => i.name), created: done, rows: changing.reduce((t, d) => t + d.rows.length, 0) });
      for (const i of items.filter((x) => x.isNew)) await store.audit(user.email, 'deal_created', { name: i.name, dealsTagId: i.dealsTagId, billingType: i.setup.billingType, via: 'import' });
    } catch (err) {
      console.log(JSON.stringify({ event: 'import_failed', error: err.message }));
      return page({ error: `Nothing was saved in Rekindle: ${err.message}.${done.length ? ` Created in Campfire (reused when you try again): ${done.join('; ')}.` : ''}` }, 500);
    }
    console.log(JSON.stringify({ event: 'deals_imported', by: user.email, deals: items.length, created: done.length }));
    const newCount = items.filter((i) => i.isNew).length;
    return redirect(res, `/deals?imported=${items.length}${newCount ? `&new=${newCount}` : ''}${noTerms.length ? '&noterms=1' : ''}`);
  }

  // ---- Rename or delete a deal (its Deals tag in Campfire, and its setup here)
  if (url.pathname === '/deals/rename' || url.pathname === '/deals/delete') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can rename or delete deals.');
    const form = req.method === 'POST' ? new URLSearchParams(await readBody(req)) : url.searchParams;
    const ctx = { ...(await screenContext(user)), ...(await dealInvoices()), embed, theme: res.rekindleTheme, path: '/deals' };
    const deal = ctx.config.deals.find((d) => d.dealsTagId === Number(form.get('deal')));
    if (!deal) return send(res, 400, 'Unknown deal.');
    const store = await getStore();
    const canWrite = !ctx.demo && writeEnabled();
    const back = (text, ok = false) => html(res, dealsPage(ctx, deal.dealsTag, { ok, text }), ok ? 200 : 400);

    if (url.pathname === '/deals/rename') {
      if (req.method !== 'POST') return send(res, 405, 'Method not allowed');
      const name = String(form.get('name') || '').trim().replace(/\s+/g, ' ');
      if (!name) return back('Enter the new deal name.');
      if (name.length > 250) return back('Deal names can be at most 250 characters.');
      if (name === deal.dealsTag) return redirect(res, `/deals?deal=${encodeURIComponent(deal.dealsTag)}`);
      if (ctx.config.deals.some((d) => d !== deal && d.dealsTag.toLowerCase() === name.toLowerCase())) return back(`There's already a deal called "${name}".`);
      if (!canWrite) return back(ctx.demo ? 'Demo mode: connect Campfire to rename deals.' : 'Writing to Campfire is off (REKINDLE_WRITE).');
      try {
        await renameTag(deal.dealsTagId, name);
      } catch (err) {
        return back(`Campfire didn't rename the Deals tag: ${err.message}`);
      }
      await store.renameDeal(deal.dealsTagId, deal.dealsTag, name, user.email);
      return redirect(res, `/deals?deal=${encodeURIComponent(name)}&renamed=1`);
    }

    // Delete: GET shows what's blocking it or asks to confirm; POST does it.
    const blockers = await dealBlockers(deal, ctx, store);
    if (req.method === 'GET' || form.get('confirm') !== 'yes' || blockers.length || !canWrite) {
      return html(res, deleteDealPage(ctx, deal, { blockers, canWrite }), req.method === 'GET' ? 200 : 400);
    }
    try {
      await retireTag(deal.dealsTagId);
    } catch (err) {
      return html(res, deleteDealPage(ctx, deal, { blockers: [`Campfire didn't remove the Deals tag: ${err.message}`], canWrite }), 400);
    }
    await store.deleteDeal(deal.dealsTagId, deal.dealsTag, user.email);
    return redirect(res, `/deals?deleted=${encodeURIComponent(deal.dealsTag)}`);
  }

  // ---- Saved allocations (Allocations tab)
  if (req.method === 'POST' && ['/allocations/save', '/allocations/change-split', '/allocations/delete'].includes(url.pathname)) {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change allocations.');
    const form = new URLSearchParams(await readBody(req));
    const config = await loadConfig();
    const store = await getStore();
    const page = async (opts, status = 400) => html(res, allocationsPage({ ...(await screenContext(user)), embed, theme: res.rekindleTheme, path: '/allocations' }, opts), status);
    const id = form.get('id') ? Number(form.get('id')) : null;
    const current = id ? config.savedAllocations.find((a) => a.id === id) : null;
    if (id && !current) return redirect(res, '/allocations');

    if (url.pathname === '/allocations/delete') {
      if (current.deals.length) return page({ selected: id, flash: { ok: false, text: `Still used by ${current.deals.join(', ')}; change those deals first.` } });
      if (current.usedAt) return page({ selected: id, flash: { ok: false, text: 'This allocation has split lines on invoices or reclass entries, so it is kept for the record.' } });
      await store.deleteAllocation(id, user.email);
      return redirect(res, '/allocations?deleted=1');
    }

    if (url.pathname === '/allocations/change-split') {
      const date = form.get('date') || '';
      const fail = (text) => page({ selected: id, flash: { ok: false, split: true, text } });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Pick the date the new split starts.');
      const split = newSplitRows(form, date, current.owners);
      if (!split) return fail('Add at least one new owner.');
      const v = validateOwners(split, config.billbackCustomers, 'An allocation');
      if (v.errors.length) return fail(v.errors.join(' '));
      await store.saveAllocation({ id, name: current.name, owners: v.rows }, user.email);
      return redirect(res, `/allocations?a=${id}&saved=1`);
    }

    // Create or edit: name and owners.
    const name = String(form.get('name') || '').trim().replace(/\s+/g, ' ');
    const owners = [];
    for (let i = 0; i < 20; i++) {
      if (!form.has(`owner_${i}_customer`)) continue;
      owners.push({ customerTagId: form.get(`owner_${i}_customer`), amount: form.get(`owner_${i}_amount`) || '', percent: form.get(`owner_${i}_percent`), start: form.get(`owner_${i}_start`), end: form.get(`owner_${i}_end`) });
    }
    const v = validateOwners(owners, config.billbackCustomers, 'An allocation');
    const errors = [...(name ? [] : ['Give the allocation a name.']), ...(name.length > 120 ? ['Names can be at most 120 characters.'] : []), ...v.errors];
    const draft = { name, owners };
    if (errors.length) return page({ selected: id, creating: !id, draft, flash: { ok: false, text: errors.join(' ') } });
    try {
      const savedId = await store.saveAllocation({ id, name, owners: v.rows }, user.email);
      return redirect(res, `/allocations?a=${savedId}&${id ? 'saved' : 'created'}=1`);
    } catch (err) {
      return page({ selected: id, creating: !id, draft, flash: { ok: false, text: err.message } });
    }
  }

  if (req.method === 'POST' && url.pathname === '/deals/setup') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change deal setup.');
    const form = new URLSearchParams(await readBody(req));
    const config = await loadConfig();
    const deal = config.deals.find((d) => d.dealsTagId === Number(form.get('deal')));
    if (!deal) return send(res, 400, 'Unknown deal.');
    const owners = [];
    for (let i = 0; i < 20; i++) {
      if (!form.has(`owner_${i}_customer`)) continue;
      owners.push({
        customerTagId: form.get(`owner_${i}_customer`), amount: form.get(`owner_${i}_amount`) || '', percent: form.get(`owner_${i}_percent`),
        start: form.get(`owner_${i}_start`), end: form.get(`owner_${i}_end`),
      });
    }
    const allocationId = form.get('allocation') || null;
    const result = validateSetup({ billingType: form.get('billingType'), customerTagId: form.get('customer'), owners, allocationId }, config.billbackCustomers, config.savedAllocations);
    if (result.errors.length) {
      return html(res, dealsPage(await screenContext(user), deal.dealsTag, { ok: false, text: result.errors.join(' ') }, { billingType: form.get('billingType'), customerTagId: form.get('customer'), owners, allocationId }), 400);
    }
    const store = await getStore();
    await store.saveDealSetup(deal.dealsTagId, deal.dealsTag, result.setup, result.owners, user.email);
    return redirect(res, `/deals?deal=${encodeURIComponent(deal.dealsTag)}&saved=1`);
  }

  // Change an Allocation deal's split from a date.
  if (req.method === 'POST' && url.pathname === '/deals/change-split') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change deal setup.');
    const form = new URLSearchParams(await readBody(req));
    const config = await loadConfig();
    const deal = config.deals.find((d) => d.dealsTagId === Number(form.get('deal')));
    if (!deal) return send(res, 400, 'Unknown deal.');
    const date = form.get('date') || '';
    const fail = async (text) => html(res, dealsPage({ ...(await screenContext(user)), ...(await dealInvoices()), embed, theme: res.rekindleTheme, path: '/deals' }, deal.dealsTag, { ok: false, split: true, text }), 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Pick the date the new split starts.');
    const split = newSplitRows(form, date, config.allocations.filter((a) => a.dealsTagId === deal.dealsTagId));
    if (!split) return fail('Add at least one new owner.');
    const result = validateSetup({ billingType: 'Allocation', owners: split }, config.billbackCustomers);
    if (result.errors.length) return fail(result.errors.join(' '));
    const store = await getStore();
    await store.saveDealSetup(deal.dealsTagId, deal.dealsTag, result.setup, result.owners, user.email);
    return redirect(res, `/deals?deal=${encodeURIComponent(deal.dealsTag)}&saved=1`);
  }

  if (req.method === 'POST' && url.pathname === '/deals/billing-group') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change deal setup.');
    const form = new URLSearchParams(await readBody(req));
    const config = await loadConfig();
    const deal = config.deals.find((d) => d.dealsTagId === Number(form.get('deal')));
    if (!deal) return send(res, 400, 'Unknown deal.');
    const id = Number(form.get('group'));
    const group = id ? config.billingGroups.find((g) => g.id === id) : null;
    if (id && !group) return send(res, 400, 'Unknown billing group.');
    await (await getStore()).setBillingGroup(deal.dealsTagId, deal.dealsTag, group, user.email);
    return redirect(res, `/deals?deal=${encodeURIComponent(deal.dealsTag)}&saved=1`);
  }

  if (req.method === 'POST' && url.pathname === '/deals/approver') {
    if (!user) return redirect(res, '/login');
    if (!isAdmin(user)) return send(res, 403, 'Only admins can change approvers.');
    const form = new URLSearchParams(await readBody(req));
    const config = await loadConfig();
    const deal = config.deals.find((d) => d.dealsTagId === Number(form.get('deal')));
    if (!deal) return send(res, 400, 'Unknown deal.');
    const email = (form.get('email') || '').trim().toLowerCase();
    if (email && !EMAIL_RE.test(email)) return send(res, 400, 'That is not a valid email address.');
    const store = await getStore();
    await store.setApprover(deal.dealsTagId, email || null, user.email);
    return redirect(res, `/deals?deal=${encodeURIComponent(deal.dealsTag)}`);
  }

  if (req.method === 'POST' && ['/approvals/decide', '/approvals/approve-all'].includes(url.pathname)) {
    if (!user) return redirect(res, '/login');
    const form = new URLSearchParams(await readBody(req));
    const all = url.pathname === '/approvals/approve-all';
    const decision = all ? 'approved' : form.get('decision');
    if (!['approved', 'sent_back'].includes(decision)) return send(res, 400, 'Unknown decision.');
    // A decision covers the open lines the person was looking at: the deal's
    // lines in these bill dates (all of them with no dates).
    const { from, to } = invoiceFilter(form);
    const dates = filterQuery({ from, to });
    const back = (result) => redirect(res, `/approvals?result=${result}${dates ? `&${dates}` : ''}`);
    const ctx = await screenContext(user);
    const groups = groupsInDates(ctx.groups, { from, to });
    const store = await getStore();
    const byDates = from || to ? { billDates: { from, to } } : {};
    const note = (form.get('note') || '').trim().slice(0, 500);
    // Lines ticked: decide only those, and keep the note on each. Any that
    // changed or were approved meanwhile are skipped and counted.
    if (!all && form.has('line')) {
      const deal = groups.find((x) => x.deal.dealsTagId === Number(form.get('deal')));
      if (!deal) return back('changed');
      if (!deal.canDecide) return back('denied');
      const picks = new Map(form.getAll('line').map((v) => v.split(':')));
      const g = groupForPicks(deal, picks);
      const done = g.openLines.length;
      if (done) await saveDecision(store, user, g, decision, note, { selected: true, ...byDates });
      return back(`lines&decision=${decision}&n=${done}&cents=${g.openCents}&skipped=${picks.size - done}${note ? '&noted=1' : ''}&open=${deal.deal.dealsTagId}`);
    }
    const decide = async (dealId, print) => {
      const found = groups.find((x) => x.deal.dealsTagId === Number(dealId));
      if (!found) return 'changed';
      if (!found.canDecide) return 'denied';
      // Approve all never picks up a deal that has only sent-back lines.
      if (all && !undecidedLines(found).length) return 'changed';
      const g = wholeDeal(found);
      if (!g.openLines.length || g.openPrint !== print) return 'changed';
      await saveDecision(store, user, g, decision, all ? '' : note, byDates);
      return decision;
    };
    if (!all) return back(await decide(form.get('deal'), form.get('fingerprint')));
    let done = 0;
    let skipped = 0;
    for (const item of new Set(form.getAll('item'))) {
      const [deal, print] = item.split(':');
      if (await decide(deal, print) === 'approved') done++; else skipped++;
    }
    return back(`approved_all&n=${done}&skipped=${skipped}`);
  }

  // Approve only the lines ticked on the Billback Queue, each under its own
  // deal's approver. Anything that can't be approved is skipped and counted.
  if (req.method === 'POST' && url.pathname === '/approvals/approve-lines') {
    if (!user) return redirect(res, '/login');
    const form = new URLSearchParams(await readBody(req));
    const picks = new Map(form.getAll('line').map((v) => v.split(':')));
    const { groups } = await screenContext(user);
    const store = await getStore();
    let done = 0;
    let cents = 0;
    for (const g of groups.filter((x) => x.canDecide).map((x) => groupForPicks(x, picks))) {
      if (!g.openLines.length) continue;
      await saveDecision(store, user, g, 'approved', '', { selected: true });
      done += g.openLines.length;
      cents += g.openCents;
    }
    const q = new URLSearchParams(Object.entries(readFilters(new URLSearchParams(form.get('back') || ''))).filter(([, v]) => v));
    for (const [k, v] of Object.entries({ approved: done, cents, skipped: picks.size - done })) q.set(k, v);
    return redirect(res, `/?${q}`);
  }

  if (req.method === 'POST' && url.pathname === '/run-now') {
    if (!user) return redirect(res, '/login');
    if (demoMode() || !writeEnabled()) return redirect(res, '/');
    const form = new URLSearchParams(await readBody(req));
    let lineIds = null; // null = every line that needs stamping
    if (form.get('scope') !== 'all') {
      lineIds = new Set(form.getAll('line').map((v) => Number(v.split(':')[0])).filter(Number.isInteger));
      if (!lineIds.size) return redirect(res, '/?nothing=1');
    }
    const { results } = await processBills(await loadBills(), { lineIds });
    const failed = results.filter((r) => r.mode === 'failed').length;
    const lines = results.filter((r) => r.mode === 'written').reduce((s, r) => s + new Set(r.changes.map((c) => c.lineId)).size, 0);
    const store = await getStore();
    await store.audit(user.email, 'stamp', { scope: lineIds ? 'selected' : 'all', lines, failed });
    return redirect(res, `/?stamped=${results.length - failed}&lines=${lines}&failed=${failed}`);
  }

  if (url.pathname === '/dry-run' || url.pathname === '/run') {
    if (!machineOk(url, req)) return send(res, 401, 'unauthorized');
    const bills = await loadBills(url.searchParams.get('bill') || undefined);
    if (req.method === 'GET' && url.pathname === '/dry-run') {
      const { plan } = await processBills(bills, { write: false, log: () => {} });
      return send(res, 200, formatPlan(plan));
    }
    if (req.method === 'POST' && url.pathname === '/run') {
      if (demoMode()) return send(res, 409, 'demo mode: nothing to write');
      const { plan, results } = await processBills(bills);
      return send(res, 200, { write: writeEnabled(), totals: plan.totals, results }, 'application/json');
    }
  }

  send(res, 404, 'not found');
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      console.log(JSON.stringify({ event: 'error', path: req.url?.split('?')[0], error: err.message }));
      if (!res.headersSent) {
        send(res, err instanceof StoreError ? 503 : 500, err instanceof StoreError ? err.message : 'Something went wrong. Check the Render logs.');
      }
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, async () => {
    const store = await getStore().catch((err) => { console.log(JSON.stringify({ event: 'store_error', error: err.message })); return { kind: 'error' }; });
    await loadConnection();
    console.log(JSON.stringify({ event: 'started', port, write: writeEnabled(), demo: demoMode(), store: store.kind, google: googleConfigured(), campfireConnected: Boolean(connection()) }));
  });
}
