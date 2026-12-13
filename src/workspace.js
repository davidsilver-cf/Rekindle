// Workspace settings: everything about one customer's Campfire that Rekindle
// needs to know (tag group and tag IDs, accounts, the invoice product, time
// billing), kept in Rekindle's database and edited on Settings → Workspace
// setup. Saved settings win over Render variables, which win over
// config/rekindle.json (now only a starter), so a new customer needs no repo
// edits. "Find in Campfire" fills them by name.
import { norm } from './import.js';

// Every setting, in the order Settings shows them. path is where it lives in
// the config the engine runs on; find says how "Find in Campfire" fills it.
export const FIELDS = [
  { area: 'Tag groups', path: 'tagGroups.deals', label: 'Deals', required: true, find: { group: 'Deals' }, hint: 'One tag per deal; AP puts it on every reimbursable line.' },
  { area: 'Tag groups', path: 'tagGroups.billbackStatus', label: 'Billback Status', required: true, find: { group: 'Billback Status' }, hint: 'Pending, Allocated Pending Invoice, Billed, To be expensed, Expensed, …' },
  { area: 'Tag groups', path: 'tagGroups.billbackCustomer', label: 'Billback Customer', required: true, find: { group: 'Billback Customer' }, hint: 'One tag per party invoiced, linked to its Campfire customer.' },
  { area: 'Tag groups', path: 'tagGroups.rechargeCategory', label: 'Recharge Category', required: true, find: { group: 'Recharge Category' }, hint: 'Legal, Travel, Professional Time, …' },
  { area: 'Tag groups', path: 'tagGroups.billingGroup', label: 'Billing Group', required: false, find: { group: 'Billing Group' }, hint: 'Optional: invoice one group of deals at a time.' },
  ...['Pending', 'Allocated Pending Invoice', 'Billed', 'To be expensed', 'Expensed', 'Bill Back', 'Allocated', 'Historical', 'Reserved', 'Transferred'].map((name, i) => ({
    area: 'Billback Status tags', path: `billbackStatusTags.${name}`, label: name, required: i < 5, find: { tag: name, in: 'tagGroups.billbackStatus' },
  })),
  { area: 'Accounts and fields', path: 'unbilledAccountNumber', label: 'Unbilled receivable account number', required: true, text: true, hint: 'Bill lines on this account are billed back (13190 by default).' },
  { area: 'Accounts and fields', path: 'billingTypeField', label: 'Billing Type field on bill lines', required: true, text: true, hint: 'The custom field\'s key, e.g. custom_field_defaultbillingtype.' },
  { area: 'Accounts and fields', path: 'invoice.productId', label: 'Invoice product number', required: true, hint: 'The Reimbursable Item product (its number, not its long ID).' },
  { area: 'Time billing', path: 'time.unbilledAccountId', label: 'Unbilled receivable account ID', required: false, find: { account: 'unbilled' }, hint: 'The Campfire ID of the account above; time is debited to it.' },
  { area: 'Time billing', path: 'time.recoveryAccountId', label: 'Time recovery account ID', required: false, find: { account: 'recovery' }, hint: 'The contra account under salaries that posting time credits.' },
  { area: 'Time billing', path: 'time.categoryTagId', label: 'Professional Time tag', required: false, find: { tag: 'Professional Time', in: 'tagGroups.rechargeCategory' }, hint: 'In Recharge Category.' },
  { area: 'Time billing', path: 'time.entityId', label: 'Entity time is booked in', required: false, find: { entity: true }, hint: 'Campfire entity ID.' },
  { area: 'Time billing', path: 'time.rateField', label: 'Hourly Cost Rate field on vendors', required: false, text: true, hint: 'The vendor custom field\'s key, e.g. custom_field_hourly_cost_rate.' },
];
export const SETTINGS_KEY = 'workspace';

export const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] = o[k] && typeof o[k] === 'object' ? { ...o[k] } : {};
  o[keys.at(-1)] = value;
}

// The config the engine runs on: the starter file with the saved workspace
// settings laid over it. saved = { values: { path: value }, labels: { path: name } }.
export function applySettings(fileConfig, saved = {}) {
  const out = JSON.parse(JSON.stringify(fileConfig));
  const values = saved.values || {};
  for (const f of FIELDS) {
    const v = values[f.path];
    if (v === undefined || v === null || v === '') continue;
    setPath(out, f.path, f.text ? String(v) : Number(v));
  }
  // Saved values win over Render variables too (see time.js, invoicing.js).
  out.saved = { ...values };
  out.savedLabels = { ...(saved.labels || {}) };
  return out;
}

// The value in force for a field, and where it comes from.
export function current(config, f) {
  const v = getPath(config, f.path);
  const from = config.saved?.[f.path] !== undefined ? 'saved' : (v === undefined || v === null || v === '' ? null : 'starter');
  return { value: v ?? null, from, foundName: config.savedLabels?.[f.path] || null };
}

// What's set and what's missing, for Settings → Workspace setup.
export function setupCheck(config, { env = process.env } = {}) {
  const envFor = { 'invoice.productId': env.REKINDLE_INVOICE_PRODUCT_ID, 'time.recoveryAccountId': env.REKINDLE_TIME_RECOVERY_ACCOUNT_ID, 'time.categoryTagId': env.REKINDLE_TIME_CATEGORY_TAG_ID, 'time.unbilledAccountId': env.REKINDLE_UNBILLED_ACCOUNT_ID, 'time.entityId': env.REKINDLE_TIME_ENTITY_ID };
  return FIELDS.map((f) => {
    const c = current(config, f);
    if (c.from !== 'saved' && envFor[f.path]) { c.value = envFor[f.path]; c.from = 'Render'; }
    return { ...f, ...c, ok: c.value !== null && c.value !== '' };
  });
}

// Fill settings by name from what's in Campfire. lookups:
//   tagGroups [{ id, name }], tagsIn(groupId) → [{ id, name }],
//   accounts [{ id, number, name, label }], entities [id] (from open bills).
// Returns { values, labels, found, notFound } for the fields it could look for.
export async function findInCampfire(config, { tagGroups = [], tagsIn = async () => [], accounts = [], entities = [] }) {
  const values = {};
  const labels = {};
  const found = [];
  const notFound = [];
  const hit = (f, id, name) => { values[f.path] = id; labels[f.path] = name; found.push(f.label); };
  const byName = (list, name) => list.filter((x) => norm(x.name) === norm(name));
  // Tag groups first: the tags are looked for inside them.
  for (const f of FIELDS.filter((x) => x.find?.group)) {
    const m = byName(tagGroups, f.find.group);
    if (m.length === 1) hit(f, Number(m[0].id), m[0].name);
    else if (f.required) notFound.push(`${f.label} tag group${m.length > 1 ? ' (more than one)' : ''}`);
  }
  const groupId = (path) => values[path] ?? getPath(config, path);
  const tagCache = new Map();
  const tags = async (gid) => { if (!tagCache.has(gid)) tagCache.set(gid, await tagsIn(gid).catch(() => [])); return tagCache.get(gid); };
  for (const f of FIELDS.filter((x) => x.find?.tag)) {
    const gid = groupId(f.find.in);
    if (!gid) { if (f.required) notFound.push(`${f.label} tag`); continue; }
    const name = f.path === 'time.categoryTagId' ? (config.time?.rechargeCategoryName || f.find.tag) : f.find.tag;
    const m = byName(await tags(gid), name);
    if (m.length === 1) hit(f, Number(m[0].id), m[0].name);
    else if (f.required || f.area === 'Time billing') notFound.push(`${name} tag`);
  }
  const unbilledNumber = String(config.unbilledAccountNumber || '13190');
  const acct = (f, a) => hit(f, Number(a.id), a.label || `${a.number} ${a.name}`);
  const ub = FIELDS.find((x) => x.path === 'time.unbilledAccountId');
  const u = accounts.filter((a) => String(a.number) === unbilledNumber);
  if (u.length === 1) acct(ub, u[0]); else notFound.push(`account ${unbilledNumber}`);
  const rec = FIELDS.find((x) => x.path === 'time.recoveryAccountId');
  const r = accounts.filter((a) => /recover/i.test(a.name || ''));
  if (r.length === 1) acct(rec, r[0]); else notFound.push(r.length > 1 ? 'time recovery account (more than one account named "…Recover…"; pick it below)' : 'time recovery account (none named "…Recover…" yet)');
  const ent = FIELDS.find((x) => x.path === 'time.entityId');
  const es = [...new Set(entities.filter((e) => e != null).map(Number))];
  if (es.length === 1) hit(ent, es[0], `Entity ${es[0]}`); else if (es.length > 1) notFound.push('entity for time (open bills come from more than one; enter it below)');
  return { values, labels, found, notFound };
}

// A form post from Settings → Workspace setup: { path: value } for every field,
// blank = not set here (falls back to Render or the starter file).
export function readSettingsForm(form) {
  const values = {};
  const errors = [];
  for (const f of FIELDS) {
    if (!form.has(f.path)) continue;
    const raw = String(form.get(f.path) || '').trim();
    if (!raw) { values[f.path] = null; continue; }
    if (f.text) {
      if (f.path.endsWith('Field') && !/^custom_field_[a-z0-9_]+$/.test(raw)) { errors.push(`${f.label}: use the field's key, like custom_field_${f.path === 'time.rateField' ? 'hourly_cost_rate' : 'defaultbillingtype'}.`); continue; }
      values[f.path] = raw;
    } else if (/^\d+$/.test(raw) && Number(raw) > 0) values[f.path] = Number(raw);
    else errors.push(`${f.label}: "${raw}" isn't an ID (a whole number).`);
  }
  return { values, errors };
}
