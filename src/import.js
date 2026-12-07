// Import deal setup and allocation splits from a CSV file.
//
// One row per owner. Columns (header names are matched loosely):
//   Deal              the Deals tag name; a deal not in Campfire yet is
//                     created there (its Deals tag) when the file is saved
//   Billing type      Deal, Fund, Allocation or Expense (blank = Allocation
//                     when the row has a % or $ amount)
//   Billback customer who the row bills (Deal/Fund: the one customer;
//                     Allocation: one owner per row; Expense: blank). A name
//                     not found is a new company: its Campfire customer and
//                     Billback Customer tag are created on save
//   Customer email    optional billing email for a new company
//   %                 Allocation share (or leave blank and give $ amount)
//   $ amount          Allocation share as dollars (optional)
//   Effective from    blank = from the start
//   Effective to      blank = open-ended
//   Approver          optional email; blank leaves the approver as it is
//
// Nothing is saved unless every row checks out: the preview lists every
// problem and everything that would be created in Campfire, and confirming
// re-reads the file against fresh setup.
import { BILLING_TYPES, validateOwners } from './setup.js';

const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
export const MAX_ROWS = 2000;

// Same name matching as linking Billback Customer tags to customers:
// case and spacing ignored.
export const norm = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const COLUMNS = {
  deal: ['deal', 'deals', 'deals tag', 'deal name'],
  billingType: ['billing type', 'type'],
  customer: ['billback customer', 'customer', 'owner', 'bill to', 'billed to'],
  percent: ['%', 'percent', 'percentage', 'share', 'share %', '% share'],
  amount: ['$ amount', 'amount', '$', 'dollars', 'commitment'],
  start: ['effective from', 'from', 'start', 'start date', 'effective date'],
  end: ['effective to', 'to', 'end', 'end date'],
  approver: ['approver', 'approver email'],
  customerEmail: ['customer email', 'billing email', 'company email'],
};
const HEADER = ['Deal', 'Billing type', 'Billback customer', '%', '$ amount', 'Effective from', 'Effective to', 'Approver', 'Customer email'];

// A CSV file to fill in: the columns, and example rows built from real
// names when there are some.
export function templateCsv(config = null, { example = false } = {}) {
  const deals = config?.deals || [];
  const custs = config?.billbackCustomers || [];
  const alloc = deals.find((d) => d.billingType === 'Allocation')?.dealsTag || deals[0]?.dealsTag || 'Project Atlas';
  const single = deals.find((d) => d.dealsTag !== alloc)?.dealsTag || 'Deal XYZ';
  const c1 = custs[0]?.name || 'Fund II Main';
  const c2 = custs[1]?.name || 'Fund II Co-Invest';
  const rows = [
    HEADER,
    [single, 'Deal', c1, '', '', '', '', '', ''],
    [alloc, 'Allocation', c1, '60', '', '', '2026-06-30', '', ''],
    [alloc, 'Allocation', c2, '40', '', '', '2026-06-30', '', ''],
    [alloc, 'Allocation', c1, '50', '', '2026-07-01', '', '', ''],
    [alloc, 'Allocation', c2, '50', '', '2026-07-01', '', '', ''],
  ];
  // A new deal billing a new company, both created in Campfire on save.
  if (example) rows.push(['Project Example (new deal)', 'Deal', 'Example Holdings (new company)', '', '', '', '', '', 'ap@example.com']);
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
const csvCell = (v) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, a leading BOM.
// Tab-separated text (pasted from Excel) works too.
export function parseCsv(text) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const firstLine = s.split(/\r?\n/, 1)[0] || '';
  const sep = !firstLine.includes(',') && firstLine.includes('\t') ? '\t' : (!firstLine.includes(',') && firstLine.includes(';') ? ';' : ',');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

// Dates as YYYY-MM-DD, or M/D/YYYY (and M/D/YY) as Excel saves them.
export function parseDate(v) {
  const s = String(v ?? '').trim();
  if (!s) return { value: '' };
  let y, m, d;
  let hit = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (hit) [, y, m, d] = hit;
  else if ((hit = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/))) {
    [, m, d, y] = hit;
    if (y.length === 2) y = `20${y}`;
  } else return { error: true };
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(iso);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso) return { error: true };
  return { value: iso };
}

const cleanNumber = (v) => String(v ?? '').replace(/[$,%\s]/g, '');

// Check a file against the current setup. Returns
//   { errors: [text], warnings: [text],
//     deals: [{ deal, setup, owners, approver, rows, before, change }],
//     newDeals: [name], newCompanies: [{ name, email, tempId }] }
// where errors name the row (spreadsheet row number, header = row 1).
// Deals and companies not found are planned as new, with negative temporary
// ids (deal.dealsTagId, customer.billbackTagId) that the save swaps for the
// real ones once Campfire has created them.
export function planImport(text, config, { approvers = new Map() } = {}) {
  const errors = [];
  const warnings = [];
  const table = parseCsv(text);
  const none = (e) => ({ errors: [e], warnings: [], deals: [], newDeals: [], newCompanies: [] });
  if (!table.length) return none('The file is empty.');
  const header = table[0].map(norm);
  const col = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  const missing = ['deal', 'customer'].filter((k) => col[k] === undefined);
  if (missing.length) {
    return none(`The first row must be the column names, including ${missing.map((k) => (k === 'deal' ? '"Deal"' : '"Billback customer"')).join(' and ')}. Download the template to see them.`);
  }
  if (col.percent === undefined && col.amount === undefined && col.billingType === undefined) {
    return none('Add a "%" column (or "Billing type" for Deal, Fund and Expense deals).');
  }
  const body = table.slice(1);
  if (!body.length) return none('The file has column names but no rows.');
  if (body.length > MAX_ROWS) return none(`The file has ${body.length} rows; import at most ${MAX_ROWS} at a time.`);

  const dealsByName = new Map(config.deals.map((d) => [norm(d.dealsTag), d]));
  const custsByName = new Map();
  for (const c of config.billbackCustomers) {
    const k = norm(c.name);
    custsByName.set(k, custsByName.has(k) ? 'ambiguous' : c);
  }
  const typeByName = new Map(BILLING_TYPES.map((t) => [t.toLowerCase(), t]));

  // Group rows by deal, keeping each row's spreadsheet number.
  const groups = new Map();
  body.forEach((cells, i) => {
    const n = i + 2;
    const get = (k) => (col[k] === undefined ? '' : cells[col[k]] ?? '');
    const dealName = get('deal');
    if (!dealName) { errors.push(`Row ${n}: no deal name.`); return; }
    let deal = dealsByName.get(norm(dealName));
    if (!deal) {
      // Not in Campfire yet: a new deal, created on save.
      const name = dealName.replace(/\s+/g, ' ');
      if (name.length > 250) { errors.push(`Row ${n}: deal names can be at most 250 characters.`); return; }
      deal = { dealsTag: name, dealsTagId: -(dealsByName.size + 1), billingType: null, customer: null, new: true };
      dealsByName.set(norm(name), deal);
    }
    if (!groups.has(deal.dealsTagId)) groups.set(deal.dealsTagId, { deal, rows: [] });
    groups.get(deal.dealsTagId).rows.push({ n, type: get('billingType'), customer: get('customer'), percent: get('percent'), amount: get('amount'), start: get('start'), end: get('end'), approver: get('approver'), email: get('customerEmail') });
  });

  // New companies: billback customers named in the file but not found.
  const newCompanies = new Map();
  const customerFor = (r, rowErr) => {
    const k = norm(r.customer);
    const c = custsByName.get(k);
    if (c === 'ambiguous') { rowErr(r, `more than one billback customer is called "${r.customer}".`); return null; }
    if (c) return c;
    const name = r.customer.replace(/\s+/g, ' ');
    if (name.length > 250) { rowErr(r, 'company names can be at most 250 characters.'); return null; }
    if (!newCompanies.has(k)) newCompanies.set(k, { name, email: '', tempId: -(newCompanies.size + 1), rows: [] });
    const nc = newCompanies.get(k);
    nc.rows.push(r.n);
    if (r.email) {
      if (!EMAIL_RE.test(r.email)) rowErr(r, `customer email "${r.email}" isn't an email address.`);
      else if (nc.email && nc.email.toLowerCase() !== r.email.toLowerCase()) rowErr(r, `"${name}" is given two different customer emails.`);
      else nc.email = r.email;
    }
    return { name, billbackTagId: nc.tempId, customerId: null, campfireId: null, new: true };
  };

  const deals = [];
  for (const { deal, rows } of groups.values()) {
    const rowErr = (r, text) => errors.push(`Row ${r.n} (${deal.dealsTag}): ${text}`);
    let ok = true;

    // Billing type: one per deal.
    const typed = [...new Set(rows.map((r) => r.type).filter(Boolean).map((t) => typeByName.get(t.toLowerCase()) || `?${t}`))];
    let billingType = typed[0];
    if (typed.some((t) => t.startsWith('?'))) {
      for (const r of rows) if (r.type && !typeByName.has(r.type.toLowerCase())) rowErr(r, `"${r.type}" isn't a billing type (use Deal, Fund, Allocation or Expense).`);
      ok = false;
    } else if (typed.length > 1) {
      errors.push(`${deal.dealsTag}: rows give different billing types (${typed.join(', ')}); a deal has one.`);
      ok = false;
    } else if (!billingType) {
      if (rows.some((r) => r.percent || r.amount)) billingType = 'Allocation';
      else { errors.push(`${deal.dealsTag}: give a billing type (Deal, Fund, Allocation or Expense), or a % for an Allocation.`); ok = false; }
    }

    // Approver: optional, one per deal.
    const approvers = [...new Set(rows.map((r) => r.approver.toLowerCase()).filter(Boolean))];
    let approver = null;
    if (approvers.length > 1) { errors.push(`${deal.dealsTag}: rows give different approvers (${approvers.join(', ')}).`); ok = false; }
    else if (approvers.length) {
      if (EMAIL_RE.test(approvers[0])) approver = approvers[0];
      else { errors.push(`${deal.dealsTag}: approver "${approvers[0]}" isn't an email address.`); ok = false; }
    }

    // Customers by name; one not found is a new company.
    const before = errors.length;
    const resolved = rows.map((r) => (r.customer ? customerFor(r, rowErr) : null));
    if (errors.length > before) ok = false;

    let setup = null;
    let owners = [];
    if (billingType === 'Deal' || billingType === 'Fund') {
      if (rows.length > 1) { errors.push(`${deal.dealsTag}: a ${billingType} deal bills one customer, so give it one row (it has ${rows.length}).`); ok = false; }
      const r = rows[0];
      const c = resolved[0];
      if (!r.customer) { rowErr(r, `a ${billingType} deal needs its billback customer.`); ok = false; }
      const pctVal = cleanNumber(r.percent);
      if (pctVal && Number(pctVal) !== 100) { rowErr(r, `a ${billingType} deal bills 100%; leave % blank or put 100.`); ok = false; }
      if (r.amount || r.start || r.end) { rowErr(r, `$ amount and dates are only for Allocation deals; leave them blank.`); ok = false; }
      setup = { billingType, customer: c || null, allocationId: null };
    } else if (billingType === 'Expense') {
      for (const r of rows) if (r.customer || r.percent || r.amount || r.start || r.end) { rowErr(r, 'an Expense deal isn\'t billed back; leave customer, %, $ amount and dates blank.'); ok = false; }
      if (rows.length > 1) { errors.push(`${deal.dealsTag}: an Expense deal needs one row (it has ${rows.length}).`); ok = false; }
      setup = { billingType, customer: null, allocationId: null };
    } else if (billingType === 'Allocation') {
      const input = [];
      rows.forEach((r, i) => {
        if (!r.customer) { rowErr(r, 'every Allocation row needs a billback customer.'); ok = false; }
        const s = parseDate(r.start);
        const e = parseDate(r.end);
        if (s.error) { rowErr(r, `Effective from "${r.start}" isn't a date (use YYYY-MM-DD or M/D/YYYY).`); ok = false; }
        if (e.error) { rowErr(r, `Effective to "${r.end}" isn't a date (use YYYY-MM-DD or M/D/YYYY).`); ok = false; }
        const pct = cleanNumber(r.percent);
        const amt = cleanNumber(r.amount);
        if (!pct && !amt) { rowErr(r, 'give a % (or a $ amount).'); ok = false; }
        if (pct && !Number.isFinite(Number(pct))) { rowErr(r, `"${r.percent}" isn't a percentage.`); ok = false; }
        if (amt && !Number.isFinite(Number(amt))) { rowErr(r, `"${r.amount}" isn't a $ amount.`); ok = false; }
        input.push({ customerTagId: resolved[i]?.billbackTagId ?? '', amount: amt, percent: pct, start: s.value || '', end: e.value || '' });
      });
      if (ok) {
        // The same checks as the Deals screen: shares 0–100, start before
        // end, every period's owners totalling 100% (which also catches
        // overlapping periods), and $ or % but not both in one period.
        const v = validateOwners(input, [...config.billbackCustomers, ...resolved.filter((c) => c?.new)]);
        if (v.errors.length) { for (const e of v.errors) errors.push(`${deal.dealsTag}: ${e.replace(/^Owner (\d+):/, (_, k) => `row ${rows[Number(k) - 1].n}:`)}`); ok = false; }
        owners = v.rows;
      }
      setup = { billingType, customer: null, allocationId: null };
    }
    if (!ok) continue;
    deals.push({ deal, setup, owners, approver, rows: rows.map((r) => r.n), before: describeCurrent(deal, config), change: '' });
  }

  for (const d of deals) {
    d.change = changeOf(d, config);
    if (d.change === 'No change' && d.approver && d.approver !== String(approvers.get(d.deal.dealsTagId) || '').toLowerCase()) d.change = 'Changed';
  }
  deals.sort((a, b) => a.deal.dealsTag.localeCompare(b.deal.dealsTag));

  // Only what's used by deals that check out gets created.
  const usedTemp = new Set(deals.flatMap((d) => [d.setup.customer, ...d.owners.map((o) => o.customer)]).filter((c) => c?.new).map((c) => c.billbackTagId));
  const companies = [...newCompanies.values()].filter((c) => usedTemp.has(c.tempId));
  const newDeals = deals.filter((d) => d.deal.new).map((d) => d.deal.dealsTag);
  // A new name that looks like one already there is probably a typo.
  for (const d of deals.filter((x) => x.deal.new)) {
    const near = closest(d.deal.dealsTag, config.deals.map((x) => x.dealsTag));
    if (near) warnings.push(`New deal "${d.deal.dealsTag}" looks like the existing deal "${near}". If it's the same deal, fix the spelling.`);
  }
  for (const c of companies) {
    const near = closest(c.name, config.billbackCustomers.map((x) => x.name));
    if (near) warnings.push(`New company "${c.name}" (row ${c.rows.join(', ')}) looks like the existing billback customer "${near}". If it's the same, fix the spelling.`);
  }
  return { errors, warnings, deals, newDeals, newCompanies: companies.map(({ name, email, tempId }) => ({ name, email: email || null, tempId })) };
}

// The existing name a new one is probably a misspelling of, if any: the same
// letters and digits, or one or two edits apart.
const squash = (x) => norm(x).replace(/[^a-z0-9]/g, '');
function closest(name, names) {
  const a = squash(name);
  if (a.length < 4) return null;
  let best = null;
  let bestD = 3;
  for (const n of names) {
    const b = squash(n);
    if (a === b) return n;
    if (Math.abs(a.length - b.length) > 2) continue;
    const d = editDistance(a, b, bestD);
    if (d < bestD) { best = n; bestD = d; }
  }
  return bestD <= (a.length >= 8 ? 2 : 1) ? best : null;
}
function editDistance(a, b, cap) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      low = Math.min(low, cur[j]);
    }
    if (low >= cap) return cap;
    prev = cur;
  }
  return prev[b.length];
}

// After Campfire has created them: swap the temporary ids for real ones.
//   dealIds: Map tempId → Deals tag id; companies: Map tempId → customer
export function resolveCreated(deals, dealIds, companies) {
  const fix = (c) => (c?.new ? companies.get(c.billbackTagId) : c);
  return deals.map((d) => ({
    dealsTagId: d.deal.new ? dealIds.get(d.deal.dealsTagId) : d.deal.dealsTagId,
    name: d.deal.dealsTag,
    setup: { ...d.setup, customer: fix(d.setup.customer) || null },
    owners: d.owners.map((o) => ({ ...o, customer: fix(o.customer) })),
    approver: d.approver,
    isNew: Boolean(d.deal.new),
  }));
}

// The deal's setup today, in words.
function describeCurrent(deal, config) {
  if (deal.new) return 'Not in Campfire yet';
  if (!deal.billingType) return 'Needs setup';
  if (deal.billingType === 'Allocation') {
    if (deal.allocation) return `Allocation · saved allocation ${deal.allocation.name}`;
    const n = config.allocations.filter((a) => a.dealsTagId === deal.dealsTagId).length;
    return `Allocation · ${n} owner row${n === 1 ? '' : 's'}`;
  }
  if (deal.billingType === 'Expense') return 'Expense';
  return `${deal.billingType} · bills ${deal.customer?.name ?? '—'}`;
}

// New, Changed or No change, comparing with the current setup.
function changeOf(d, config) {
  const { deal, setup, owners } = d;
  if (deal.new) return 'New deal';
  if (!deal.billingType) return 'New setup';
  if (owners.some((o) => o.customer?.new) || setup.customer?.new) return 'Changed';
  if (deal.billingType !== setup.billingType) return 'Changed';
  if (setup.billingType === 'Deal' || setup.billingType === 'Fund') {
    return Number(deal.customer?.billbackTagId) === Number(setup.customer?.billbackTagId) ? 'No change' : 'Changed';
  }
  if (setup.billingType === 'Allocation') {
    if (deal.allocation) return 'Changed';
    const key = (o) => [o.customer?.billbackTagId, Math.round(Number(o.percent) * 1e6), o.amount ?? '', o.start || '', o.end || ''].join('|');
    const now = config.allocations.filter((a) => a.dealsTagId === deal.dealsTagId).map(key).sort();
    const next = owners.map(key).sort();
    return now.length === next.length && now.every((k, i) => k === next[i]) ? 'No change' : 'Changed';
  }
  return 'No change';
}

// Pull the file out of a multipart/form-data body (the upload form), or the
// pasted text. Returns { text, filename }.
export function readUpload(contentType, raw) {
  const ct = String(contentType || '');
  const m = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!/multipart\/form-data/i.test(ct) || !m) {
    const form = new URLSearchParams(raw.toString('utf8'));
    return { text: form.get('csv') || '', filename: '', fields: form };
  }
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  const fields = new URLSearchParams();
  let text = '';
  let filename = '';
  let at = raw.indexOf(boundary);
  while (at >= 0) {
    const start = at + boundary.length;
    if (raw.slice(start, start + 2).toString() === '--') break;
    const next = raw.indexOf(boundary, start);
    if (next < 0) break;
    const part = raw.slice(start + 2, next - 2); // skip CRLF after boundary and before the next
    const split = part.indexOf('\r\n\r\n');
    if (split >= 0) {
      const head = part.slice(0, split).toString('utf8');
      const content = part.slice(split + 4);
      const name = head.match(/name="([^"]*)"/i)?.[1];
      const fname = head.match(/filename="([^"]*)"/i)?.[1];
      if (fname !== undefined) {
        if (content.length && name === 'file') { text = content.toString('utf8'); filename = fname; }
      } else if (name) fields.append(name, content.toString('utf8'));
    }
    at = next;
  }
  if (!text) text = fields.get('csv') || '';
  return { text, filename, fields };
}

// Is it a spreadsheet we can't read yet? (Excel files start "PK", a zip.)
export const looksLikeExcel = (text, filename = '') => /\.xlsx?$/i.test(filename) || String(text).startsWith('PK\u0003\u0004');
