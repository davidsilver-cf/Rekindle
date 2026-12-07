// Import deal setup and allocation splits from a CSV file.
//
// One row per owner. Columns (header names are matched loosely):
//   Deal              the Deals tag name (must already exist)
//   Billing type      Deal, Fund, Allocation or Expense (blank = Allocation
//                     when the row has a % or $ amount)
//   Billback customer who the row bills (Deal/Fund: the one customer;
//                     Allocation: one owner per row; Expense: blank)
//   %                 Allocation share (or leave blank and give $ amount)
//   $ amount          Allocation share as dollars (optional)
//   Effective from    blank = from the start
//   Effective to      blank = open-ended
//   Approver          optional email; blank leaves the approver as it is
//
// Nothing is saved unless every row checks out: the preview lists every
// problem, and confirming re-reads the file against fresh setup.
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
};
const HEADER = ['Deal', 'Billing type', 'Billback customer', '%', '$ amount', 'Effective from', 'Effective to', 'Approver'];

// A CSV file to fill in: the columns, and example rows built from real
// names when there are some.
export function templateCsv(config = null) {
  const deals = config?.deals || [];
  const custs = config?.billbackCustomers || [];
  const alloc = deals.find((d) => d.billingType === 'Allocation')?.dealsTag || deals[0]?.dealsTag || 'Project Atlas';
  const single = deals.find((d) => d.dealsTag !== alloc)?.dealsTag || 'Deal XYZ';
  const c1 = custs[0]?.name || 'Fund II Main';
  const c2 = custs[1]?.name || 'Fund II Co-Invest';
  const rows = [
    HEADER,
    [single, 'Deal', c1, '', '', '', '', ''],
    [alloc, 'Allocation', c1, '60', '', '', '2026-06-30', ''],
    [alloc, 'Allocation', c2, '40', '', '', '2026-06-30', ''],
    [alloc, 'Allocation', c1, '50', '', '2026-07-01', '', ''],
    [alloc, 'Allocation', c2, '50', '', '2026-07-01', '', ''],
  ];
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
//   { errors: [text], deals: [{ deal, setup, owners, approver, rows, before, change }] }
// where errors name the row (spreadsheet row number, header = row 1).
export function planImport(text, config) {
  const errors = [];
  const table = parseCsv(text);
  if (!table.length) return { errors: ['The file is empty.'], deals: [] };
  const header = table[0].map(norm);
  const col = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  const missing = ['deal', 'customer'].filter((k) => col[k] === undefined);
  if (missing.length) {
    return { errors: [`The first row must be the column names, including ${missing.map((k) => (k === 'deal' ? '"Deal"' : '"Billback customer"')).join(' and ')}. Download the template to see them.`], deals: [] };
  }
  if (col.percent === undefined && col.amount === undefined && col.billingType === undefined) {
    return { errors: ['Add a "%" column (or "Billing type" for Deal, Fund and Expense deals).'], deals: [] };
  }
  const body = table.slice(1);
  if (!body.length) return { errors: ['The file has column names but no rows.'], deals: [] };
  if (body.length > MAX_ROWS) return { errors: [`The file has ${body.length} rows; import at most ${MAX_ROWS} at a time.`], deals: [] };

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
    const deal = dealsByName.get(norm(dealName));
    if (!deal) { errors.push(`Row ${n}: no deal called "${dealName}" (deals are Deals tags in Campfire; create it first with New deal).`); return; }
    if (!groups.has(deal.dealsTagId)) groups.set(deal.dealsTagId, { deal, rows: [] });
    groups.get(deal.dealsTagId).rows.push({ n, type: get('billingType'), customer: get('customer'), percent: get('percent'), amount: get('amount'), start: get('start'), end: get('end'), approver: get('approver') });
  });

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

    // Customers by name.
    const resolved = rows.map((r) => {
      if (!r.customer) return null;
      const c = custsByName.get(norm(r.customer));
      if (c === 'ambiguous') { rowErr(r, `more than one billback customer is called "${r.customer}".`); ok = false; return null; }
      if (!c) { rowErr(r, `no billback customer called "${r.customer}" (create it with New deal → New company, or add the Billback Customer tag in Campfire).`); ok = false; return null; }
      return c;
    });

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
        const v = validateOwners(input, config.billbackCustomers);
        if (v.errors.length) { for (const e of v.errors) errors.push(`${deal.dealsTag}: ${e.replace(/^Owner (\d+):/, (_, k) => `row ${rows[Number(k) - 1].n}:`)}`); ok = false; }
        owners = v.rows;
      }
      setup = { billingType, customer: null, allocationId: null };
    }
    if (!ok) continue;
    deals.push({ deal, setup, owners, approver, rows: rows.map((r) => r.n), before: describeCurrent(deal, config), change: '' });
  }

  for (const d of deals) d.change = changeOf(d, config);
  deals.sort((a, b) => a.deal.dealsTag.localeCompare(b.deal.dealsTag));
  return { errors, deals };
}

// The deal's setup today, in words.
function describeCurrent(deal, config) {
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
  if (!deal.billingType) return 'New setup';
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
