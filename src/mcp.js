// Rekindle as an MCP server (Streamable HTTP, answered as plain JSON): lets
// Ember, Claude or any MCP client log time and ask about billback by chat.
//   POST /mcp          with Authorization: Bearer <personal API key>
//   POST /mcp/<key>    for connectors that only take a URL
// Stateless: every request carries its key; no sessions or streams.
//
// Tools never post journal entries or create invoices: time logged here is
// checked like an import and waits on the Time screen for an admin to post.
import { planTimeImport, fmtHours } from './time.js';
import { norm } from './import.js';

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'rekindle', title: 'Rekindle billback', version: '0.2.0' };
const INSTRUCTIONS = 'Rekindle bills reimbursable deal costs and staff time back to funds and portfolio companies in Campfire. Use log_time to record hours on a deal (one entry per person, day and deal; dates as YYYY-MM-DD), and set logged_by to the name and email of the person you are talking to. Use list_deals to find deal names. Logged time waits for an admin to post it; nothing here creates journal entries or invoices.';

// Who in the chat asked, as the connector says (Rekindle can't check it).
export const cleanLoggedBy = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

const usd = (cents) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const ENTRY_PROPS = {
  entry_date: { type: 'string', description: 'The day the work was done, YYYY-MM-DD.' },
  hours: { type: 'number', description: 'Hours worked, up to two decimals (e.g. 1.25).' },
  deal: { type: 'string', description: 'The deal name, as list_deals gives it.' },
  description: { type: 'string', description: 'What the work was; it appears on the invoice.' },
  employee_email: { type: 'string', description: "Whose time this is (their work email). With a personal key, leave it out to log your own. With a shared connector key it's required: ask the person whose time it is if you don't know." },
  employee_name: { type: 'string', description: "Whose time this is, by name, if you don't have their email." },
  external_id: { type: 'string', description: "Optional: the entry's ID in another system, so it's never logged twice." },
  tags: { type: 'object', additionalProperties: { type: 'string' }, description: 'Optional tags by tag group name, e.g. {"Class": "Private Equity"}.' },
};

export const TOOLS = [
  {
    name: 'log_time',
    title: 'Log time',
    description: 'Log hours worked on a deal so they can be billed back at cost. Give one entry, or several in "entries". Each is checked (the deal exists and is set up, the employee has a cost rate, the date and hours make sense) and saved for an admin to post; nothing is posted to the books here. Logging the same entry twice saves it once.',
    inputSchema: { type: 'object', properties: { ...ENTRY_PROPS, entries: { type: 'array', items: { type: 'object', properties: ENTRY_PROPS, required: ['entry_date', 'hours', 'deal'] }, description: 'Several entries at once (instead of the single-entry fields).' }, logged_by: { type: 'string', description: 'The name and email of the person you are talking to, who asked for this time to be logged (e.g. "Jane Doe <jane@firm.com>"). It is shown on each entry as who logged it. Always set it.' } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'list_time',
    title: 'List time',
    description: 'List time entries: what is waiting to be posted, in billback, or billed. A personal time key sees only its own hours; a shared connector key sees everyone\'s hours; admin keys also see costs.',
    inputSchema: { type: 'object', properties: {
      status: { type: 'string', enum: ['open', 'imported', 'posted', 'billed', 'expensed', 'all'], description: 'open (default) = waiting to post or in billback.' },
      from: { type: 'string', description: 'First work date, YYYY-MM-DD.' },
      to: { type: 'string', description: 'Last work date, YYYY-MM-DD.' },
      deal: { type: 'string' },
      employee_email: { type: 'string', description: 'One person (shared and admin keys).' },
    } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_deals',
    title: 'List deals',
    description: 'The deals time can be logged to, with how each is billed (Deal, Fund, Allocation or Expense) and to whom.',
    inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Part of a deal name.' } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'unbilled_by_deal',
    title: 'Unbilled by deal',
    description: 'Admin keys only. What is unbilled on each deal (expenses and posted time), how much is waiting for approval, and the oldest unbilled date.',
    inputSchema: { type: 'object', properties: { deal: { type: 'string', description: 'One deal (optional).' } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const ok = (text, structuredContent) => ({ content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) });
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

// deps: { config(), store, employees(config), tagGroups(config), plan() }
async function callTool(name, args, caller, deps) {
  const admin = caller.scope === 'admin';
  const a = args && typeof args === 'object' ? args : {};

  if (name === 'list_deals') {
    const config = await deps.config();
    const q = norm(a.search || '');
    const deals = (config.deals || []).filter((d) => d.billingType && (!q || norm(d.dealsTag).includes(q))).map((d) => ({
      deal: d.dealsTag, billingType: d.billingType,
      billedTo: d.billingType === 'Allocation' ? 'split across owners' : d.billingType === 'Expense' ? 'not billed back' : d.customer?.name || null,
    }));
    return ok(deals.length ? deals.map((d) => `${d.deal} (${d.billingType}${d.billedTo ? `, ${d.billedTo}` : ''})`).join('\n') : 'No deals match.', { deals });
  }

  if (name === 'log_time') {
    const list = Array.isArray(a.entries) && a.entries.length ? a.entries : [a];
    const shared = caller.scope === 'shared';
    const rows = [];
    for (const e of list) {
      const who = String(e.employee_email || '').trim().toLowerCase();
      if (caller.scope === 'time' && who && who !== caller.email.toLowerCase()) return fail(`This key logs time for ${caller.email} only. Ask an admin to log time for ${who}.`);
      // A shared key is used by many people: it never assumes whose time it is.
      if (shared && !who && !String(e.employee_name || '').trim()) return fail('Say whose time this is: give employee_email (or employee_name). This connector is shared, so it never assumes it is yours.');
      const row = { ...e, employee_email: who || (shared ? '' : caller.email.includes('@') ? caller.email : '') };
      delete row.tags;
      for (const [g, t] of Object.entries(e.tags && typeof e.tags === 'object' ? e.tags : {})) row[g] = t;
      rows.push(row);
    }
    const config = await deps.config();
    const result = planTimeImport(rows, { config, employees: await deps.employees(config), existingKeys: await deps.store.timeKeys(), source: 'mcp', tagGroups: await deps.tagGroups(config) });
    if (result.errors.length) return fail(`Nothing was saved:\n${result.errors.join('\n')}`);
    const by = cleanLoggedBy(a.logged_by);
    const actor = caller.scope === 'time' ? caller.email : `via ${caller.name}${by ? ` by ${by}` : ''}`;
    const saved = result.entries.length ? await deps.store.addTimeEntries(result.entries, actor, { via: 'mcp', key: caller.keyId, keyName: caller.name, scope: caller.scope, loggedBy: by || null, rows: result.entries.length }) : 0;
    const hours = result.entries.reduce((t, e) => t + e.hours, 0);
    const lines = result.entries.map((e) => `${e.date} · ${e.employeeName} · ${fmtHours(e.hours)} · ${e.dealsTagName}${admin ? ` · ${usd(e.costCents)} at cost` : ''}`);
    const text = [
      saved ? `Saved ${saved} time entr${saved === 1 ? 'y' : 'ies'} (${fmtHours(hours)}), waiting for an admin to post:` : 'Nothing new to save.',
      ...lines,
      result.duplicates ? `${result.duplicates} already logged, skipped.` : '',
      ...result.warnings,
    ].filter(Boolean).join('\n');
    return ok(text, { saved, skippedAlreadyLogged: result.duplicates, entries: result.entries.map((e) => ({ date: e.date, employee: e.employeeName, hours: e.hours, deal: e.dealsTagName, ...(admin ? { costCents: e.costCents } : {}) })), warnings: result.warnings });
  }

  if (name === 'list_time') {
    const status = a.status || 'open';
    const want = status === 'all' ? null : status === 'open' ? ['imported', 'posted'] : [status];
    let rows = await deps.store.listTimeEntries({ status: want, limit: 5000 });
    const me = caller.email.toLowerCase();
    const person = caller.scope === 'time' ? me : String(a.employee_email || '').toLowerCase();
    if (person) rows = rows.filter((e) => String(e.employee_email || '').toLowerCase() === person);
    if (a.from) rows = rows.filter((e) => e.entry_date >= a.from);
    if (a.to) rows = rows.filter((e) => e.entry_date <= a.to);
    if (a.deal) rows = rows.filter((e) => norm(e.deals_tag_name) === norm(a.deal));
    rows = rows.slice(0, 500);
    const label = { imported: 'waiting to post', posted: 'in billback', billed: 'billed', expensed: 'expensed' };
    const entries = rows.map((e) => ({ id: e.id, date: e.entry_date, employee: e.employee_name, hours: Number(e.hours), deal: e.deals_tag_name, description: e.description || '', status: label[e.status] || e.status, ...(admin ? { costCents: Number(e.cost_cents) } : {}) }));
    const hours = entries.reduce((t, e) => t + e.hours, 0);
    const text = entries.length
      ? [`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}, ${fmtHours(hours)}${admin ? `, ${usd(entries.reduce((t, e) => t + e.costCents, 0))} at cost` : ''}:`,
        ...entries.map((e) => `${e.date} · ${e.employee} · ${fmtHours(e.hours)} · ${e.deal} · ${e.status}${e.description ? ` · ${e.description}` : ''}`)].join('\n')
      : 'No time entries match.';
    return ok(text, { entries });
  }

  if (name === 'unbilled_by_deal') {
    if (!admin) return fail('Unbilled amounts need an admin key.');
    const { plan, groups } = await deps.plan();
    const status = new Map((groups || []).map((g) => [g.deal?.dealsTag, g.status]));
    const partly = new Set((groups || []).filter((g) => g.status !== 'approved' && [...(g.lineStatus?.values() || [])].includes('approved')).map((g) => g.deal?.dealsTag));
    const byDeal = new Map();
    for (const l of plan.lines) {
      const deal = l.dealsTag || 'No deal';
      if (a.deal && norm(deal) !== norm(a.deal)) continue;
      if (!byDeal.has(deal)) byDeal.set(deal, { deal, unbilledCents: 0, timeCents: 0, timeHours: 0, lines: 0, oldest: null, approved: status.get(deal) === 'approved', partlyApproved: partly.has(deal), exceptions: 0 });
      const d = byDeal.get(deal);
      const open = l.exception ? l.amountCents : l.billTo.filter((b) => !b.invoiced).reduce((t, b) => t + b.cents, 0) || (l.billingType === 'Expense' ? l.amountCents : 0);
      d.unbilledCents += open;
      d.lines++;
      if (l.exception) d.exceptions++;
      if (l.time) { d.timeCents += open; d.timeHours += l.time.hours; }
      if (l.billDate && (!d.oldest || l.billDate < d.oldest)) d.oldest = l.billDate;
    }
    const deals = [...byDeal.values()].sort((x, y) => y.unbilledCents - x.unbilledCents);
    const text = deals.length
      ? deals.map((d) => `${d.deal}: ${usd(d.unbilledCents)} unbilled (${d.lines} line${d.lines === 1 ? '' : 's'}${d.timeHours ? `, incl. ${fmtHours(d.timeHours)} of time = ${usd(d.timeCents)}` : ''}), oldest ${d.oldest || '—'}, ${d.approved ? 'approved' : d.partlyApproved ? 'partly approved' : 'waiting for approval'}${d.exceptions ? `, ${d.exceptions} exception${d.exceptions === 1 ? '' : 's'}` : ''}`).join('\n')
      : 'Nothing unbilled.';
    return ok(text, { deals });
  }

  return null;
}

// One JSON-RPC message → its response, or null for a notification.
export async function handleMessage(msg, caller, deps) {
  const isRequest = msg && typeof msg === 'object' && msg.jsonrpc === '2.0' && typeof msg.method === 'string';
  if (!isRequest) return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid request' } };
  const notification = msg.id === undefined || msg.id === null;
  const reply = (result) => (notification ? null : { jsonrpc: '2.0', id: msg.id, result });
  const error = (code, message) => (notification ? null : { jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return reply({ protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: caller.scope === 'admin' ? TOOLS : TOOLS.filter((t) => t.name !== 'unbilled_by_deal') });
    case 'tools/call': {
      const name = msg.params?.name;
      try {
        const result = await callTool(name, msg.params?.arguments, caller, deps);
        if (!result) return error(-32602, `Unknown tool: ${name}`);
        deps.log?.(JSON.stringify({ event: 'mcp_tool', tool: name, by: caller.email, key: caller.keyId, error: Boolean(result.isError) }));
        return reply(result);
      } catch (err) {
        deps.log?.(JSON.stringify({ event: 'mcp_tool_failed', tool: name, by: caller.email, error: err.message }));
        return reply(fail(`Rekindle couldn't do that: ${err.message}`));
      }
    }
    default:
      if (msg.method.startsWith('notifications/')) return null;
      return error(-32601, `Method not found: ${msg.method}`);
  }
}
