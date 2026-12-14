// The Deals screen's dashboard for one deal: where its money stands (waiting,
// approved, invoiced, collected, outstanding), its open lines (click one for
// the bill's documents), who pays and its splits over time, unbilled by age
// and by category, its invoices and recent activity. The setup form sits below it.
import { esc, pill, typePill, usd, cfLink, splitPeriods } from './ui.js';
import { fmtPct } from './format.js';
import { dashboardData } from './dashboard.js';
import { docsPopup, srcKey } from './review-ui.js';

const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const shortDate = (iso) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + (y !== Number(todayET().slice(0, 4)) ? `, ${y}` : '');
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const DEAL_CSS = `
.dd{display:flex;flex-direction:column;gap:16px}
.dd h2{margin:0;font-size:15px}
.dd .bar{display:flex;height:14px;border-radius:999px;overflow:hidden;background:var(--soft)}
.dd .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(136px,1fr));gap:10px}
.dd .tile{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:4px;text-decoration:none;color:var(--ink);background:var(--surface)}
a.tile:hover{border-color:var(--field-line);box-shadow:0 1px 0 var(--field-line)}
.dd .tile .lab{font-size:12px;font-weight:600;display:flex;align-items:center;gap:6px}
.dd .tile strong{font-size:20px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.dd .tile .sub2{font-size:12px;color:var(--quiet)}
.dd .dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none}
.dd .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:stretch}
.dd .pair.one{grid-template-columns:minmax(0,1fr)}
@media (max-width:900px){.dd .pair{grid-template-columns:minmax(0,1fr)}}
.dd .chip{font-size:12px;font-weight:600;padding:3px 9px;border-radius:999px;white-space:nowrap}
.dd .sbar{display:flex;height:8px;border-radius:999px;overflow:hidden;background:var(--soft)}
.dd .owner{display:flex;flex-direction:column;gap:3px}
.dd .owner .top{display:flex;justify-content:space-between;gap:8px;font-size:13px}
.dd .owner .nums{font-size:12px;color:var(--quiet);display:flex;gap:12px;flex-wrap:wrap}
.dd .period{display:flex;gap:10px}
.dd .period .body{flex:1;display:flex;flex-direction:column;gap:4px;min-width:0}
.dd .ages{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.dd .ages>div{display:flex;flex-direction:column;gap:2px;font-variant-numeric:tabular-nums}
.dd .cat{display:grid;grid-template-columns:110px minmax(0,1fr) 84px;gap:10px;align-items:center;font-size:13px}
.dd .event{display:flex;gap:10px;font-size:13px}
.dd .event .dot{margin-top:5px}
.dd .event .when{font-size:12px;color:var(--quiet)}
.dd .setup-panel>summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:14px 18px;font-weight:700}
.dd .setup-panel>summary::-webkit-details-marker{display:none}
.dd .setup-panel[open]>summary{border-bottom:1px solid var(--line)}
.dd .setup-body{padding:16px;display:flex;flex-direction:column;gap:16px}
`;

// Colors for the owners' bars: the accent, then lighter steps of it.
const OWNER_SHADES = ['var(--accent)', 'color-mix(in srgb, var(--accent) 60%, var(--surface))', 'color-mix(in srgb, var(--accent) 32%, var(--surface))', 'var(--t-deal)', 'var(--t-fund)', 'var(--quiet)'];
const SEG = {
  collected: ['var(--accent-dark)', 'Collected'],
  outstanding: ['var(--accent)', 'Invoiced, not yet paid'],
  approved: ['var(--t-deal)', 'Approved · ready to invoice'],
  waiting: ['var(--warn)', 'Waiting for approval'],
  setup: ['var(--bad)', 'Needs setup'],
  reclass: ['var(--quiet)', 'Awaiting reclass'],
};
const STAGE_CHIP = {
  'Waiting for approval': ['Waiting', 'background:var(--warn-tint);color:var(--warn)'],
  'Approved · ready to invoice': ['Approved', 'background:var(--t-deal-bg);color:var(--t-deal)'],
  'Needs setup': ['Needs setup', 'background:var(--bad-tint);color:var(--bad)'],
  'Awaiting reclass': ['Awaiting reclass', 'background:var(--hover);color:var(--nav-ink)'],
};

function whoPays(ctx, deal, owners, d) {
  const byCustomer = new Map(d.byCustomer.map((c) => [c.customer, c]));
  const nums = (name) => {
    const c = byCustomer.get(name);
    if (!c) return '<span>Nothing billed yet</span>';
    return `<span>Unbilled ${usd(c.toInvoiceCents)}</span><span>Invoiced ${usd(c.invoicedCents)}</span>${c.overdueCents ? `<span style="color:var(--bad);font-weight:600">Due ${usd(c.outstandingCents)} · ${usd(c.overdueCents)} past due</span>` : `<span>Due ${usd(c.outstandingCents)}</span>`}`;
  };
  const setupLink = (hash, text, primary = false) => `<a class="btn sm${primary ? ' primary' : ''}" href="/deals?deal=${encodeURIComponent(deal.dealsTag)}&amp;setup=1#${hash}">${text}</a>`;

  if (deal.billingType === 'Expense') {
    return `<div class="card pad" style="gap:8px"><h2>Who pays</h2><p class="sub" style="margin:0">Nobody: ${esc(deal.dealsTag)} isn't billed back. Its lines are reclassed off 13190 on the Reclass screen.</p></div>`;
  }
  if (deal.billingType !== 'Allocation') {
    const name = deal.customer?.name ?? 'Not set';
    return `<div class="card pad" style="gap:12px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2>Who pays</h2>${pill('100% to one customer', 'background:var(--accent-tint);color:var(--accent-dark)')}</div>
<div class="sbar"><div style="width:100%;background:var(--accent)"></div></div>
<div class="owner"><div class="top"><b>${esc(name)}</b><b>100%</b></div><div class="nums">${nums(name)}</div></div>
<div>${setupLink('setup', 'Change who pays')}</div></div>`;
  }

  const today = todayET();
  const periods = splitPeriods(owners);
  const current = periods.find((p) => (!p.from || p.from <= today) && (!p.to || p.to >= today)) || periods[periods.length - 1];
  const rows = current ? current.rows : [];
  const ok = current && Math.abs(current.total - 100) < 1e-6;
  const shade = new Map(rows.map((o, i) => [o.customer?.name, OWNER_SHADES[i % OWNER_SHADES.length]]));
  const bar = (list, dim = false) => `<div class="sbar"${dim ? ' style="opacity:.55"' : ''} role="img" aria-label="${esc(list.map((o) => `${o.customer?.name ?? '?'} ${fmtPct(o.percent)}%`).join(', '))}">${list.map((o, i) => `<div style="width:${Number(o.percent)}%;background:${shade.get(o.customer?.name) || OWNER_SHADES[i % OWNER_SHADES.length]}"></div>`).join('')}</div>`;
  const ownersHtml = rows.map((o) => `<div class="owner"><div class="top"><b><span class="dot" style="border-radius:2px;margin-right:6px;background:${shade.get(o.customer?.name)}"></span>${esc(o.customer?.name ?? '?')}</b><b>${esc(fmtPct(o.percent))}%</b></div><div class="nums">${nums(o.customer?.name)}</div></div>`).join('');
  const periodHtml = [...periods].reverse().map((p) => {
    const now = p === current;
    const ended = p.to && p.to < today;
    const when = `${p.from ? shortDate(p.from) : 'From the start'} ${p.to ? `– ${shortDate(p.to)}` : '→ now'}`;
    const total = Math.abs(p.total - 100) < 1e-6 ? '' : ` ${pill(`${fmtPct(p.total)}% · must be 100%`, 'background:var(--bad-tint);color:var(--bad)')}`;
    return `<div class="period"><span class="dot" style="margin-top:4px;background:${now ? 'var(--accent)' : 'var(--field-line)'}"></span><div class="body"><div style="display:flex;justify-content:space-between;gap:8px;font-size:13px${now ? '' : ';color:var(--quiet)'}"><b>${esc(when)}</b>${now ? pill('In force', 'background:var(--accent-tint);color:var(--accent-dark)') : `<span class="small">${ended ? 'Ended' : 'Starts later'}</span>`}${total}</div>${bar(p.rows, !now)}<span class="small muted">${p.rows.map((o) => `${esc(o.customer?.name ?? '?')} ${esc(fmtPct(o.percent))}`).join(' · ')}</span></div></div>`;
  }).join('');
  return `<div class="card pad" style="gap:14px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2>Who pays</h2>${deal.allocation ? pill(`Saved allocation · ${deal.allocation.name}`, 'background:var(--accent-tint);color:var(--accent-dark)') : ok ? pill('Own split · totals 100%', 'background:var(--accent-tint);color:var(--accent-dark)') : pill('Split doesn\'t total 100%', 'background:var(--bad-tint);color:var(--bad)')}</div>
${rows.length ? bar(rows) : ''}${ownersHtml || '<p class="sub" style="margin:0">No owners yet.</p>'}
${periods.length ? `<div style="border-top:1px solid var(--soft);padding-top:14px;display:flex;flex-direction:column;gap:10px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 style="margin:0;font-size:13px">Splits over time</h3><span class="small muted">Each bill uses the split on its bill date</span></div>${periodHtml}</div>` : ''}
<div style="display:flex;gap:8px;flex-wrap:wrap">${deal.allocation ? `<a class="btn sm primary" href="/allocations?a=${esc(deal.allocation.id)}">Change the split</a>` : `${ctx.admin && owners.length ? setupLink('change-split', 'Change the split', true) : ''}${setupLink('setup', 'Edit owners')}`}</div></div>`;
}

function activity(deal, d, group) {
  const events = [];
  const dec = group?.decision;
  if (dec) {
    const at = dec.created_at ? new Date(dec.created_at) : null;
    const when = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : '';
    const who = dec.actor_email || 'Someone';
    if (dec.decision === 'approved') events.push({ date: when, color: 'var(--t-deal)', title: `${who} approved ${usd(Number(dec.amount_cents) || 0)}`, sub: '' });
    else events.push({ date: when, color: 'var(--bad)', title: `${who} sent it back`, sub: dec.note ? `“${dec.note}”` : '' });
  }
  const bills = new Map();
  for (const r of d.unbilled) {
    const k = r.billNumber;
    if (!bills.has(k)) bills.set(k, { date: r.billDate, number: r.billNumber, vendor: r.vendorName, cents: 0 });
    bills.get(k).cents += r.cents;
  }
  for (const b of bills.values()) events.push({ date: b.date, color: 'var(--warn)', title: `${b.number} on the queue`, sub: `${b.vendor ? `${b.vendor} · ` : ''}${usd(b.cents)}` });
  const invs = new Map();
  for (const r of d.invoiced) {
    if (!invs.has(r.date)) invs.set(r.date, { date: r.date, numbers: [], cents: 0 });
    const e = invs.get(r.date);
    if (!e.numbers.includes(r.number)) e.numbers.push(r.number);
    e.cents += r.cents;
  }
  for (const e of invs.values()) events.push({ date: e.date, color: 'var(--accent)', title: `${plural(e.numbers.length, 'invoice')} created`, sub: `${e.numbers.slice(0, 3).join(', ')}${e.numbers.length > 3 ? '…' : ''} · ${usd(e.cents)}` });
  const list = events.filter((e) => e.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  if (!list.length) return '';
  return `<div class="card pad" style="gap:14px"><h2>Recent activity</h2><div style="display:flex;flex-direction:column;gap:14px">${list.map((e) => `<div class="event"><span class="dot" style="background:${e.color}"></span><div><b>${esc(e.title)}</b><div class="when">${e.sub ? `${esc(e.sub)} · ` : ''}${esc(shortDate(e.date))}</div></div></div>`).join('')}</div></div>`;
}

// The dashboard part of the Deals screen for one set-up deal.
export function dealDashboard(ctx, deal, owners) {
  const today = todayET();
  const d = dashboardData({ plan: ctx.plan, groups: ctx.groups || [], invoices: ctx.invoices || [], config: ctx.config, today, deal: deal.dealsTag });
  const k = d.kpis;
  const stage = (s) => d.stages.find((x) => x.stage === s) || { cents: 0, lines: 0 };
  const waiting = stage('Waiting for approval');
  const approved = stage('Approved · ready to invoice');
  const setup = stage('Needs setup');
  const reclass = stage('Awaiting reclass');
  const total = k.unbilledCents + k.invoicedCents;
  const segs = [['collected', k.collectedCents], ['outstanding', k.outstandingCents], ['approved', approved.cents], ['waiting', waiting.cents], ['setup', setup.cents], ['reclass', reclass.cents]].filter(([, c]) => c > 0);
  const pct = (c) => (total ? Math.round((c / total) * 1000) / 10 : 0);
  const group = (ctx.groups || []).find((g) => g.deal.dealsTagId === deal.dealsTagId) || null;
  const waitAges = d.unbilled.filter((r) => r.stage === 'Waiting for approval' && r.age !== null).map((r) => r.age);

  const tiles = `<div class="tiles">
<a class="tile" href="/?deal=${encodeURIComponent(deal.dealsTag)}" style="border-color:color-mix(in srgb, var(--warn) 30%, var(--line));background:var(--warn-tint)"><span class="lab" style="color:var(--warn)"><span class="dot" style="background:var(--warn)"></span>Waiting for approval</span><strong>${usd(waiting.cents)}</strong><span class="sub2">${plural(waiting.lines, 'line')}${waitAges.length ? ` · oldest ${plural(Math.max(...waitAges), 'day')}` : ''}</span></a>
<a class="tile" href="/invoices" style="border-color:color-mix(in srgb, var(--t-deal) 25%, var(--line));background:var(--t-deal-bg)"><span class="lab" style="color:var(--t-deal)"><span class="dot" style="background:var(--t-deal)"></span>Approved · ready</span><strong>${usd(approved.cents)}</strong><span class="sub2">${plural(approved.lines, 'line')}</span></a>
<div class="tile"><span class="lab" style="color:var(--quiet)">Invoiced</span><strong>${usd(k.invoicedCents)}</strong><span class="sub2">${plural(k.invoiceCount, 'invoice')}</span></div>
<div class="tile"><span class="lab" style="color:var(--accent-dark)"><span class="dot" style="background:var(--accent-dark)"></span>Collected</span><strong>${usd(k.collectedCents)}</strong><span class="sub2">${k.collectedPct === null ? 'Nothing invoiced yet' : `${Math.round(k.collectedPct * 100)}% of invoiced`}</span></div>
<div class="tile"${k.overdueCents ? ' style="border-color:color-mix(in srgb, var(--bad) 30%, var(--line));background:var(--bad-tint)"' : ''}><span class="lab" style="color:var(--accent)"><span class="dot" style="background:var(--accent)"></span>Outstanding</span><strong>${usd(k.outstandingCents)}</strong><span class="sub2"${k.overdueCents ? ' style="color:var(--bad);font-weight:600"' : ''}>${k.overdueCents ? `${usd(k.overdueCents)} past due` : 'None past due'}</span></div></div>`;
  const extra = [setup.cents ? `${usd(setup.cents)} needs setup (${plural(setup.lines, 'line')})` : '', reclass.cents ? `${usd(reclass.cents)} waiting to be reclassed (<a href="/reclass">Reclass</a>)` : ''].filter(Boolean).join(' · ');
  const standing = `<div class="card pad" style="gap:16px"><div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px"><h2>Where ${esc(deal.dealsTag)}'s ${usd(total)} stands</h2><span class="small muted">Open lines plus every invoice carrying this deal</span></div>
${total ? `<div class="bar" role="img" aria-label="${esc(segs.map(([s, c]) => `${SEG[s][1]} ${pct(c)}%`).join(', '))}">${segs.map(([s, c]) => `<div title="${esc(`${SEG[s][1]}: ${usd(c)}`)}" style="width:${(c / total) * 100}%;background:${SEG[s][0]}"></div>`).join('')}</div>` : ''}
${tiles}${extra ? `<p class="small" style="margin:0">${extra}</p>` : ''}${ctx.invoicesError ? `<p class="small" style="margin:0;color:var(--bad)">Couldn't read invoices from Campfire, so Invoiced, Collected and Outstanding show $0.</p>` : ''}</div>`;

  // Open lines: one row per line (a split line part-invoiced shows what's left).
  const planLines = new Map(ctx.plan.lines.map((l) => [String(l.lineId), l]));
  const dealLines = ctx.plan.lines.filter((l) => l.dealsTag === deal.dealsTag);
  const lineRows = d.unbilled.map((r) => {
    const l = planLines.get(String(r.lineId));
    const [label, style] = STAGE_CHIP[r.stage] || [r.stage, ''];
    const backup = !l || l.time ? '<span class="small muted">Not needed</span>' : l.attachmentCount === 0 ? '<span class="chip" style="background:var(--warn-tint);color:var(--warn)">No backup</span>' : l.attachmentCount ? `<span class="small" style="color:var(--good);font-weight:600">${plural(l.attachmentCount, 'file')}</span>` : '<span class="small muted">—</span>';
    return `<tr${l ? ` class="openable" data-src="${esc(srcKey(l))}" data-line="${esc(l.lineId)}"` : ''}><td><div style="display:flex;flex-direction:column"><b>${esc(r.billNumber)}</b><span class="small muted">${esc(r.vendorName || '')}${r.vendorName ? ' · ' : ''}${esc(shortDate(r.billDate))}</span></div></td><td class="wrap">${esc(r.description || '')}</td><td>${esc(r.category)}</td><td class="num">${r.age === null ? '' : `${r.age} d`}</td><td>${backup}</td><td><span class="chip" style="${style}">${esc(label)}</span></td><td class="num"><b>${usd(r.cents)}</b></td></tr>`;
  }).join('');
  const openLines = `<div class="card"><div class="cardhead"><h2>Open lines</h2><span class="small muted">${plural(d.unbilled.length, 'line')} · click one to see its bill's documents${d.unbilled.length ? ` · <a href="/dashboard.csv?view=unbilled&amp;deal=${encodeURIComponent(deal.dealsTag)}">Export CSV</a>` : ''}</span></div>
<div class="scroll"><table><thead><tr><th>Bill</th><th>Description</th><th>Category</th><th class="num">Age</th><th>Backup</th><th>Stage</th><th class="num">Amount</th></tr></thead>
<tbody>${lineRows || '<tr><td colspan="7" class="muted">Nothing open for this deal.</td></tr>'}</tbody>
${lineRows ? `<tfoot><tr><td colspan="6">Total open</td><td class="num">${usd(k.unbilledCents)}</td></tr></tfoot>` : ''}</table></div></div>`;

  const maxCat = Math.max(1, ...d.categories.map((c) => c.cents));
  const categories = d.categories.length ? `<div class="card pad" style="gap:12px"><h2>Unbilled by category</h2><div style="display:flex;flex-direction:column;gap:9px">${d.categories.map((c) => `<div class="cat"><span>${esc(c.category)}</span><div class="sbar"><div style="width:${(c.cents / maxCat) * 100}%;background:var(--accent)"></div></div><span class="num" style="text-align:right;font-weight:600">${usd(c.cents)}</span></div>`).join('')}</div></div>` : '';

  const invRows = d.invoiced.map((r) => {
    const status = r.dueCents <= 0 ? ['Paid', 'background:var(--good-tint);color:var(--good)'] : r.overdue ? [`Past due ${r.daysPastDue} d`, 'background:var(--bad-tint);color:var(--bad)'] : ['Open', 'background:var(--hover);color:var(--nav-ink)'];
    return `<tr><td>${cfLink('invoice', r.invoiceId, r.number, Boolean(ctx.embed))}</td><td>${esc(r.customer)}</td><td>${esc(shortDate(r.date))}</td><td><span class="chip" style="${status[1]}">${esc(status[0])}</span></td><td class="num">${usd(r.cents)}</td><td class="num"${r.overdue ? ' style="color:var(--bad);font-weight:600"' : ''}>${r.dueCents > 0 ? usd(r.dueCents) : '—'}</td></tr>`;
  }).join('');
  const invoices = `<div class="card"><div class="cardhead"><h2>Invoices</h2><span class="small muted">Billed ${usd(k.invoicedCents)} · collected ${usd(k.collectedCents)}${d.invoiced.length ? ` · <a href="/dashboard.csv?view=invoices&amp;deal=${encodeURIComponent(deal.dealsTag)}">Export CSV</a>` : ''}</span></div>
<div class="scroll"><table><thead><tr><th>Invoice</th><th>Billed to</th><th>Date</th><th>Status</th><th class="num">Amount</th><th class="num">Due</th></tr></thead>
<tbody>${invRows || '<tr><td colspan="6" class="muted">No invoices carry this deal yet.</td></tr>'}</tbody>
${invRows ? `<tfoot><tr><td colspan="4">${plural(d.invoiced.length, 'invoice line')}</td><td class="num">${usd(k.invoicedCents)}</td><td class="num">${usd(k.outstandingCents)}</td></tr></tfoot>` : ''}</table></div></div>`;

  // Unbilled by age (days since the bill date): green to red, older is worse.
  const AGE_COLOR = { a30: 'var(--good)', a60: 'var(--warn)', a90: 'var(--accent)', a90p: 'var(--bad)' };
  const agedTotal = d.aging.reduce((t, b) => t + b.cents, 0);
  const aging = agedTotal ? `<div class="card pad" style="gap:12px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><h2>Unbilled by age</h2><span class="small muted">Days since the bill date</span></div>
<div class="bar" role="img" aria-label="${esc(d.aging.filter((b) => b.cents).map((b) => `${b.label} ${usd(b.cents)}`).join(', '))}">${d.aging.filter((b) => b.cents).map((b) => `<div title="${esc(`${b.label}: ${usd(b.cents)}`)}" style="width:${(b.cents / agedTotal) * 100}%;background:${AGE_COLOR[b.key]}"></div>`).join('')}</div>
<div class="ages">${d.aging.map((b) => `<div><span class="small muted" style="display:flex;align-items:center;gap:6px"><span class="dot" style="background:${AGE_COLOR[b.key]}"></span>${esc(b.key === 'a90p' ? '90+ days' : b.label)}</span><b${b.key === 'a90p' && b.cents ? ' style="color:var(--bad)"' : ''}>${b.cents ? usd(b.cents) : '—'}</b></div>`).join('')}</div></div>` : '';
  // Unbilled by age and by category share a row; Who pays and Recent
  // activity each take the full width.
  const pair = [aging, categories].filter(Boolean);
  return `${standing}
${openLines}
${pair.length ? `<div class="pair${pair.length === 1 ? ' one' : ''}">${pair.join('')}</div>` : ''}
${whoPays(ctx, deal, owners, d)}
${invoices}
${activity(deal, d, group)}
${docsPopup(ctx, dealLines)}`;
}
