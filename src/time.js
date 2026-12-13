// Billing back time, at cost.
//
// Rekindle doesn't care where time is tracked, only the shape it arrives in.
// Every source (the CSV import, the time API, later Ember or a timesheet
// app) becomes the same time entry: date, employee, hours, deal, description.
//
//   1. import  Check each entry (deal set up, employee known, a cost rate),
//              value it at the employee's Hourly Cost Rate (a custom field
//              on their Campfire Employee payee) and save it. The rate is kept
//              on the entry, so a later raise doesn't change it. The same
//              entry is never imported twice (see entryKey).
//   2. post    One Campfire journal entry per batch: for each entry
//              Dr unbilled receivable (13190) / Cr the time recovery account
//              (a contra account under salaries), tagged with the deal, the
//              Recharge Category for time and Billback Status = Pending.
//   3. bill    From then on an entry is a line like any bill line: split by
//              the deal's owners on its work date, approved with the deal,
//              invoiced (Dr AR / Cr 13190) or reclassed, then Billed.
//
// Inside the engine a posted entry is a "time bill" with negative ids
// (bill and line id = -entry id), so it can't collide with Campfire's ids.
// Steps that write back to a bill (marking lines Billed) mark the entry in
// Rekindle's database instead.
import { parseCsv, parseDate, norm } from './import.js';

export const MAX_TIME_ROWS = 5000;
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const money = (cents) => Math.round(cents) / 100;

// ---- Settings (config/rekindle.json "time", or Render environment variables)
const envNum = (name) => (process.env[name] ? Number(process.env[name]) : null);
// Saved on Settings → Workspace setup first, then Render, then config/rekindle.json.
export function timeSettings(config) {
  const t = config.time || {};
  const pick = (key, envName) => (config.saved?.[`time.${key}`] != null ? t[key] : envNum(envName) || t[key] || null);
  return {
    rateField: t.rateField || 'custom_field_hourly_cost_rate',
    categoryTagId: pick('categoryTagId', 'REKINDLE_TIME_CATEGORY_TAG_ID') || t.rechargeCategoryTagId || null,
    categoryName: t.rechargeCategoryName || 'Professional Time',
    recoveryAccountId: pick('recoveryAccountId', 'REKINDLE_TIME_RECOVERY_ACCOUNT_ID'),
    unbilledAccountId: pick('unbilledAccountId', 'REKINDLE_UNBILLED_ACCOUNT_ID'),
    entityId: pick('entityId', 'REKINDLE_TIME_ENTITY_ID'),
  };
}

// What's missing before time can be posted.
export function settingsProblems(config) {
  const s = timeSettings(config);
  const p = [];
  if (!s.recoveryAccountId) p.push('No time recovery account (the contra account under salaries that posting time credits). Set it on Settings → Workspace setup.');
  if (!s.unbilledAccountId) p.push("No unbilled receivable account ID (13190's Campfire ID). Set it on Settings → Workspace setup (Find in Campfire fills it).");
  if (!s.entityId) p.push('No entity for time journal entries. Set it on Settings → Workspace setup.');
  if (!s.categoryTagId) p.push(`No Recharge Category tag for time. Create "${s.categoryName}" in the Recharge Category tag group then use Find in Campfire on Settings → Workspace setup.`);
  return p;
}

// ---- Import

const COLUMNS = {
  date: ['entry_date', 'entry date', 'date', 'work date', 'day'],
  email: ['employee_email', 'employee email', 'email', 'work email'],
  name: ['employee_name', 'employee name', 'employee', 'name', 'person', 'staff'],
  hours: ['hours', 'hrs', 'time', 'duration'],
  deal: ['deal', 'deals', 'deals tag', 'deal name', 'project'],
  description: ['description', 'notes', 'note', 'task', 'memo'],
  externalId: ['external_id', 'external id', 'id', 'entry id', 'source id'],
};
export const TIME_HEADER = ['entry_date', 'employee_email', 'employee_name', 'hours', 'deal', 'description', 'external_id'];

const csvCell = (v) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
// Tag groups a time entry can carry as columns: every group except the ones
// Rekindle sets itself (Deals, Billback Status/Customer, Recharge Category,
// Billing Group).
export function importTagGroups(groups, config) {
  const reserved = new Set(Object.values(config.tagGroups || {}).map(Number));
  return (groups || []).filter((g) => !reserved.has(Number(g.id)));
}

export function timeTemplateCsv(config = null, employees = [], tagGroups = []) {
  const deals = (config?.deals || []).filter((d) => d.billingType && d.billingType !== 'Expense');
  const d1 = deals[0]?.dealsTag || 'Project Falcon';
  const d2 = deals[1]?.dealsTag || d1;
  const e1 = employees[0] || { email: 'jsmith@examplecapital.com', name: 'Jordan Smith' };
  const e2 = employees[1] || e1;
  // One optional column per tag group, filled with one of its tags on the first row.
  const extra = tagGroups.map((g) => g.name);
  const sample = tagGroups.map((g) => g.tags?.[0]?.name || '');
  const blank = tagGroups.map(() => '');
  const rows = [
    [...TIME_HEADER, ...extra],
    ['2026-12-07', e1.email || '', e1.name, '2.5', d1, 'Lender diligence call and follow-up notes', '', ...sample],
    ['2026-12-07', e2.email || '', e2.name, '4', d1, 'QoE review with accounting advisors', '', ...blank],
    ['2026-12-08', e1.email || '', e1.name, '1.25', d2, 'Board deck prep', '', ...blank],
  ];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// Employees are Campfire vendors. Matched by email when the row has one and a
// vendor carries it, else by name (case and spacing ignored).
export function employeeIndex(employees) {
  const byEmail = new Map();
  const byName = new Map();
  for (const e of employees) {
    if (e.email) byEmail.set(e.email.toLowerCase(), byEmail.has(e.email.toLowerCase()) ? 'ambiguous' : e);
    const k = norm(e.name);
    if (k) byName.set(k, byName.has(k) ? 'ambiguous' : e);
  }
  return { byEmail, byName };
}

// The key that stops the same entry being imported twice. With an external
// id from the source, that; otherwise the row's own fields plus how many
// identical rows came before it in the same file, so uploading the same
// file (or a longer export that includes it) again adds nothing.
export function entryKey({ source, externalId, date, who, dealsTagId, hours, description }, occurrence = 1) {
  if (externalId) return `${source}:${externalId}`;
  return ['row', date, who, dealsTagId, Number(hours).toFixed(2), norm(description), occurrence].join('|');
}

const cleanHours = (v) => String(v ?? '').replace(/[,\s]|hrs?$/gi, '');

// Check entries against the current deals and employees. input is CSV text
// or an array of objects (the time API) with the same field names.
// Returns { errors, warnings, entries, duplicates } where entries are ready
// to save and duplicates counts rows already in Rekindle (skipped).
//
// tagGroups: [{ id, name, tags: [{ id, name }] }] (see importTagGroups): a
// column (or API field) named like a group puts that group's tag, by name,
// on the entry.
export function planTimeImport(input, { config, employees, existingKeys = new Set(), source = 'csv', tagGroups = [] }) {
  const errors = [];
  const warnings = [];
  const none = (e) => ({ errors: [e], warnings: [], entries: [], duplicates: 0 });
  tagGroups = importTagGroups(tagGroups, config);
  let rows;
  if (Array.isArray(input)) {
    if (!input.length) return none('No entries were sent.');
    const field = { date: 'entry_date', email: 'employee_email', name: 'employee_name', hours: 'hours', deal: 'deal', description: 'description', externalId: 'external_id' };
    rows = input.map((o, i) => {
      const byName = new Map(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [norm(k), v]));
      return { n: i + 1, get: (k) => String(o?.[field[k]] ?? o?.[k] ?? '').trim(), tag: (g) => String(byName.get(norm(g.name)) ?? '').trim() };
    });
  } else {
    const table = parseCsv(input);
    if (!table.length) return none('The file is empty.');
    const header = table[0].map(norm);
    const col = {};
    for (const [key, names] of Object.entries(COLUMNS)) {
      const i = header.findIndex((h) => names.includes(h));
      if (i >= 0) col[key] = i;
    }
    const missing = ['date', 'hours', 'deal'].filter((k) => col[k] === undefined);
    if (col.email === undefined && col.name === undefined) missing.push('employee');
    if (missing.length) return none(`The first row must be the column names, including ${missing.map((m) => `"${{ date: 'entry_date', hours: 'hours', deal: 'deal', employee: 'employee_email or employee_name' }[m]}"`).join(', ')}. Download the template to see them.`);
    const known = new Set(Object.values(col));
    const groupCol = new Map();
    for (const g of tagGroups) {
      const i = header.findIndex((h, j) => !known.has(j) && h === norm(g.name));
      if (i >= 0) { groupCol.set(g.id, i); known.add(i); }
    }
    const unknown = table[0].filter((h, j) => h && !known.has(j));
    if (unknown.length) warnings.push(`Column${unknown.length === 1 ? '' : 's'} ${unknown.map((h) => `"${h}"`).join(', ')} ${unknown.length === 1 ? "isn't a" : "aren't"} time field${unknown.length === 1 ? '' : 's'} or tag group${unknown.length === 1 ? '' : 's'}, so ${unknown.length === 1 ? "it's" : "they're"} ignored.`);
    rows = table.slice(1).map((cells, i) => ({
      n: i + 2,
      get: (k) => (col[k] === undefined ? '' : String(cells[col[k]] ?? '').trim()),
      tag: (g) => (groupCol.has(g.id) ? String(cells[groupCol.get(g.id)] ?? '').trim() : ''),
    }));
    if (!rows.length) return none('The file has column names but no rows.');
  }
  if (rows.length > MAX_TIME_ROWS) return none(`That's ${rows.length} entries; import at most ${MAX_TIME_ROWS} at a time.`);

  const where = (r) => (Array.isArray(input) ? `Entry ${r.n}` : `Row ${r.n}`);
  const dealsByName = new Map();
  for (const d of config.deals || []) {
    const k = norm(d.dealsTag);
    dealsByName.set(k, dealsByName.has(k) ? 'ambiguous' : d);
  }
  const { byEmail, byName } = employeeIndex(employees);
  const seen = new Map();
  const entries = [];
  let duplicates = 0;
  const noRate = new Set();

  for (const r of rows) {
    const rowErrs = [];
    const date = parseDate(r.get('date'));
    if (!r.get('date')) rowErrs.push('no date.');
    else if (date.error) rowErrs.push(`"${r.get('date')}" isn't a date (use YYYY-MM-DD or M/D/YYYY).`);

    const hoursText = cleanHours(r.get('hours'));
    const hours = Number(hoursText);
    if (!hoursText) rowErrs.push('no hours.');
    else if (!Number.isFinite(hours) || hours <= 0) rowErrs.push(`"${r.get('hours')}" isn't a number of hours.`);
    else if (hours > 24) rowErrs.push(`${hours} hours in one day; split it by day.`);
    else if (Math.abs(Math.round(hours * 100) - hours * 100) > 1e-6) rowErrs.push(`${hours} hours: use at most two decimals (e.g. 1.25).`);

    const dealName = r.get('deal');
    const deal = dealName ? dealsByName.get(norm(dealName)) : null;
    if (!dealName) rowErrs.push('no deal.');
    else if (deal === 'ambiguous') rowErrs.push(`more than one deal is called "${dealName}".`);
    else if (!deal) rowErrs.push(`no deal called "${dealName}". Time is booked to existing deals only; check the spelling or create the deal first.`);
    else if (!deal.billingType) rowErrs.push(`"${deal.dealsTag}" needs setup on the Deals screen before time can be billed to it.`);

    const email = r.get('email').toLowerCase();
    const name = r.get('name');
    if (email && !EMAIL_RE.test(email)) rowErrs.push(`"${r.get('email')}" isn't an email address.`);
    let emp = null;
    if (email && byEmail.get(email) && byEmail.get(email) !== 'ambiguous') emp = byEmail.get(email);
    else if (name && byName.get(norm(name)) && byName.get(norm(name)) !== 'ambiguous') emp = byName.get(norm(name));
    if (!email && !name) rowErrs.push('no employee (employee_email or employee_name).');
    else if (!emp) {
      const amb = (email && byEmail.get(email) === 'ambiguous') || (name && byName.get(norm(name)) === 'ambiguous');
      rowErrs.push(amb
        ? `more than one Campfire vendor matches ${email || name}; give the employee's email, and put it on their Employee payee record.`
        : `no Campfire Employee or Vendor payee for ${email || name}. Each person needs an Employee payee record with their email (or exactly the same name).`);
    } else if (!(Number(emp.rate) > 0)) {
      noRate.add(emp.name);
      rowErrs.push(`${emp.name} has no Hourly Cost Rate on their Campfire payee record.`);
    }

    // Tag columns: each value must be a tag in its group (case and spacing ignored).
    const tags = [];
    for (const g of tagGroups) {
      const v = r.tag(g);
      if (!v) continue;
      const t = (g.tags || []).find((x) => norm(x.name) === norm(v));
      if (t) tags.push({ id: Number(t.id), group: Number(g.id), name: t.name });
      else rowErrs.push(`no ${g.name} tag called "${v}".`);
    }

    const description = r.get('description').slice(0, 500);
    if (rowErrs.length) { for (const e of rowErrs) errors.push(`${where(r)}: ${e}`); continue; }

    if (deal.billingType === 'Expense') warnings.push(`${where(r)}: "${deal.dealsTag}" is an Expense deal, so this time won't be billed back; after posting it goes to Reclass.`);
    const externalId = r.get('externalId') || null;
    const who = emp.email || `vendor:${emp.id}`;
    const base = { source, externalId, date: date.value, who, dealsTagId: deal.dealsTagId, hours, description };
    const plain = entryKey(base, 0);
    const occ = (seen.get(plain) || 0) + 1;
    seen.set(plain, occ);
    const key = entryKey(base, occ);
    if (externalId && occ > 1) { errors.push(`${where(r)}: external_id "${externalId}" is used twice in this file.`); continue; }
    if (existingKeys.has(key)) { duplicates++; continue; }
    const rateCents = Math.round(Number(emp.rate) * 100);
    entries.push({
      key, source, externalId, row: r.n,
      date: date.value, employeeEmail: emp.email || email || null, employeeName: emp.name, vendorId: emp.id ?? null,
      hours, rateCents, costCents: Math.round(hours * rateCents),
      dealsTagId: deal.dealsTagId, dealsTagName: deal.dealsTag, billingType: deal.billingType, description, tags,
    });
  }
  if (noRate.size) warnings.unshift(`Add the Hourly Cost Rate on the payee record of: ${[...noRate].join(', ')}.`);
  return { errors, warnings, entries, duplicates };
}

// ---- Time entries as lines the engine bills back

export const isTimeId = (id) => Number(id) < 0;
export const timeEntryIdOf = (id) => -Number(id);

// A posted time entry as a one-line bill, so the engine allocates, approves,
// invoices and reclasses it like any other unbilled line.
export function timeBill(e, config) {
  const s = timeSettings(config);
  const g = config.tagGroups;
  const dealName = (config.deals || []).find((d) => Number(d.dealsTagId) === Number(e.deals_tag_id))?.dealsTag || e.deals_tag_name;
  const tags = [
    { id: Number(e.deals_tag_id), group: g.deals, name: dealName, is_deleted: false },
    { id: config.billbackStatusTags.Pending, group: g.billbackStatus, name: 'Pending', is_deleted: false },
  ];
  if (s.categoryTagId) tags.push({ id: Number(s.categoryTagId), group: g.rechargeCategory, name: s.categoryName, is_deleted: false });
  for (const t of entryTags(e)) tags.push({ id: Number(t.id), group: Number(t.group), name: t.name, is_deleted: false });
  const hours = Number(e.hours);
  return {
    id: -Number(e.id),
    bill_number: `TIME-${e.id}`,
    bill_date: e.entry_date,
    vendor: e.vendor_id ? Number(e.vendor_id) : null,
    vendor_name: e.employee_name,
    entity: e.entity_id ?? s.entityId,
    entity_name: null,
    rekindleTime: true,
    time: { entryId: Number(e.id), hours, rateCents: Number(e.rate_cents), employee: e.employee_name, jeId: e.campfire_je_id ? Number(e.campfire_je_id) : null, jeNumber: e.je_number || null },
    lines: [{
      id: -Number(e.id),
      account: s.unbilledAccountId,
      account_number: config.unbilledAccountNumber,
      amount: money(Number(e.cost_cents)),
      department: e.department_id ? Number(e.department_id) : null,
      description: `${e.employee_name}, ${fmtHours(hours)} at ${usdRate(Number(e.rate_cents))}/hr${e.description ? `: ${e.description}` : ''}`,
      tags,
    }],
  };
}
const entryTags = (e) => (Array.isArray(e.tags) ? e.tags : typeof e.tags === 'string' ? JSON.parse(e.tags || '[]') : []);
export const timeBills = (entries, config) => entries.map((e) => timeBill(e, config));
export const fmtHours = (h) => `${Number(h).toLocaleString('en-US', { maximumFractionDigits: 2 })} hr${Number(h) === 1 ? '' : 's'}`;
const usdRate = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

// ---- Post: the time journal entry

export function prepareTimePost({ entries, config, date, ref }) {
  const problems = [...settingsProblems(config)];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) problems.push('Pick a journal entry date.');
  if (!entries.length) problems.push('Select at least one time entry.');
  for (const e of entries) if (e.status !== 'imported' || e.time_run_id) problems.push(`Time entry ${e.id} is already posted or being posted.`);
  if (problems.length) return { problems, run: null };
  const s = timeSettings(config);
  const transactions = [];
  for (const e of entries) {
    const amt = money(Number(e.cost_cents));
    const what = `Time ${e.entry_date}: ${e.employee_name}, ${fmtHours(e.hours)} on ${e.deals_tag_name}${e.description ? ` (${e.description})` : ''}`.slice(0, 250);
    const common = {
      ...(e.department_id ? { department: Number(e.department_id) } : {}),
      ...(e.vendor_id ? { vendor: Number(e.vendor_id) } : {}),
      bank_description: what,
    };
    const dealAndCategory = [{ id: Number(e.deals_tag_id) }, ...(s.categoryTagId ? [{ id: Number(s.categoryTagId) }] : []), ...entryTags(e).map((t) => ({ id: Number(t.id) }))];
    // The debit is what Rekindle bills back: Billback Status = Pending.
    transactions.push({ account: Number(s.unbilledAccountId), debit_amount_native: amt, debit_amount: amt, tags: [...dealAndCategory, { id: config.billbackStatusTags.Pending }], ...common });
    transactions.push({ account: Number(s.recoveryAccountId), credit_amount_native: amt, credit_amount: amt, tags: dealAndCategory, ...common });
  }
  const total = entries.reduce((t, e) => t + Number(e.cost_cents), 0);
  const hours = entries.reduce((t, e) => t + Number(e.hours), 0);
  return {
    problems: [],
    run: {
      ref, entity_id: Number(s.entityId), je_date: date, total_cents: total,
      payload: {
        request: {
          date, type: 'journal_entry', entity: Number(s.entityId),
          memo: `Rekindle time ${ref}: ${entries.length} time entr${entries.length === 1 ? 'y' : 'ies'}, ${fmtHours(hours)} at cost, to bill back`,
          ref_number: ref, transactions,
        },
        entries: entries.map((e) => ({ id: Number(e.id), employee: e.employee_name, date: e.entry_date, hours: Number(e.hours), deal: e.deals_tag_name, cents: Number(e.cost_cents) })),
      },
    },
  };
}

const definiteRefusal = (err) => err.status >= 400 && err.status < 500 && ![408, 409, 429].includes(err.status);

// Post a reserved run's journal entry. api = { createJournalEntry }.
export async function advanceTimePost(runId, { store, api, log = () => {} }) {
  const run = await store.getTimeRun(runId);
  const say = (event, extra = {}) => log(JSON.stringify({ event, timeRun: run.id, ref: run.ref, ...extra }));
  if (run.status !== 'creating') return run;
  try {
    const je = await api.createJournalEntry(run.payload.request);
    await store.finishTimePost(run.id, { campfire_je_id: je.id, je_number: je.order ? String(je.order) : String(je.id) });
    say('time_posted', { campfireJeId: je.id, entries: run.payload.entries.length });
  } catch (err) {
    if (definiteRefusal(err)) {
      await store.releaseTimePost(run.id, `Campfire refused the journal entry: ${err.message}`);
      say('time_refused', { error: err.message });
    } else {
      await store.updateTimeRun(run.id, { status: 'unknown', error: `Not sure whether Campfire created the journal entry (${err.message}). Check Campfire for reference ${run.ref} before doing anything else.` });
      say('time_unknown', { error: err.message });
    }
  }
  return store.getTimeRun(run.id);
}

export async function startTimePost({ entries, config, store, api, user, date, log }) {
  const ref = `RK-TM-${Date.now().toString(36).toUpperCase()}`;
  const prep = prepareTimePost({ entries, config, date, ref });
  if (prep.problems.length) return { ok: false, problems: prep.problems };
  const id = await store.reserveTimePost({ ...prep.run, created_by: user.email }, entries.map((e) => Number(e.id)));
  await store.audit(user.email, 'time_post_start', { ref, cents: prep.run.total_cents, entries: entries.map((e) => Number(e.id)) });
  return { ok: true, run: await advanceTimePost(id, { store, api, log }) };
}

// After an invoice or reclass: the time entries behind the lines it finished.
// statusByLine: lineId -> Billback Status tag id the line would be given.
export async function markTimeLines(statusByLine, { store, config }) {
  const s = config.billbackStatusTags;
  const billed = [];
  const expensed = [];
  for (const [lineId, status] of statusByLine) {
    if (status === s.Billed) billed.push(timeEntryIdOf(lineId));
    else if (status === s.Expensed) expensed.push(timeEntryIdOf(lineId));
  }
  if (billed.length) await store.setTimeStatus(billed, 'billed');
  if (expensed.length) await store.setTimeStatus(expensed, 'expensed');
}
