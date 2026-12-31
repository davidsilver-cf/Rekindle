// Server-rendered screens for the Rekindle prototype. No framework, no build step.
// Every value from Campfire or config is escaped before it reaches the page.
import { fmtPct, fmtAmount } from './format.js';
import { fromCents, customersFor } from './engine.js';
import { groupsInDates, inBillDates, wholeDeal, undecidedLines } from './approvals.js';
import { docsPopup, srcKey } from './review-ui.js';
import { dealDashboard, DEAL_CSS } from './deal-ui.js';

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const usd = (cents) => fromCents(cents).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pct = (n) => `${(Math.round(n * 100) / 100).toFixed(2)}%`;

const TYPE_STYLE = {
  Deal: 'background:var(--t-deal-bg);color:var(--t-deal)',
  Fund: 'background:var(--t-fund-bg);color:var(--t-fund)',
  Allocation: 'background:var(--accent-tint);color:var(--accent-dark)',
  Expense: 'background:var(--hover);color:var(--nav-ink)',
};
export const pill = (text, style) => `<span class="pill" style="${style}">${esc(text)}</span>`;
export const typePill = (t) => (t ? pill(t, TYPE_STYLE[t] || TYPE_STYLE.Expense) : '');

// Colors (same three choices as Forge): Light and Dark use Rekindle's own
// (orange) on its own site and Campfire's (green) inside Campfire. Auto,
// the default, uses Campfire's colors everywhere (class "cf") and is
// light or dark as Campfire says when it says (?theme=), else as the device is.
const PALETTES = {
  light: '--ink:#1C1B19;--quiet:#5F5B55;--line:#E6E2DC;--soft:#EFECE7;--bg:#F7F5F2;--surface:#fff;--nav-ink:#3F3B36;--hover:#F1EEE9;--field-line:#D6D1C9;--accent:#C2410C;--accent-dark:#9A3412;--accent-tint:#FDECE3;--on-accent:#fff;--good:#166534;--good-tint:#E7F4EC;--warn:#854D0E;--warn-tint:#FEF6E0;--bad:#991B1B;--bad-tint:#FDECEC;--t-deal-bg:#E8EEF8;--t-deal:#1E3A8A;--t-fund-bg:#EEE8F6;--t-fund:#5B21B6;color-scheme:light',
  dark: '--ink:#EDEAE6;--quiet:#A8A29B;--line:#3A3632;--soft:#2C2A27;--bg:#1A1917;--surface:#23211F;--nav-ink:#D6D1CA;--hover:#2E2B28;--field-line:#4A4540;--accent:#E0662A;--accent-dark:#FDBA8C;--accent-tint:#3B2418;--on-accent:#fff;--good:#7AD39F;--good-tint:#17301F;--warn:#F3C969;--warn-tint:#3A2F12;--bad:#F49A9A;--bad-tint:#3A1C1C;--t-deal-bg:#1C2A45;--t-deal:#A9C1F5;--t-fund-bg:#2A2141;--t-fund:#C9B3F5;color-scheme:dark',
  campfireLight: '--bg:#F6F7F5;--surface:#fff;--line:#E1E5E1;--soft:#ECEFEB;--hover:#EEF1EC;--accent:#4D6B1F;--accent-dark:#3B5317;--accent-tint:#ECF2E1;--on-accent:#fff',
  campfireDark: '--ink:#E9EEEA;--quiet:#9FAEA5;--line:#33433A;--soft:#26322C;--bg:#17201B;--surface:#1E2924;--nav-ink:#CFD8D2;--hover:#26332D;--field-line:#3D4E45;--accent:#8DB33A;--accent-dark:#B5D46A;--accent-tint:#2B3A1C;--on-accent:#10170F',
};
const THEMES = `:root{${PALETTES.light}}html:is(.embedded,.cf){${PALETTES.campfireLight}}
html[data-theme=dark]{${PALETTES.dark}}html:is(.embedded,.cf)[data-theme=dark]{${PALETTES.campfireDark}}
@media (prefers-color-scheme:dark){html:not([data-theme=light]){${PALETTES.dark}}html:is(.embedded,.cf):not([data-theme=light]){${PALETTES.campfireDark}}}`;

const CSS = `
${THEMES}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;font-family:Inter,system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--accent)}a:hover{color:var(--accent-dark)}
.shell{display:flex;flex-wrap:wrap;min-height:100vh}
nav{flex:1 1 220px;max-width:260px;padding:24px 16px;background:var(--surface);border-right:1px solid var(--line);display:flex;flex-direction:column;gap:4px}
nav .brand{display:flex;align-items:center;gap:10px;padding:4px 12px 20px}
nav .brand b{font-size:17px}nav .brand small{display:block;font-size:12px;color:var(--quiet)}
nav a.item{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-radius:8px;color:var(--nav-ink);text-decoration:none;font-size:14px;min-height:44px}
nav a.item:hover{background:var(--hover);color:var(--ink)}
nav a.on{background:var(--accent-tint);color:var(--accent-dark);font-weight:600}
nav .foot{margin-top:auto;padding:12px;font-size:12px;color:var(--quiet);display:flex;flex-direction:column;gap:4px}
main{flex:999 1 560px;min-width:0;padding:32px 40px;display:flex;flex-direction:column;gap:24px}
@media (max-width:720px){nav{max-width:none;flex-basis:100%}main{padding:20px 16px}}
h1{margin:0;font-size:26px}h2{margin:0;font-size:16px}
.sub{margin:6px 0 0;color:var(--quiet);font-size:14px}
.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px}
.seg{display:inline-flex;border:1px solid var(--field-line);border-radius:10px;overflow:hidden;background:var(--surface)}.seg a{display:inline-flex;align-items:center;min-height:40px;padding:0 14px;color:var(--ink);text-decoration:none;font-weight:600;font-size:13px;border-left:1px solid var(--field-line)}.seg a:first-child{border-left:0}.seg a.on{background:var(--accent);color:var(--on-accent)}
.grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px}
table.owners{table-layout:fixed;width:100%}table.owners th,table.owners td{padding-left:4px;padding-right:4px}
table.owners select,table.owners input{width:100%;min-width:0;box-sizing:border-box}
table.owners col.c-cust{width:28%}table.owners col.c-amt{width:17%}table.owners col.c-pct{width:12%}table.owners col.c-date{width:18%}table.owners col.c-x{width:7%}
input[readonly]{background:var(--soft)!important;color:var(--quiet)!important}
@media (max-width:700px){table.owners{table-layout:auto;min-width:720px}}
.embedded h1.title{display:none}.embedded h1.title+.sub{margin-top:0;font-size:20px;font-weight:600;color:var(--ink);line-height:1.3}
.embedded .shell{display:block;min-height:0}.embedded main{padding:16px 20px;gap:16px}
.tabs{display:flex;flex-wrap:wrap;gap:4px;padding:8px 16px;background:var(--surface);border-bottom:1px solid var(--line);align-items:center}
.tabs a{padding:6px 12px;border-radius:8px;color:var(--nav-ink);text-decoration:none;font-size:13px;min-height:32px;display:inline-flex;align-items:center;gap:6px}
.tabs .theme-switch{margin-right:12px}
.theme-switch a,.tabs .theme-switch a{color:var(--quiet);text-decoration:none;padding:0;min-height:0;display:inline}.theme-switch a:hover{color:var(--ink)}
.tabs a.on{background:var(--accent-tint);color:var(--accent-dark);font-weight:600}.tabs .spacer{flex:1}.tabs .who{font-size:12px;color:var(--quiet)}
.panel{padding:12px;display:flex;flex-direction:column;gap:12px;font-size:13px}.panel h2{font-size:14px;margin:0}
.panel table{font-size:12px}.panel .btn{min-height:32px;padding:0 12px;font-size:13px}
.kpi{padding:18px;display:flex;flex-direction:column;gap:6px}
.kpi span{font-size:13px;color:var(--quiet)}.kpi strong{font-size:26px}
.cardhead{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--line)}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-weight:600;color:var(--quiet);font-size:12px;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:12px;border-bottom:1px solid var(--soft);white-space:nowrap;vertical-align:top}
tfoot td{font-weight:700;border-bottom:none}
.num{text-align:right;font-variant-numeric:tabular-nums}
.wrap{white-space:normal;min-width:160px}
.muted{color:var(--quiet)}.small{font-size:12px}
.pill{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:500}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border-radius:8px;font-weight:600;font-size:14px;font-family:inherit;cursor:pointer;text-decoration:none;border:1px solid var(--field-line);background:var(--surface);color:var(--ink)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.btn[disabled]{opacity:.55;cursor:not-allowed}
.banner{padding:12px 16px;border-radius:10px;font-size:13px}
.banner.demo{background:var(--warn-tint);color:var(--warn)}
.banner.good{background:var(--good-tint);color:var(--good)}
.banner.bad{background:var(--bad-tint);color:var(--bad)}
.bar{height:8px;border-radius:4px;background:var(--accent)}
.split{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}
.split>.wide{flex:999 1 480px;min-width:0}.split>.side{flex:1 1 280px;max-width:380px}
.pad{padding:16px 20px;display:flex;flex-direction:column;gap:10px;font-size:13px}
.ok{color:var(--good)}.no{color:var(--bad)}
.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;padding:14px 16px;border-bottom:1px solid var(--line)}
.filter{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--quiet);min-width:140px}
.filter.grow{flex:1 1 220px}
.filter input,.filter select{min-height:40px;padding:0 10px;border:1px solid var(--field-line);border-radius:8px;font-size:14px;font-family:inherit;color:var(--ink);background:var(--surface)}
.filter-actions{display:flex;gap:8px}
.selbar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:10px 16px;font-size:13px;color:var(--quiet);border-bottom:1px solid var(--line)}
h2.tiles{font-size:13px;font-weight:600;color:var(--quiet);margin:0 0 -12px}
h2.tiles.filtered{color:var(--accent-dark)}
.grid4.filtered .kpi{background:var(--accent-tint);border-color:var(--accent)}
.grid4.filtered .kpi>span{color:var(--ink)}
#sel-count{color:var(--accent-dark);font-weight:600}
td.check,th.check{width:36px;padding-right:0}
td.check input,th.check input{width:18px;height:18px;accent-color:var(--accent);cursor:pointer}
td.check input:disabled{cursor:not-allowed;opacity:.35}
a.kpi.link{text-decoration:none;color:inherit}a.kpi.link:hover{border-color:var(--field-line);box-shadow:0 1px 0 var(--field-line)}
.dealrow{display:block;padding:12px 14px;border-bottom:1px solid var(--soft);text-decoration:none;color:var(--ink)}
.dealrow.on{background:var(--accent-tint)}
.inline{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.inline input,.inline textarea{min-height:40px;padding:8px 10px;border:1px solid var(--field-line);border-radius:8px;font-size:14px;font-family:inherit;color:var(--ink);background:var(--surface)}
.inline textarea{min-height:40px;resize:vertical;width:100%}
.decide{display:flex;flex-direction:column;gap:8px;min-width:240px}
.decide .row{display:flex;gap:8px;flex-wrap:wrap}
tr[id^="deal-"]>td{border-bottom:none}.lines-row>td{padding-top:0;border-bottom:1px solid var(--line)}
.deal-lines summary{cursor:pointer;color:var(--accent-dark);font-weight:600;padding:4px 0;width:fit-content}
.deal-lines .scroll{border:1px solid var(--line);border-radius:8px;margin-top:8px}
.who{display:flex;flex-direction:column;gap:2px}
.btn.sm{min-height:36px;padding:0 12px;font-size:13px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
table.owners td{padding:6px 8px}
table.owners select,table.owners input{min-height:36px;padding:0 6px;border:1px solid var(--field-line);border-radius:8px;font-size:13px;font-family:inherit;background:var(--surface);color:var(--ink)}
.dealrow b{display:block;font-size:14px}.dealrow span{font-size:12px;color:var(--quiet)}
`;

const FLAME = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" style="stroke:var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c1 3 4 4.5 4 8.5a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-7.5z"></path><path d="M6 21h12"></path></svg>`;

// Links to Campfire transactions. Inside Campfire they replace the Campfire
// page (target _top); on Rekindle's own site they open a new tab.
const CAMPFIRE_APP = () => (process.env.CAMPFIRE_APP_URL || 'https://app.meetcampfire.com').replace(/\/$/, '');
const CF_PATHS = { invoice: '/v2/accounting/invoices/', je: '/v2/accounting/journal-entry/', bill: '/v2/accounting/bills/' };
// The source of an unbilled line: its bill, or for time its journal entry.
export function sourceLink(l, embedded = false) {
  if (l.time) return `${l.time.jeId ? cfLink('je', l.time.jeId, l.billNumber, embedded) : esc(l.billNumber)}`;
  if (l.journal) return `${cfLink('je', l.journal.jeId, l.billNumber, embedded)}${l.journal.card ? ' <span class="small muted">Card</span>' : ''}`;
  return l.billId ? cfLink('bill', l.billId, l.billNumber, embedded) : esc(l.billNumber);
}
export function cfLink(kind, id, text, embedded = false) {
  if (!id) return esc(text);
  return `<a href="${esc(CAMPFIRE_APP() + CF_PATHS[kind] + encodeURIComponent(id))}" target="${embedded ? '_top' : '_blank'}" rel="noopener" title="Open in Campfire">${esc(text)}</a>`;
}

// For someone signed in from Campfire who isn't linked to an email yet.
export function linkBanner(ctx) {
  if (!ctx.linkUrl || ctx.admin) return '';
  return `<div class="banner demo" style="display:flex;flex-direction:column;gap:10px"><div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between"><span>Link your Campfire account to Rekindle to stamp, approve and invoice. You'll sign in once in a new tab.</span><a class="btn sm primary" href="${esc(ctx.linkUrl)}" target="_blank" rel="noopener">Link my account</a></div>
<details><summary class="small">New tab shows a security error?</summary><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px"><span class="small">Copy this link into a new browser tab instead (it works for 10 minutes). If you can't sign in there, send it to a Rekindle admin to link you:</span><input id="link-url" readonly value="${esc(ctx.linkUrl)}" style="flex:1 1 260px;min-height:32px;padding:0 8px;border:1px solid var(--field-line);border-radius:6px;font:inherit;font-size:12px;background:var(--surface);color:var(--ink)"><button type="button" class="btn sm" data-copy-link="link-url">Copy link</button></div></details></div><script src="/static/link.js" defer></script>`;
}

// Light / Dark / Auto (the same three as Forge); back = the page you're on.
export const THEME_LABELS = { light: 'Light', dark: 'Dark', campfire: 'Auto' };
const themeHref = (v, back) => `/theme?set=${v}&amp;back=${encodeURIComponent(back)}`;
export function themeSwitch(current, back = '/') {
  const cur = THEME_LABELS[current] ? current : 'campfire';
  const opt = (v) => `<a href="${themeHref(v, back)}"${cur === v ? ' aria-current="true" style="font-weight:700;color:var(--ink)"' : ''}>${THEME_LABELS[v]}</a>`;
  return `<span class="theme-switch small muted" aria-label="Appearance">${opt('light')} · ${opt('dark')} · ${opt('campfire')}</span>`;
}
// The segmented switch at the top of the Dashboard (as in Forge).
export function themeSegmented(current, back = '/') {
  const cur = THEME_LABELS[current] ? current : 'campfire';
  return `<div class="seg" role="group" aria-label="Appearance">${Object.keys(THEME_LABELS).map((v) => `<a href="${themeHref(v, back)}"${cur === v ? ' class="on" aria-current="true"' : ''}>${THEME_LABELS[v]}</a>`).join('')}</div>`;
}

export function layout({ active, title, body, ctx, scripts = [] }) {
  const needSetup = (ctx.config?.deals || []).filter((d) => !d.billingType).length;
  // [href, key, label, count, alert, title]; an alert count is red so it gets noticed.
  const items = [
    ['/dashboard', 'dashboard', 'Dashboard', null, false, ''],
    ['/', 'queue', 'Billback Queue', ctx.plan.lines.length, false, 'Pending lines'],
    ['/deals', 'deals', 'Deals', needSetup || null, true, `${needSetup} deal${needSetup === 1 ? '' : 's'} need${needSetup === 1 ? 's' : ''} setup`],
    ['/allocations', 'allocations', 'Allocations', null, false, ''],
    ...(ctx.admin ? [['/time', 'time', 'Time', ctx.timeReady || null, false, 'Time entries ready to post']] : []),
    ['/reclass', 'reclass', 'Reclass', ctx.reclass?.waiting?.length || null, false, 'Expense lines waiting to be reclassed'],
    ['/approvals', 'approvals', 'Approvals', ctx.groups ? ctx.groups.filter((g) => g.status !== 'approved').length || null : null, false, 'Deals waiting for approval'],
    ['/invoices', 'invoices', 'Invoices', ctx.plan.customers.length || null, false, 'Invoices in this run'],
    ['/settings', 'settings', 'Settings', null, false, ''],
  ];
  const nav = items
    .map(([href, key, label, count, alert, title]) => {
      const badge = count == null ? ''
        : `<span class="pill" title="${esc(title)}" style="${alert ? 'background:var(--bad);color:var(--on-accent)' : 'background:var(--surface);color:var(--nav-ink)'}">${count}<span class="sr-only"> ${esc(title)}</span></span>`;
      return `<a class="item${active === key ? ' on' : ''}" href="${href}"${active === key ? ' aria-current="page"' : ''}><span>${label}</span>${badge}</a>`;
    })
    .join('');
  // Signed in from Campfire but not linked to a Rekindle email: say why buttons are missing.
  const unlinked = linkBanner(ctx);
  const source = unlinked + (ctx.demo
    ? `<div class="banner demo"><b>Demo data.</b> Showing test bill ABC_261106 from the repo. <a href="/settings">Connect Campfire</a> to read live bills.</div>`
    : '');
  if (ctx.embed) {
    // Inside Campfire: Campfire has the main menu, so a slim tab bar instead of the sidebar.
    const tabs = items.map(([href, key, label, count, alert, title]) => `<a href="${href}"${active === key ? ' class="on" aria-current="page"' : ''}>${label}${count == null ? '' : `<span class="pill" title="${esc(title)}" style="${alert ? 'background:var(--bad);color:var(--on-accent)' : 'background:var(--hover);color:var(--nav-ink)'}">${count}</span>`}</a>`).join('');
    return `<!doctype html><html lang="en" class="embedded"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg">
<title>Rekindle · ${esc(title)}</title><style>${CSS}</style></head><body><div class="shell"><div class="tabs" role="navigation" aria-label="Rekindle">${tabs}<span class="spacer"></span>${themeSwitch(ctx.theme, ctx.path)}<span class="who">${ctx.demo ? 'Demo data · ' : ''}${ctx.write ? '' : 'Writing off · '}${esc(ctx.user?.email || '')}</span></div>
<main>${source}${body}</main></div>${scripts.map((src) => `<script src="${src}" defer></script>`).join('')}</body></html>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg">
<title>Rekindle · ${esc(title)}</title><style>${CSS}</style></head><body><div class="shell">
<nav aria-label="Rekindle"><div class="brand">${FLAME}<div><b>Rekindle</b><small>Billback for Campfire</small></div></div>${nav}
<div class="foot">${ctx.user ? `<span class="who"><b style="color:var(--ink)">${esc(ctx.user.name || ctx.user.email)}</b><span>${esc(ctx.user.email)}${ctx.admin ? ' · admin' : ''}</span></span><form method="post" action="/logout"><button class="btn sm" type="submit">Sign out</button></form>` : ''}<span>${ctx.demo ? 'Demo mode' : `Live from Campfire${ctx.via ? ` · ${esc(ctx.via)}` : ''}`}</span><span>Approvals saved: ${ctx.storeKind === 'postgres' ? 'database' : 'not saved (no database)'}</span><span>Writing to Campfire: ${ctx.write ? 'on' : 'off'}</span><span>Loaded ${esc(ctx.loadedAt)}</span>${themeSwitch(ctx.theme, ctx.path)}</div></nav>
<main>${source}${body}</main></div>${scripts.map((src) => `<script src="${src}" defer></script>`).join('')}</body></html>`;
}

export function customerCell(l) {
  if (l.exception) {
    const fix = /needs setup|Tag Setup row/.test(l.exception) && l.dealsTag ? ` <a href="/deals?deal=${encodeURIComponent(l.dealsTag)}">Set up</a>` : '';
    return `<span class="no">${esc(l.exception)}</span>${fix}`;
  }
  if (l.billingType === 'Expense') return `<span class="muted">Not billed back · <a href="/reclass">${l.status === 'To be expensed' ? 'to be expensed' : 'reclass'}</a></span>`;
  const exp = (l.billTo || []).filter((b) => b.expensed);
  const expNote = exp.length && !l.wholeExpense ? `<div class="small muted">${exp.map((b) => `${esc(b.customer.name)} ${esc(fmtPct(b.percent))}%`).join(' · ')} expensed · <a href="/reclass">reclass</a></div>` : '';
  if (l.wholeExpense) return `${esc(l.billTo.map((b) => b.customer.name).join(', '))}<div class="small muted">Expensed customer · <a href="/reclass">reclass</a></div>`;
  if (l.billingType === 'Allocation') {
    return `<a href="/deals?deal=${encodeURIComponent(l.dealsTag)}">Split ${l.billTo.map((b) => fmtPct(b.percent)).join(' / ')}</a>${expNote}`;
  }
  return esc(l.billTo[0]?.customer.name);
}

// Where a line stands, for filters and the status column.
export function lineState(l) {
  if (l.exception) return 'exception';
  if (l.stamps.length) return 'to_stamp';
  if (l.billingType === 'Allocation') return 'split';
  if (l.billingType === 'Expense') return 'expense';
  return 'stamped';
}
export const STATES = { to_stamp: 'To stamp', stamped: 'Stamped', split: 'Split at invoicing', expense: 'Expense', exception: 'Exception' };
export const STATE_STYLE = {
  to_stamp: 'background:var(--warn-tint);color:var(--warn)',
  stamped: 'background:var(--good-tint);color:var(--good)',
  split: 'background:var(--accent-tint);color:var(--accent-dark)',
  expense: 'background:var(--hover);color:var(--nav-ink)',
  exception: 'background:var(--bad-tint);color:var(--bad)',
};

// Filters come from the query string: q, bill, deal, type, state, bill dates.
export function readFilters(params) {
  const get = (k) => (params.get(k) || '').trim().slice(0, 200);
  const day = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(get(k)) ? get(k) : '');
  return { q: get('q'), bill: get('bill'), deal: get('deal'), type: get('type'), state: get('state'), review: get('review'), from: day('from'), to: day('to') };
}

export function filterLines(lines, f) {
  const q = f.q.toLowerCase();
  return lines.filter((l) =>
    (!f.bill || l.billNumber === f.bill) &&
    (!f.deal || l.dealsTag === f.deal) &&
    (!f.type || l.billingType === f.type) &&
    (!f.state || lineState(l) === f.state) &&
    inBillDates(l, f) &&
    (!q || [l.billNumber, l.description, l.dealsTag, l.lineId, l.rechargeCategory].some((v) => String(v ?? '').toLowerCase().includes(q))));
}

const select = (name, label, current, options) =>
  `<label class="filter"><span>${label}</span><select name="${name}"><option value="">All</option>${options
    .map(([v, t]) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(t)}</option>`)
    .join('')}</select></label>`;

const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();

function reviewBanner(ctx, g, f) {
  const held = ctx.plan.lines.filter((l) => l.dealsTag === g.deal.dealsTag && inBillDates(l, f) && (l.exception || l.billingType === 'Expense')).length;
  return `<div class="card pad review" style="gap:12px;border-color:var(--accent)">
<div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:flex-start">
<div><span class="small muted">Reviewing for approval</span><h2 style="font-size:18px;margin-top:4px">${esc(g.deal.dealsTag)} · ${usd(g.cents)}</h2>
<p class="sub" style="margin:4px 0 0">${g.lines.length} line${g.lines.length === 1 ? '' : 's'} in this approval${datesText(f) ? ` · ${esc(datesText(f))}` : ''}${held ? ` · ${held} held back (exception or expense) and not included` : ''} · Approver: ${esc(g.approver || 'an admin')}</p></div>
<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${dealPill(g)}<a class="btn sm" href="/approvals${datesQuery(f, '?')}#deal-${esc(g.deal.dealsTagId)}">Back to approvals</a></div></div>
${g.status === 'approved' ? '' : decisionCell(ctx, g, f)}</div>`;
}

export function queuePage(ctx, flash, requested = readFilters(new URLSearchParams())) {
  const { plan } = ctx;
  // Drill-through from Approvals: show exactly the lines in that deal's approval.
  const review = requested.review ? groupsInDates(ctx.groups || [], requested).find((g) => String(g.deal.dealsTagId) === requested.review) : null;
  const filters = review ? { ...requested, deal: review.deal.dealsTag, review: '' } : { ...requested, review: '' };
  const toStamp = plan.lines.filter((l) => lineState(l) === 'to_stamp');
  const shown = filterLines(plan.lines, filters);
  const shownCents = shown.reduce((s, l) => s + l.amountCents, 0);
  const canStamp = ctx.write && !ctx.demo;
  const active = Object.values(filters).some(Boolean);

  // A line can be ticked to approve it (you're its deal's approver and it isn't
  // approved yet), to stamp it, or both. Its value carries what was seen, so a
  // line that changes meanwhile isn't approved.
  const groupOf = new Map((ctx.groups || []).flatMap((g) => g.lines.map((l) => [l.lineId, g])));
  const approvable = (l) => { const g = groupOf.get(l.lineId); return Boolean(g?.canDecide && g.lineStatus.get(l.lineId) !== 'approved'); };
  const stampable = (l) => canStamp && lineState(l) === 'to_stamp';
  const whyNot = (l) => {
    const g = groupOf.get(l.lineId);
    if (!g) return l.exception ? 'Exception: fix it before approving' : 'Not billed back, so nothing to approve';
    if (g.lineStatus.get(l.lineId) === 'approved') return 'Already approved';
    return `Waiting on ${g.approver || 'an admin'} to approve`;
  };
  const canApprove = shown.some(approvable);
  const canPick = canApprove || shown.some(stampable);

  const rows = shown
    .map((l) => {
      const st = lineState(l);
      const g = groupOf.get(l.lineId);
      const appr = g?.lineStatus.get(l.lineId);
      const name = `${esc(l.billNumber)}, ${esc(l.description)}, ${usd(l.amountCents)}`;
      const box = approvable(l) || stampable(l)
        ? `<input type="checkbox" name="line" value="${esc(l.lineId)}${g ? `:${esc(g.linePrints[l.lineId])}` : ''}" form="stamp-form" class="pick"${approvable(l) ? ` data-approve="${esc(l.amountCents)}"` : ''}${stampable(l) ? ' data-stamp' : ''} aria-label="Select ${name}">`
        : `<input type="checkbox" disabled title="${esc(whyNot(l))}" aria-label="${name}: ${esc(whyNot(l))}">`;
      const docs = !l.time && l.billId ? ` <a class="small docs-link" data-src="${esc(srcKey(l))}" data-line="${esc(l.lineId)}" href="/review?src=${esc(srcKey(l))}" title="See the bill's documents beside its lines">${l.attachmentCount === 0 ? 'No backup' : 'Docs'}</a>` : '';
      return `<tr class="openable" data-src="${esc(srcKey(l))}" data-line="${esc(l.lineId)}"><td class="check">${box}</td><td>${sourceLink(l, Boolean(ctx.embed))}${docs}</td><td class="wrap">${esc(l.description)}</td><td class="wrap">${esc(l.dealsTag ?? '—')}</td>
<td>${typePill(l.billingType)}</td><td>${customerCell(l)}</td><td>${pill(STATES[st], STATE_STYLE[st])}${appr && appr !== 'waiting' ? ` ${pill(...APPROVAL[appr])}${sentBackNote(g, l)}` : ''}</td><td class="num">${usd(l.amountCents)}</td></tr>`;
    })
    .join('');

  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}">${esc(flash.text)}</div>` : '';
  const why = ctx.demo ? 'demo' : 'writing off';
  const backFields = new URLSearchParams(Object.entries(requested).filter(([, v]) => v)).toString();
  const approveButton = canApprove ? '<button class="btn" type="submit" formaction="/approvals/approve-lines" id="approve-selected">Approve selected</button>' : '';
  const stampButtons = canStamp
    ? `<form id="stamp-form" method="post" action="/run-now" style="display:flex;gap:8px;flex-wrap:wrap"><input type="hidden" name="back" value="${esc(backFields)}">${approveButton}
<button class="btn" type="submit" name="scope" value="selected" id="stamp-selected">Stamp selected</button>
<button class="btn" type="submit" name="scope" value="all"${toStamp.length ? '' : ' disabled'}>Stamp all ${toStamp.length}</button></form>`
    : `${approveButton ? `<form id="stamp-form" method="post" action="/approvals/approve-lines"><input type="hidden" name="back" value="${esc(backFields)}">${approveButton}</form>` : ''}<button class="btn" type="button" disabled title="${ctx.demo ? 'Demo mode' : 'Turn on REKINDLE_WRITE to stamp'}">Stamp (${why})</button>`;

  // The four tiles, for every line or (with filters on) only the lines shown.
  // Each tile's link keeps the filters it was counted with.
  const shownIds = new Set(shown.map((l) => l.lineId));
  const tiles = (lines, customers, query = '') => {
    const count = (state) => lines.filter((l) => lineState(l) === state).length;
    const sum = (ls) => usd(ls.reduce((t, l) => t + l.amountCents, 0));
    const link = (state) => { const p = new URLSearchParams(query); if (state) p.set('state', state); return esc(p.size ? `/?${p}` : '/'); };
    const ex = lines.filter((l) => l.exception);
    const cust = `<span>Billback customers</span><strong>${customers}</strong><span>after splits</span>`;
    return `<div class="grid4${query ? ' filtered' : ''}">
<a class="card kpi link" href="${link()}"><span>Pending lines</span><strong>${sum(lines)}</strong><span>${lines.length} line${lines.length === 1 ? '' : 's'}</span></a>
<a class="card kpi link" href="${link('to_stamp')}"><span>To stamp</span><strong>${count('to_stamp')}</strong><span>of ${lines.length} line${lines.length === 1 ? '' : 's'} · ${count('split')} split at invoicing</span></a>
${query ? `<div class="card kpi">${cust}</div>` : `<a class="card kpi link" href="/approvals">${cust}</a>`}
<a class="card kpi link" href="${link('exception')}"><span>Exceptions</span><strong style="color:${ex.length ? 'var(--bad)' : 'var(--good)'}">${ex.length}</strong><span>${sum(ex)}</span></a>
</div>`;
  };

  const filterBar = `<form class="filters" method="get" action="/" role="search">
<label class="filter grow"><span>Search</span><input type="search" name="q" value="${esc(filters.q)}" placeholder="Bill, description, deal"></label>
${select('state', 'Status', filters.state, Object.entries(STATES))}
${select('type', 'Billing type', filters.type, uniq(plan.lines.map((l) => l.billingType)).map((t) => [t, t]))}
${select('deal', 'Deal', filters.deal, uniq(plan.lines.map((l) => l.dealsTag)).map((t) => [t, t]))}
${select('bill', 'Bill', filters.bill, uniq(plan.lines.map((l) => l.billNumber)).map((t) => [t, t]))}
<label class="filter" style="min-width:150px"><span>Bill date from</span><input type="date" name="from" value="${esc(filters.from || '')}"></label>
<label class="filter" style="min-width:150px"><span>Bill date to</span><input type="date" name="to" value="${esc(filters.to || '')}"></label>
<div class="filter-actions"><button class="btn" type="submit">Apply</button>${active ? '<a class="btn" href="/">Clear</a>' : ''}</div></form>`;

  return layout({
    active: 'queue', title: 'Billback Queue', ctx, scripts: ['/static/queue.js', '/static/docs.js'],
    body: `${ctx.journalError ? `<div class="banner bad">Card charges couldn't be read from Campfire, so they aren't shown: ${esc(ctx.journalError)}</div>` : ''}${flashHtml}${review ? reviewBanner(ctx, review, filters) : ''}<div class="head"><div><h1 class="title">Billback Queue</h1><p class="sub">Deal expenses waiting to be billed back.</p></div>
<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${stampButtons}<a class="btn primary" href="/approvals">Review for approval</a></div></div>
${active ? '<h2 class="tiles">All lines</h2>' : ''}
${tiles(plan.lines, plan.customers.length)}
${active ? `<h2 class="tiles filtered">Matching your filters</h2>\n${tiles(shown, customersFor(plan, (l) => shownIds.has(l.lineId)).length, backFields)}` : ''}
<div class="card">${filterBar}
<div class="selbar"><span>Showing <b>${shown.length}</b> of ${plan.lines.length} lines · ${usd(shownCents)}</span>${canPick ? '<span id="sel-count" aria-live="polite"></span>' : ''}</div>
<div class="scroll"><table><thead><tr><th class="check">${canPick ? '<input type="checkbox" id="select-all" aria-label="Select all lines shown that can be approved or stamped">' : ''}</th><th>Bill</th><th>Description</th><th>Deals tag</th><th>Billing type</th><th>Billback customer</th><th>Status</th><th class="num">Amount</th></tr></thead>
<tbody>${rows || `<tr><td colspan="8" class="muted">${active ? 'No lines match these filters.' : 'No pending lines.'}</td></tr>`}</tbody>
<tfoot><tr><td></td><td colspan="6">${active ? 'Total shown' : 'Total'}</td><td class="num">${usd(shownCents)}</td></tr></tfoot></table></div></div>
${docsPopup(ctx, shown)}
<p class="sub">Click a line to see its bill's documents beside its lines. Tick lines to approve just those (if you're the deal's approver) or to stamp the ones marked To stamp; point at a greyed-out box to see why it can't be ticked. Rekindle only fills a blank Billing Type or a missing Billback Customer tag; anything AP set by hand stays as entered.</p>`,
  });
}

function approverCard(ctx, deal) {
  const current = ctx.approvers?.get(deal.dealsTagId) || '';
  const form = ctx.admin
    ? `<form class="inline" method="post" action="/deals/approver"><input type="hidden" name="deal" value="${esc(deal.dealsTagId)}">
<label class="filter grow"><span>Approver email</span><input type="email" name="email" value="${esc(current)}" placeholder="name@company.com" autocomplete="off"></label>
<button class="btn" type="submit">Save</button></form>`
    : '';
  return `<div class="card pad"><h2>Approver</h2>
<div>${current ? `<b>${esc(current)}</b> approves this deal's billbacks.` : '<span class="muted">No approver yet. Until one is set, an admin approves this deal.</span>'}</div>
${form}${!ctx.admin ? '<p class="sub" style="margin:0">Only admins can change approvers.</p>' : ''}</div>`;
}

const SETUP_SOURCE = {
  rekindle: 'Set up in Rekindle',
  file: 'From the starter setup file; saving here takes over',
  none: 'Not set up yet',
};

// Owner rows editor (a deal's own split, or a saved allocation): customer,
// $ amount, share %, dates. Enter $ for every owner and the % fills itself in
// (public/deals.js, and again on the server); leave $ blank to type %.
export function ownersEditor(ctx, rows, { max = 20 } = {}) {
  const customers = ctx.config.billbackCustomers || [];
  const list = rows.slice();
  while ((list.length < rows.filter((r) => r.customerTagId).length + 1 || list.length < 3) && list.length < max) list.push({ customerTagId: '', amount: '', percent: '', start: '', end: '' });
  const custOptions = (selected) => `<option value="">Choose…</option>${customers
    .map((c) => `<option value="${esc(c.billbackTagId)}"${String(c.billbackTagId) === selected ? ' selected' : ''}>${esc(c.name)}${c.expensed ? ' (expensed)' : ''}</option>`).join('')}`;
  const byAmount = list.some((o) => String(o.amount ?? '') !== '');
  const body = list
    .map((o, i) => `<tr><td><select name="owner_${i}_customer" aria-label="Owner ${i + 1} customer">${custOptions(o.customerTagId)}</select></td>
<td><input name="owner_${i}_amount" type="text" inputmode="decimal" placeholder="$" value="${esc(o.amount ?? '')}" aria-label="Owner ${i + 1} amount in dollars"></td>
<td><input name="owner_${i}_percent" type="number" min="0" max="100" step="any" inputmode="decimal" value="${esc(o.percent === '' || o.percent === undefined ? '' : byAmount ? fmtPct(o.percent) : o.percent)}"${byAmount ? ' readonly' : ''} aria-label="Owner ${i + 1} share percent"></td>
<td><input name="owner_${i}_start" type="date" value="${esc(o.start || '')}" aria-label="Owner ${i + 1} effective from"></td>
<td><input name="owner_${i}_end" type="date" value="${esc(o.end || '')}" aria-label="Owner ${i + 1} effective to"></td>
<td><button type="button" class="btn sm remove-owner" aria-label="Clear owner ${i + 1}" title="Clear this row" style="padding:0 10px">&times;</button></td></tr>`)
    .join('');
  return `<div class="owners-editor"><div class="scroll"><table class="owners"><colgroup><col class="c-cust"><col class="c-amt"><col class="c-pct"><col class="c-date"><col class="c-date"><col class="c-x"></colgroup><thead><tr><th>Billback customer</th><th>$ amount</th><th>Share %</th><th>Effective from</th><th>Effective to</th><th><span class="sr-only">Clear</span></th></tr></thead><tbody class="owner-rows" data-max="${max}">${body}</tbody></table></div>
<div style="display:flex;gap:12px;align-items:center;margin-top:8px;flex-wrap:wrap"><button type="button" class="btn sm add-owner">Add owner</button><span class="owner-total small muted" aria-live="polite"></span></div>
<p class="sub" style="margin:8px 0 0">Owners marked <b>(expensed)</b> have the Expensed box ticked on their Campfire customer: their share is reclassed to the P&amp;L instead of invoiced. Enter a <b>$ amount</b> for every owner and Rekindle works out each share % from them; or leave $ blank and type the %. Leave dates blank for "from the start" and "still active". To change ownership later, use Change the split. Clear a row to remove it.</p>
${customers.length ? '' : '<div class="banner bad">No Billback Customer tags found in Campfire. Create one per customer first.</div>'}</div>`;
}
const plainAmount = (n) => fmtAmount(n);
const ownerFormRows = (owners) => owners.map((o) => ({ customerTagId: String(o.customer?.billbackTagId ?? ''), amount: plainAmount(o.amount), percent: String(o.percent), start: o.start || '', end: o.end || '' }));

function setupForm(ctx, deal, owners, draft, flash = null) {
  const customers = ctx.config.billbackCustomers || [];
  const saved = ctx.config.savedAllocations || [];
  const type = draft?.billingType ?? deal.billingType ?? '';
  const custId = String(draft?.customerTagId ?? deal.customer?.billbackTagId ?? '');
  const allocId = String(draft ? draft.allocationId || '' : deal.allocation?.id ?? '');
  const rows = draft
    ? draft.owners.map((o) => ({ customerTagId: String(o.customerTagId || ''), amount: o.amount || '', percent: o.percent || '', start: o.start || '', end: o.end || '' }))
    : deal.allocation ? [] : ownerFormRows(owners);
  const custOptions = (selected) => `<option value="">Choose…</option>${customers
    .map((c) => `<option value="${esc(c.billbackTagId)}"${String(c.billbackTagId) === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  const typeOptions = ['Deal', 'Fund', 'Allocation', 'Expense']
    .map((t) => `<option value="${t}"${t === type ? ' selected' : ''}>${t}</option>`).join('');
  const splitOptions = `<option value="">Own split (enter owners below)</option>${saved.map((a) => `<option value="${esc(a.id)}"${String(a.id) === allocId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}`;

  return `<form class="card pad setup" method="post" action="/deals/setup" style="gap:16px"><input type="hidden" name="deal" value="${esc(deal.dealsTagId)}">
<h2>Setup</h2>
<div class="inline">
<label class="filter"><span>Billing type</span><select name="billingType" required>${type ? '' : '<option value="" selected>Choose…</option>'}${typeOptions}</select></label>
<label class="filter grow" id="billed-to"><span>Billed to (Deal or Fund)</span><select name="customer">${custOptions(custId)}</select></label>
</div>
<p class="sub" style="margin:0"><b>Deal</b> and <b>Fund</b> bill 100% to one customer. Several deals can bill the same fund. <b>Allocation</b> splits across owners: this deal's own, or a saved allocation from the <a href="/allocations">Allocations</a> tab. <b>Expense</b> isn't billed back.</p>
<div id="owners-section" style="display:flex;flex-direction:column;gap:10px">
<label class="filter" style="max-width:420px"><span>Allocation</span><select name="allocation" class="split-choice">${splitOptions}</select></label>
<p class="sub saved-note" style="margin:0"${allocId ? '' : ' hidden'}>This deal uses the saved allocation's owners and splits. Change them on the <a href="/allocations">Allocations</a> tab; every deal using it follows.</p>
<div class="own-split"${allocId ? ' hidden' : ''}><h2 style="font-size:14px;margin-bottom:8px">Owners (this deal only)</h2>${ownersEditor(ctx, rows)}</div></div>
${draft && flash && !flash.ok ? `<div class="banner bad" role="alert">Not saved: ${esc(flash.text)}</div>` : ''}
<div><button class="btn primary" type="submit">Save setup</button></div></form>`;
}

export function dealsPage(ctx, selected, flash = null, draft = null) {
  const { config, plan } = ctx;
  const deals = config.deals;
  if (!deals.length) {
    return layout({ active: 'deals', title: 'Deals', ctx, body: `<h1 class="title">Deals</h1><p class="sub">No Deals tags found in Campfire yet.</p>${ctx.admin ? '<div><a class="btn primary" href="/deals/new">New deal</a></div>' : ''}` });
  }
  const pendingBy = new Map();
  const centsBy = new Map();
  for (const l of plan.lines) if (l.dealsTag) { pendingBy.set(l.dealsTag, (pendingBy.get(l.dealsTag) || 0) + 1); centsBy.set(l.dealsTag, (centsBy.get(l.dealsTag) || 0) + l.amountCents); }
  const needs = deals.filter((d) => !d.billingType);
  const deal = deals.find((d) => d.dealsTag === selected) || needs[0] || deals[0];

  const list = deals
    .map((d) => {
      const n = pendingBy.get(d.dealsTag) || 0;
      const summary = !d.billingType
        ? 'Needs setup'
        : d.billingType === 'Allocation'
          ? (d.allocation ? `Allocation · ${d.allocation.name}` : `Allocation · ${config.allocations.filter((a) => a.dealsTagId === d.dealsTagId).length} owners`)
          : d.billingType === 'Expense' ? 'Expense · not billed back' : `${d.billingType} · bills ${d.customer?.name ?? '—'}`;
      return `<a class="dealrow${d === deal ? ' on' : ''}" href="/deals?deal=${encodeURIComponent(d.dealsTag)}"${d === deal ? ' aria-current="true"' : ''}><b>${esc(d.dealsTag)}</b><span${!d.billingType ? ' style="color:var(--bad);font-weight:600"' : ''}>${esc(summary)}${n ? ` · ${n} pending line${n === 1 ? '' : 's'} · ${usd(centsBy.get(d.dealsTag))} open` : ''}</span></a>`;
    })
    .join('');

  const owners = config.allocations.filter((a) => a.dealsTagId === deal.dealsTagId);
  const active = owners.filter((a) => !a.end);
  const total = Math.round(active.reduce((s, a) => s + a.percent, 0) * 10000) / 10000;
  const anyAmount = owners.some((a) => a.amount !== null && a.amount !== undefined);
  const ownerRows = owners
    .map((a) => `<tr><td>${esc(a.customer?.name)}</td>${anyAmount ? `<td class="num">${esc(fmtAmount(a.amount))}</td>` : ''}<td class="num"><b>${esc(fmtPct(a.percent))}%</b></td><td>${esc(a.start || 'From the start')}</td><td>${esc(a.end || 'Active')}</td></tr>`)
    .join('');

  let summary = '';
  if (deal.billingType === 'Allocation') {
    const via = deal.allocation ? `<div class="card pad" style="gap:6px"><h2>Saved allocation</h2><div style="font-size:15px"><b><a href="/allocations?a=${esc(deal.allocation.id)}">${esc(deal.allocation.name)}</a></b></div><p class="sub" style="margin:0">This deal uses this allocation's owners and splits. Change them on the Allocations tab; every deal using it follows.</p></div>` : '';
    summary = `${via}${splitsCard(owners)}<div class="card"><div class="cardhead"><div style="display:flex;gap:10px;align-items:center"><h2>Owner rows</h2>${Math.abs(total - 100) < 1e-9 ? pill('Open-ended rows total 100% · OK', 'background:var(--good-tint);color:var(--good)') : pill(`Open-ended rows total ${fmtPct(total)}%`, 'background:var(--warn-tint);color:var(--warn)')}</div></div>
<div class="scroll"><table><thead><tr><th>Billback customer</th>${anyAmount ? '<th class="num">$ amount</th>' : ''}<th class="num">Share</th><th>Effective from</th><th>Effective to</th></tr></thead><tbody>${ownerRows || '<tr><td colspan="5" class="muted">No owners yet.</td></tr>'}</tbody></table></div>
<p class="sub" style="padding:0 16px 14px">Bills use the split in force on their bill date. Leftover cents go to the largest share.</p></div>`;
  } else if (deal.billingType === 'Deal' || deal.billingType === 'Fund') {
    summary = `<div class="card pad"><h2>Billed to</h2><div style="font-size:15px"><b>${esc(deal.customer?.name ?? 'Not set')}</b></div><p class="sub" style="margin:0">Every Pending line tagged ${esc(deal.dealsTag)} is billed 100% to this customer.</p></div>`;
  } else if (deal.billingType === 'Expense') {
    summary = '<div class="card pad"><h2>Not billed back</h2><p class="sub" style="margin:0">Lines tagged with this deal are flagged for reclass instead of invoiced.</p></div>';
  } else {
    summary = `<div class="banner bad"><b>${esc(deal.dealsTag)} isn't set up.</b> Its pending lines are held as exceptions until it has a billing type${ctx.admin ? '' : '. Ask an admin to set it up'}.</div>`;
  }

  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}">${esc(flash.text)}</div>` : '';
  // The setup (who pays, owners, splits, approver) sits under the deal's
  // dashboard, folded away unless it's needed or asked for.
  const setupParts = `${summary}${ctx.admin && deal.billingType === 'Allocation' && owners.length && !deal.allocation ? `<div id="change-split">${changeSplitForm(ctx, { action: '/deals/change-split', field: 'deal', id: deal.dealsTagId }, owners, flash)}</div>` : ''}${ctx.admin ? setupForm(ctx, deal, owners, draft, flash) : `<div class="banner demo">Only Rekindle admins can change a deal's setup. You're signed in as <b>${esc(ctx.user?.email || '')}</b>, which isn't in <code>REKINDLE_ADMINS</code>.</div>`}${approverCard(ctx, deal)}`;
  const approver = ctx.approvers?.get(deal.dealsTagId);
  const setupOpen = !deal.billingType || ctx.setupOpen || Boolean(flash) || Boolean(draft);
  const setupSection = deal.billingType
    ? `<style>${DEAL_CSS}</style><div class="dd">${dealDashboard(ctx, deal, owners)}
<details class="card setup-panel" id="setup"${setupOpen ? ' open' : ''}><summary><span>Setup &amp; split</span><span class="small muted" style="font-weight:400">${esc(deal.billingType)}${approver ? ` · approver ${esc(approver)}` : ''} · ${setupOpen ? 'click to hide' : 'click to change who pays, owners and approver'}</span></summary><div class="setup-body">${setupParts}</div></details></div>`
    : setupParts;
  return layout({
    active: 'deals', title: 'Deals', ctx, scripts: ['/static/deals.js', '/static/docs.js'],
    body: `${flashHtml}<div class="head"><div><h1 class="title">Deals</h1><p class="sub">Every Deals tag in ${ctx.demo ? 'the demo data' : 'Campfire'}. Its billing type decides who gets invoiced.</p></div>
<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${ctx.admin ? '<a class="btn" href="/deals/import">Import</a><a class="btn primary" href="/deals/new">New deal</a>' : ''}${needs.length ? pill(`${needs.length} need${needs.length === 1 ? 's' : ''} setup`, 'background:var(--bad-tint);color:var(--bad);font-size:13px;padding:6px 12px') : pill('All deals set up', 'background:var(--good-tint);color:var(--good);font-size:13px;padding:6px 12px')}</div></div>
<div class="split"><div class="card side" style="overflow:hidden"><div class="cardhead"><span class="small muted"><b>${deals.length} deals</b></span></div>${list}</div>
<div class="wide" style="display:flex;flex-direction:column;gap:16px">
<div class="card pad" style="flex-direction:row;flex-wrap:wrap;gap:32px">
<div><span class="small muted">Deal</span><div style="font-size:20px;font-weight:700">${esc(deal.dealsTag)}</div>${ctx.admin ? `<details class="deal-actions" style="margin-top:6px"><summary class="small" style="cursor:pointer;color:var(--accent-dark)">Rename or delete</summary>
<form method="post" action="/deals/rename" class="inline" style="gap:6px;margin-top:8px"><input type="hidden" name="deal" value="${esc(deal.dealsTagId)}"><input name="name" required maxlength="250" value="${esc(deal.dealsTag)}" aria-label="New deal name" style="min-height:32px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;font-size:13px;background:var(--surface);color:var(--ink);min-width:200px"><button class="btn sm" type="submit">Rename</button></form>
<p class="small muted" style="margin:6px 0">Renames its Deals tag in Campfire too.</p>
<a class="btn sm" href="/deals/delete?deal=${esc(deal.dealsTagId)}">Delete deal…</a></details>` : ''}</div>
<div><span class="small muted">Billing type</span><div>${deal.billingType ? typePill(deal.billingType) : pill('Needs setup', 'background:var(--bad-tint);color:var(--bad)')}</div></div>
<div><span class="small muted">Billing group</span><div>${billingGroupControl(ctx, deal)}</div></div>
<div><span class="small muted">Setup</span><div class="small">${esc(SETUP_SOURCE[deal.source] || '')}</div></div>
<div><span class="small muted">Campfire Deals tag</span><div class="small">ID ${esc(deal.dealsTagId)}</div></div></div>
${setupSection}</div></div>`,
  });
}

function checks(ctx) {
  const { plan } = ctx;
  const ex = plan.lines.filter((l) => l.exception);
  return [
    [!plan.lines.some((l) => l.exception?.startsWith('No Deals tag')), 'Every line has a Deals tag'],
    [!plan.lines.some((l) => /Tag Setup row|needs setup/.test(l.exception || '')), 'Every deal is set up'],
    [!plan.lines.some((l) => /not 100%|no owners/.test(l.exception || '')), 'Every allocation totals 100%'],
    [plan.totals.ties, 'Run total ties to pending lines'],
    [ex.length === 0, ex.length ? `${ex.length} exception${ex.length === 1 ? '' : 's'} held back` : 'No exceptions'],
  ];
}

const APPROVAL = {
  waiting: ['Waiting', 'background:var(--warn-tint);color:var(--warn)'],
  approved: ['Approved', 'background:var(--good-tint);color:var(--good)'],
  sent_back: ['Sent back', 'background:var(--bad-tint);color:var(--bad)'],
  partial: ['Partly approved', 'background:var(--accent-tint);color:var(--accent-dark)'],
  changed: ['Changed since approval', 'background:var(--warn-tint);color:var(--warn)'],
};
// The bill dates being looked at, in words, as a query and as form fields.
const datesText = (f) => (!f?.from && !f?.to ? '' : f.from === f.to ? `bill date ${f.from}` : f.from && f.to ? `bill dates ${f.from} to ${f.to}` : f.from ? `bill dates from ${f.from}` : `bill dates to ${f.to}`);
const datesQuery = (f, lead = '&amp;') => { const q = ['from', 'to'].filter((k) => f?.[k]).map((k) => `${k}=${esc(f[k])}`).join('&amp;'); return q ? lead + q : ''; };
const dateFields = (f) => ['from', 'to'].filter((k) => f?.[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(f[k])}">`).join('');
const when = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET';

const lineCount = (k) => `${k} line${k === 1 ? '' : 's'}`;
const sentBack = (g) => g.lines.filter((l) => g.lineStatus.get(l.lineId) === 'sent_back').length;

// A deal's status; with only some lines sent back, how many.
function dealPill(g) {
  const [label, style] = APPROVAL[g.status];
  const k = sentBack(g);
  return pill(k && k < g.lines.length ? `${k} of ${g.lines.length} sent back` : label, style);
}

// Why a line was sent back, and by whom.
function sentBackNote(g, l) {
  if (g.lineStatus.get(l.lineId) !== 'sent_back') return '';
  const d = g.lineDecisions.get(l.lineId);
  return `<div class="small" style="white-space:normal;margin-top:4px;min-width:160px">${d.note ? `“${esc(d.note)}” ` : ''}<span class="muted">${esc(d.actor_email)} · ${esc(when(d.created_at))}</span></div>`;
}

// The deal's lines, to tick the ones to approve or send back. The ticks belong
// to the deal's decision form; each carries what was seen, so a line that
// changes meanwhile is left out.
function pickLines(g, open) {
  const id = esc(g.deal.dealsTagId);
  const canPick = g.canDecide && g.openLines.length > 0;
  const rows = g.lines.map((l) => {
    const st = g.lineStatus.get(l.lineId);
    const name = `${esc(l.billNumber)}, ${esc(l.description)}, ${usd(l.amountCents)}`;
    const box = !canPick ? '' : `<td class="check">${st === 'approved'
      ? `<input type="checkbox" disabled title="Already approved" aria-label="${name}: Already approved">`
      : `<input type="checkbox" class="line-pick" name="line" value="${esc(l.lineId)}:${esc(g.linePrints[l.lineId])}" form="decide-${id}" data-cents="${esc(l.amountCents)}" aria-label="Select ${name}">`}</td>`;
    return `<tr>${box}<td>${esc(l.billNumber)}<div class="small muted">${esc(l.billDate || '')}</div></td><td class="wrap">${esc(l.description)}</td><td>${customerCell(l)}</td><td>${pill(...APPROVAL[st])}${sentBackNote(g, l)}</td><td class="num">${usd(l.amountCents)}</td></tr>`;
  }).join('');
  const k = sentBack(g);
  return `<tr class="lines-row"><td colspan="5"><details class="deal-lines" data-deal="${id}"${open ? ' open' : ''}><summary>${canPick ? 'Choose lines' : 'Show lines'} (${g.lines.length})${k ? ` · ${k} sent back` : ''}</summary>
<div class="scroll"><table><thead><tr>${canPick ? `<th class="check"><input type="checkbox" class="line-all" aria-label="Select all of ${esc(g.deal.dealsTag)}'s open lines"></th>` : ''}<th>Bill</th><th>Description</th><th>Billback customer</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table></div></details></td></tr>`;
}

function decisionCell(ctx, g, f = {}) {
  const parts = [];
  const last = g.lastDecision;
  if (last) {
    const verb = last.decision === 'approved' ? 'Approved' : 'Sent back';
    const covered = g.lines.filter((l) => g.lineDecisions.get(l.lineId) === last).length;
    parts.push(`<span class="small muted">${verb}${covered < g.lines.length ? ` ${lineCount(covered)}` : ''} by ${esc(last.actor_email)} · ${esc(when(last.created_at))}${g.status === 'changed' ? ' (before lines changed)' : ''}</span>`);
    if (last.note) parts.push(`<span class="small">“${esc(last.note)}”</span>`);
  }
  if (g.status !== 'approved' && g.openLines.length < g.lines.length) parts.push(`<span class="small muted">${g.lines.length - g.openLines.length} of ${g.lines.length} lines already approved</span>`);
  if (g.canDecide && g.status !== 'approved') {
    const whole = wholeDeal(g);
    const apart = g.openLines.length - whole.openLines.length;
    if (apart) parts.push(`<span class="small muted">${lineCount(apart)} sent back, not included below. Tick ${apart === 1 ? 'it' : 'them'} to approve.</span>`);
    parts.push(`<form class="decide" method="post" action="/approvals/decide" id="decide-${esc(g.deal.dealsTagId)}">
<input type="hidden" name="deal" value="${esc(g.deal.dealsTagId)}"><input type="hidden" name="fingerprint" value="${esc(whole.openPrint)}">${dateFields(f)}
<label class="sr" for="note-${esc(g.deal.dealsTagId)}" style="font-size:12px;color:var(--quiet)">Note (optional)</label>
<textarea id="note-${esc(g.deal.dealsTagId)}" name="note" rows="1" maxlength="500" style="min-height:36px;padding:8px 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit;font-size:13px"></textarea>
<div class="row"><button class="btn primary sm" type="submit" name="decision" value="approved">Approve ${usd(whole.openCents)}</button><button class="btn sm" type="submit" name="decision" value="sent_back">Send back</button></div></form>`);
  } else if (!g.canDecide && g.status !== 'approved') {
    parts.push(`<span class="small muted">Waiting on ${esc(g.approver || 'an admin')}</span>`);
  }
  return `<div class="decide">${parts.join('')}</div>`;
}

export function approvalsPage(ctx, flash, f = {}, openDeal = null) {
  const dated = Boolean(f.from || f.to);
  // With bill dates picked, everything on the page is those dates' lines only.
  const customers = dated ? customersFor(ctx.plan, (l) => inBillDates(l, f)) : ctx.plan.customers;
  const plan = { ...ctx.plan, customers, totals: { ...ctx.plan.totals, billedCents: dated ? customers.reduce((t, c) => t + c.cents, 0) : ctx.plan.totals.billedCents } };
  const groups = groupsInDates(ctx.groups || [], f);
  const mine = groups.filter((g) => g.canDecide && undecidedLines(g).length).map(wholeDeal);
  const mineCents = mine.reduce((t, g) => t + g.openCents, 0);
  const ready = groups.length > 0 && groups.every((g) => g.status === 'approved');
  const approvedCents = groups.reduce((s, g) => s + g.cents - g.openCents, 0);
  const billed = plan.totals.billedCents || 1;
  const largest = Math.max(1, ...plan.customers.map((c) => c.cents));

  const dealRows = groups
    .map((g) => {
      return `<tr id="deal-${esc(g.deal.dealsTagId)}"><td><a href="/deals?deal=${encodeURIComponent(g.deal.dealsTag)}" title="Deal setup"><b>${esc(g.deal.dealsTag)}</b></a><div class="small muted"><a href="/?review=${esc(g.deal.dealsTagId)}${datesQuery(f)}" title="See the lines in this approval">${g.lines.length} line${g.lines.length === 1 ? '' : 's'}</a> · ${esc(g.deal.billingType)}</div></td>
<td class="wrap">${g.approver ? esc(g.approver) : '<span class="muted">Admin (no approver set)</span>'}</td>
<td class="num">${usd(g.cents)}</td><td>${dealPill(g)}</td><td style="white-space:normal">${decisionCell(ctx, g, f)}</td></tr>
${pickLines(g, String(g.deal.dealsTagId) === openDeal)}`;
    })
    .join('');

  const custRows = plan.customers
    .map((c) => {
      const share = (c.cents / billed) * 100;
      const sources = c.sources.map((s) => `line ${esc(s.lineId)}${s.percent < 100 ? ` (${esc(fmtPct(s.percent))}%)` : ''} ${usd(s.cents)}`).join(' · ');
      return `<tr><td><b>${esc(c.customer.name)}</b><div class="small muted" style="white-space:normal;margin-top:4px">${sources}</div></td>
<td style="width:160px"><div class="bar" style="width:${((c.cents / largest) * 100).toFixed(1)}%"></div></td><td class="num">${pct(share)}</td><td class="num">${usd(c.cents)}</td></tr>`;
    })
    .join('');
  const list = checks(ctx).map(([ok, text]) => `<span class="${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'} ${esc(text)}</span>`).join('');
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}">${esc(flash.text)}</div>` : '';
  const storeNote = ctx.storeKind !== 'postgres'
    ? '<div class="banner demo">No database connected: approvals and approvers are kept only until Rekindle restarts. Add <code>DATABASE_URL</code> on Render to keep them.</div>'
    : '';

  return layout({
    active: 'approvals', title: 'Review & approve', ctx, scripts: ['/static/approvals.js'],
    body: `${flashHtml}${storeNote}<div class="head"><div><span class="small muted">Approvals › ${dated ? esc(datesText(f)[0].toUpperCase() + datesText(f).slice(1)) : 'Current run'}</span><h1 style="margin-top:6px">Billback run · ${usd(plan.totals.billedCents)}</h1><p class="sub">Each deal's approver signs off on that deal. ${dated ? 'Only lines in these bill dates are shown, and decisions cover only them.' : 'Approve or send back all of a deal\'s open lines, or pick bill dates for only those.'} To decide on certain lines, open <b>Choose lines</b> and tick them; a note is kept on each one.</p></div>
${ready ? `<a class="btn primary" href="/invoices${datesQuery(f, '?')}">All approved · preview invoices</a>` : `<span class="pill" style="background:var(--warn-tint);color:var(--warn);font-size:13px;padding:6px 12px">${usd(approvedCents)} of ${usd(groups.reduce((s, g) => s + g.cents, 0))} approved</span>`}</div>
<div class="card"><div class="cardhead"><h2>Approval by deal</h2><span class="small muted">${groups.filter((g) => g.status === 'approved').length} of ${groups.length} deals approved</span></div>
<form class="filters" method="get" action="/approvals" role="search">
<label class="filter" style="min-width:150px"><span>Bill date from</span><input type="date" name="from" value="${esc(f.from || '')}"></label>
<label class="filter" style="min-width:150px"><span>Bill date to</span><input type="date" name="to" value="${esc(f.to || '')}"></label>
<div class="filter-actions"><button class="btn" type="submit">Apply</button>${dated ? '<a class="btn" href="/approvals">Clear</a>' : ''}</div></form>
${mine.length > 1 ? `<div class="selbar"><span>${mine.length} deals waiting for you${dated ? ` · ${esc(datesText(f))}` : ''}</span><form method="post" action="/approvals/approve-all" class="inline">${mine.map((g) => `<input type="hidden" name="item" value="${esc(g.deal.dealsTagId)}:${esc(g.openPrint)}">`).join('')}${dateFields(f)}<button class="btn primary sm" type="submit">Approve all ${mine.length} deals · ${usd(mineCents)}</button></form></div>` : ''}
<div class="scroll"><table><thead><tr><th>Deal</th><th>Approver</th><th class="num">Amount</th><th>Status</th><th>Decision</th></tr></thead>
<tbody>${dealRows || `<tr><td colspan="5" class="muted">${dated ? 'No lines to approve in these bill dates.' : 'Nothing waiting for approval.'}</td></tr>`}</tbody></table></div></div>
<div class="split"><div class="card wide"><div class="cardhead"><h2>Amount owed by billback customer</h2><span class="small muted">${plan.customers.length} customers</span></div>
<div class="scroll"><table><thead><tr><th>Billback customer</th><th>Share of run</th><th class="num">%</th><th class="num">Amount</th></tr></thead><tbody>${custRows || '<tr><td colspan="4" class="muted">Nothing to bill.</td></tr>'}</tbody>
<tfoot><tr><td colspan="2">Total</td><td class="num">100%</td><td class="num">${usd(plan.totals.billedCents)}</td></tr></tfoot></table></div></div>
<div class="side card pad"><h2>Checks</h2>${list}</div></div>`,
  });
}

const RUN_STATUS = {
  creating: ['Creating…', 'background:var(--warn-tint);color:var(--warn)'],
  created: ['Created · PDF not attached', 'background:var(--warn-tint);color:var(--warn)'],
  pdf_attached: ['Created · lines not marked', 'background:var(--warn-tint);color:var(--warn)'],
  complete: ['Complete', 'background:var(--good-tint);color:var(--good)'],
  failed: ['Not created', 'background:var(--bad-tint);color:var(--bad)'],
  unknown: ['Check Campfire', 'background:var(--bad-tint);color:var(--bad)'],
};

function historyTable(ctx) {
  const runs = ctx.runs || [];
  if (!runs.length) return '';
  const rows = runs.map((r) => {
    const [label, style] = RUN_STATUS[r.status] || [r.status, ''];
    const actions = [];
    if (r.has_pdf) actions.push(`<a class="btn sm" href="/invoices/run/${esc(r.id)}/pdf" target="_blank" rel="noopener">PDF</a>`);
    if (ctx.admin && (r.status === 'created' || r.status === 'pdf_attached')) {
      actions.push(`<form method="post" action="/invoices/retry"><input type="hidden" name="run" value="${esc(r.id)}"><button class="btn sm" type="submit">Retry</button></form>`);
    }
    if (ctx.admin && r.campfire_invoice_id && ['created', 'pdf_attached', 'complete'].includes(r.status)) {
      actions.push(`<form method="post" action="/invoices/retag"><input type="hidden" name="run" value="${esc(r.id)}"><button class="btn sm" type="submit" title="Copy tags and department from the source bill lines onto this invoice's lines">Re-apply tags</button></form>`);
    }
    if (ctx.admin && r.campfire_invoice_id && ['pdf_attached', 'complete'].includes(r.status)) {
      actions.push(`<form method="post" action="/invoices/rebuild-pdf"><input type="hidden" name="run" value="${esc(r.id)}"><button class="btn sm" type="submit" title="Build the PDF again with today's logo and payment information, and attach it to the Campfire invoice">Rebuild PDF</button></form>`);
    }
    if (ctx.admin && r.status === 'unknown') {
      actions.push(`<form class="inline" method="post" action="/invoices/resolve"><input type="hidden" name="run" value="${esc(r.id)}">
<label class="filter" style="min-width:120px"><span>Campfire invoice ID</span><input name="campfire_id" inputmode="numeric" pattern="[0-9]*" placeholder="if it was created"></label>
<button class="btn sm" type="submit" name="outcome" value="found">It was created</button>
<button class="btn sm" type="submit" name="outcome" value="not_created">It wasn't created</button></form>`);
    }
    return `<tr><td>${esc(new Date(r.created_at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }))}</td>
<td><b>${esc(r.customer_name)}</b><div class="small muted">${esc(r.ref)}</div></td><td>${r.invoice_number ? cfLink('invoice', r.campfire_invoice_id, r.invoice_number, ctx.embed) : '—'}</td><td class="num">${usd(r.total_cents)}</td>
<td>${pill(label, style)}${r.error ? `<div class="small no" style="white-space:normal;max-width:360px;margin-top:4px">${esc(r.error)}</div>` : ''}</td>
<td style="white-space:normal"><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">${actions.join('')}</div></td></tr>`;
  }).join('');
  return `<div class="card"><div class="cardhead"><h2>Invoice history</h2><span class="small muted">Newest first</span></div>
<div class="scroll"><table><thead><tr><th>When</th><th>Customer</th><th>Invoice</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

// Waiting deals as links to their row on Approvals.
function waitingLinks(ctx, names) {
  return names.map((n) => {
    const d = ctx.config.deals.find((x) => x.dealsTag === n);
    return d ? `<a href="/approvals#deal-${esc(d.dealsTagId)}">${esc(n)}</a>` : esc(n);
  }).join(', ');
}

const shortDate = (iso) => { const [y, m, d] = String(iso || '').split('-'); return y ? `${m}/${d}/${y}` : ''; };
// Invoices screen filters, carried through links and forms.
const FILTER_KEYS = ['group', 'from', 'to', 'cust'];
const invoiceFilterQuery = (f) => FILTER_KEYS.filter((k) => f?.[k]).map((k) => `${k}=${encodeURIComponent(f[k])}`).join('&');
const filterInputs = (f) => FILTER_KEYS.filter((k) => f?.[k]).map((k) => `<input type="hidden" name="${k}" value="${esc(f[k])}">`).join('');

// One customer's share of one bill line, as the Invoices forms post it.
export const lineKey = (lineId, customerName) => `${lineId}:${customerName}`;

export function invoicesPage(ctx, selected, flash = null) {
  const { plan } = ctx;
  const pick = plan.customers.find((c) => c.customer.name === selected) || plan.customers[0];
  const durable = ctx.storeKind === 'postgres' || process.env.REKINDLE_ALLOW_MEMORY_STORE === 'true';
  const canCreate = ctx.admin && ctx.write && !ctx.demo && durable;
  const linesById = new Map(plan.lines.map((l) => [l.lineId, l]));
  const grp = ctx.billingGroupFilter || '';
  const f = ctx.invoiceFilter || {};
  const fq = invoiceFilterQuery(f);
  const keep = fq ? `&${fq}` : '';
  const groups = ctx.config.billingGroups || [];
  const groupName = grp === 'none' ? 'No billing group' : groups.find((g) => String(g.id) === grp)?.name;
  const anyFilter = Boolean(f.group || f.from || f.to || f.cust);
  const groupBar = `<form class="filters" method="get" action="/invoices" role="search">
${groups.length ? `<label class="filter"><span>Billing group</span><select name="group"><option value="">All</option>${groups.map((g) => `<option value="${esc(g.id)}"${String(g.id) === grp ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}<option value="none"${grp === 'none' ? ' selected' : ''}>No billing group</option></select></label>` : ''}
<label class="filter" style="min-width:150px"><span>Bill date from</span><input type="date" name="from" value="${esc(f.from || '')}"></label>
<label class="filter" style="min-width:150px"><span>Bill date to</span><input type="date" name="to" value="${esc(f.to || '')}"></label>
<label class="filter"><span>Customer</span><select name="cust"><option value="">All</option>${(ctx.customerNames || []).map((n) => `<option value="${esc(n)}"${n === f.cust ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
<div class="filter-actions"><button class="btn" type="submit">Apply</button>${anyFilter ? '<a class="btn" href="/invoices">Clear</a>' : ''}</div></form>`;
  const dateNote = f.from || f.to ? `bills dated ${f.from && f.to ? `${esc(shortDate(f.from))} to ${esc(shortDate(f.to))}` : f.from ? `on or after ${esc(shortDate(f.from))}` : `on or before ${esc(shortDate(f.to))}`}` : '';
  const filterNote = anyFilter ? `<p class="sub" style="margin:0">Showing ${[grp ? `<b>${esc(groupName || grp)}</b> deals` : '', dateNote ? `lines from ${dateNote}` : '', f.cust ? `customer <b>${esc(f.cust)}</b>` : ''].filter(Boolean).join(', ')}. Invoices created now include only these lines; the rest stay for later invoices.</p>` : '';

  const rows = plan.customers
    .map((c) => {
      const r = ctx.readiness?.get(c.customer.name) || { ready: false, waitingOn: [] };
      const deals = [...new Set([...c.sources.map((s) => linesById.get(s.lineId)?.dealsTag), ...(ctx.waiting?.get(c.customer.name)?.deals || [])].filter(Boolean))];
      const linked = Boolean(c.customer.customerId);
      let status;
      const w = ctx.waiting?.get(c.customer.name);
      const waitNote = w ? `<div class="small muted" style="white-space:normal">${c.cents > 0 ? 'Not on this invoice: ' : ''}${usd(w.cents)} waiting for approval · ${waitingLinks(ctx, w.deals)}</div>` : '';
      if (!linked) status = `${pill('Not linked to a Campfire customer', 'background:var(--bad-tint);color:var(--bad)')}<div class="small muted" style="white-space:normal">No Campfire customer is named exactly "${esc(c.customer.name)}". Rename one to match, or attach a customer to the Billback Customer tag in Campfire.</div>`;
      else if (c.cents === 0) status = `${pill('Waiting for approval', 'background:var(--warn-tint);color:var(--warn)')}${waitNote}`;
      else if (w) status = `${pill('Approved lines ready', 'background:var(--good-tint);color:var(--good)')}${waitNote}`;
      else status = pill('Approved · ready', 'background:var(--good-tint);color:var(--good)');
      const ok = linked && c.cents > 0;
      const box = canCreate && ok
        ? `<input type="checkbox" class="pick" name="customer" value="${esc(c.customer.name)}" form="create-form" aria-label="Select ${esc(c.customer.name)}">`
        : `<input type="checkbox" disabled aria-label="${esc(c.customer.name)} can't be invoiced yet">`;
      return `<tr data-customer="${esc(c.customer.name)}"${c === pick ? ' style="background:var(--accent-tint)"' : ''}><td class="check">${box}</td>
<td><a href="/invoices?customer=${encodeURIComponent(c.customer.name)}${keep}" class="show-lines"><b>${esc(c.customer.name)}</b></a></td>
<td class="wrap">${esc(deals.join(', '))}</td><td class="line-count">${c.sources.length}</td><td class="num line-total">${usd(c.cents)}</td><td>${status}</td></tr>`;
    })
    .join('');

  // Preview: every line for a customer; lines not yet approved are marked and
  // left out of Total due. Admins untick the lines to leave for a later invoice.
  // Every customer's preview is on the page, one showing at a time, so ticks
  // survive moving between customers and one press posts them all.
  const previewOf = (c) => {
    const name = c.customer.name;
    const pendingFor = ctx.waiting?.get(name);
    const canPick = canCreate && Boolean(c.customer.customerId) && c.cents > 0;
    const line = (x, pending) => {
      const l = linesById.get(x.lineId);
      const label = x.percent < 100 ? `${esc(l.rechargeCategory ?? 'Other')} · ${esc(l.dealsTag)} allocation (${esc(fmtPct(x.percent))}%)` : `${esc(l.rechargeCategory ?? 'Other')} · ${esc(l.dealsTag)}`;
      const note = [x.percent < 100 ? `${esc(fmtPct(x.percent))}% of ${usd(l.amountCents)}` : esc(l.description), esc(l.billNumber), esc(shortDate(l.billDate))].filter(Boolean).join(' · ');
      const box = !canPick ? '' : `<td class="check" style="padding-left:0">${pending ? '' : `<input type="checkbox" class="line-pick" name="line" value="${esc(lineKey(x.lineId, name))}" form="create-form" checked data-cents="${x.cents}" aria-label="Include ${esc(l.rechargeCategory ?? 'Other')}, ${esc(l.billNumber)}, ${usd(x.cents)}">`}</td>`;
      return `<tr${pending ? ' style="opacity:.75"' : ''}>${box}<td style="padding-left:0;white-space:normal">${label}${pending ? ` ${pill('Pending approval', 'background:var(--warn-tint);color:var(--warn)')}` : ''}<div class="small muted">${note}</div></td><td class="num" style="padding-right:0">${pending ? `<span class="muted">${usd(x.cents)}</span>` : usd(x.cents)}</td></tr>`;
    };
    const pad = canPick ? '<td class="check" style="padding-left:0"></td>' : '';
    const lineRows = [...c.sources.map((x) => line(x, false)), ...(pendingFor?.sources || []).map((x) => line(x, true))].join('');
    return `<div class="card side pad preview" data-customer="${esc(name)}" style="gap:16px"${c === pick ? '' : ' hidden'}><div><span class="small muted">Invoice preview</span><div style="font-size:18px;font-weight:700">${esc(name)}</div></div>
${canPick ? '<p class="small muted" style="margin:0">Untick any line to leave it off. It stays approved for a later invoice.</p>' : ''}
<table><thead><tr>${canPick ? `<th class="check" style="padding-left:0"><input type="checkbox" class="line-all" checked aria-label="Include all of ${esc(name)}'s approved lines"></th>` : ''}<th style="padding-left:0">Description</th><th class="num" style="padding-right:0">Amount</th></tr></thead><tbody>${lineRows}</tbody>
<tfoot><tr class="due">${pad}<td style="padding-left:0">Total due</td><td class="num" style="padding-right:0">${usd(c.cents)}</td></tr>${pendingFor ? `<tr>${pad}<td style="padding-left:0;font-weight:400" class="muted">Amount pending approval</td><td class="num muted" style="padding-right:0;font-weight:400">${usd(pendingFor.cents)}</td></tr>` : ''}</tfoot></table>${pendingFor ? `<p class="small muted" style="margin:0">Total due is what this invoice bills now. Lines pending approval stay for a later invoice once ${waitingLinks(ctx, pendingFor.deals)} ${pendingFor.deals.length === 1 ? 'is' : 'are'} approved.</p>` : ''}${c.cents > 0 ? `<a class="btn draft-pdf" href="/invoices/pdf?customer=${encodeURIComponent(name)}${keep}" target="_blank" rel="noopener">Download PDF (draft)</a>` : ''}</div>`;
  };
  const preview = plan.customers.map(previewOf).join('');

  let why = '';
  if (!ctx.admin) why = 'Only admins can create invoices.';
  else if (ctx.demo) why = 'Demo mode: connect Campfire to create invoices.';
  else if (!ctx.write) why = 'Writing to Campfire is off (REKINDLE_WRITE).';
  else if (!durable) why = 'Connect the database (DATABASE_URL) first, so Rekindle keeps a permanent record of what it has billed.';
  const setupNote = !ctx.productMissing ? ''
    : ctx.productValue
      ? `<div class="banner bad"><b>Invoice product isn't a number.</b> The invoice product is "${esc(ctx.productValue.slice(0, 60))}". Use the product's number (e.g. 699767), not its long ID.</div>`
      : '<div class="banner bad"><b>Invoice product not set.</b> Set it on <a href="/settings#workspace">Settings → Workspace setup</a>: the number of the Campfire product used on invoice lines. Its Invoice Credit Account should be 13190 Unbilled Receivable, so invoices clear the unbilled balance.</div>';
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}" style="white-space:pre-line">${esc(flash.text)}</div>` : '';

  return layout({
    active: 'invoices', title: 'Invoices', ctx, scripts: ['/static/queue.js', '/static/invoices.js'],
    body: `${flashHtml}${setupNote}<div class="head"><div><h1 class="title">Create invoices</h1><p class="sub">One invoice per billback customer, with the approved lines you pick. Click a customer to choose its lines; anything left off waits for a later invoice.</p></div>
${canCreate ? `<form id="create-form" method="post" action="/invoices/confirm" class="inline"><input type="hidden" name="lines" value="chosen">${filterInputs(f)}<label class="filter" style="min-width:160px"><span>Invoice date</span><input type="date" name="date" value="${esc(todayLocal())}" required></label><button class="btn primary" type="submit" id="stamp-selected" data-verb="Create">Create selected</button></form>` : `<button class="btn primary" type="button" disabled title="${esc(why)}">Create selected</button>`}</div>
${why && ctx.admin ? `<p class="sub" style="margin:0">${esc(why)}</p>` : ''}
${groupBar}${filterNote}
<div class="split"><div class="wide" style="display:flex;flex-direction:column;gap:16px"><div class="card">
<div class="selbar"><span>${plan.customers.length} customer${plan.customers.length === 1 ? '' : 's'} to invoice · ${usd(plan.totals.billedCents)}</span>${canCreate ? '<span id="sel-count" aria-live="polite"></span>' : ''}</div>
<div class="scroll"><table><thead><tr><th class="check">${canCreate ? '<input type="checkbox" id="select-all" aria-label="Select all customers ready to invoice">' : ''}</th><th>Customer</th><th>Deals</th><th>Lines</th><th class="num">Amount</th><th>Status</th></tr></thead>
<tbody>${rows || `<tr><td colspan="6" class="muted">${grp ? 'Nothing to invoice in this billing group.' : 'Nothing left to invoice.'}</td></tr>`}</tbody><tfoot><tr><td></td><td colspan="3">Total</td><td class="num" id="lines-total">${usd(plan.totals.billedCents)}</td><td></td></tr></tfoot></table></div></div>
</div>
${preview}</div>
${historyTable(ctx)}`,
  });
}

export function confirmInvoicesPage(ctx, chosen, date = null) {
  const total = chosen.reduce((s, c) => s + c.customer.cents, 0);
  const rows = chosen.map((c) => `<tr><td><b>${esc(c.customer.customer.name)}</b><input type="hidden" name="customer" value="${esc(c.customer.customer.name)}">${ctx.linesChosen ? c.customer.sources.map((x) => `<input type="hidden" name="line" value="${esc(lineKey(x.lineId, c.customer.customer.name))}">`).join('') : ''}</td>
<td>${c.customer.leftOff ? `${c.request.lines.length} of ${c.request.lines.length + c.customer.leftOff.count}` : c.request.lines.length}</td><td>${esc(c.request.invoice_date)}</td><td>${esc(c.request.due_date)}${c.terms ? `<div class="small muted">${esc(c.terms.name)}</div>` : ''}</td><td class="num">${usd(c.customer.cents)}</td>
<td>${c.problems.length ? `<span class="no" style="white-space:normal">${esc(c.problems.join(' '))}</span>` : pill('Ready', 'background:var(--good-tint);color:var(--good)')}${c.customer.leftOff ? `<div class="small muted" style="white-space:normal">Not picked: ${c.customer.leftOff.count} approved line${c.customer.leftOff.count === 1 ? '' : 's'} · ${usd(c.customer.leftOff.cents)}, kept for a later invoice</div>` : ''}${ctx.waiting?.get(c.customer.customer.name) ? `<div class="small muted" style="white-space:normal">Left off (waiting for approval): ${usd(ctx.waiting.get(c.customer.customer.name).cents)} · ${waitingLinks(ctx, ctx.waiting.get(c.customer.customer.name).deals)}</div>` : ''}</td></tr>`).join('');
  const unapproved = chosen.filter((c) => ctx.waiting?.get(c.customer.customer.name)).length;
  const blocked = chosen.some((c) => c.problems.length);
  return layout({
    active: 'invoices', title: 'Confirm invoices', ctx,
    body: `<div><span class="small muted">Invoices › Confirm</span><h1 style="margin-top:6px">Create ${chosen.length} invoice${chosen.length === 1 ? '' : 's'} · ${usd(total)}</h1>
<p class="sub">This creates real invoices in Campfire, attaches each PDF, and marks the source bill lines Billed. It can't be undone from Rekindle; a mistake is fixed by voiding the invoice in Campfire.</p></div>
${unapproved ? `<div class="banner demo">Only approved lines are invoiced. ${unapproved === 1 ? 'One customer also has' : `${unapproved} customers also have`} lines not approved yet; those are left off and stay for a later invoice.</div>` : ''}
${date && date < todayLocal() ? `<div class="banner demo"><b>Backdated to ${esc(date)}.</b> The invoices post in that period; make sure it isn't locked in Campfire.</div>` : ''}
<form method="post" action="/invoices/create" class="card">${ctx.linesChosen ? '<input type="hidden" name="lines" value="chosen">' : ''}${date ? `<input type="hidden" name="date" value="${esc(date)}">` : ''}${filterInputs(ctx.invoiceFilter)}<div class="scroll"><table><thead><tr><th>Customer</th><th>Invoice lines</th><th>Invoice date</th><th>Due date</th><th class="num">Amount</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
<div class="pad" style="flex-direction:row;gap:8px">${blocked ? '<span class="no">Fix the problems above first.</span>' : `<button class="btn primary" type="submit" name="confirm" value="yes">Create ${chosen.length} invoice${chosen.length === 1 ? '' : 's'} in Campfire</button>`}<a class="btn" href="/invoices${invoiceFilterQuery(ctx.invoiceFilter) ? `?${invoiceFilterQuery(ctx.invoiceFilter)}` : ''}">Cancel</a></div></form>`,
  });
}

export function loginPage(error, { google = false, campfire = false, token = true, embed = false } = {}) {
  if (embed) {
    // Inside Campfire. Campfire's and Google's sign-in pages won't open in a
    // frame, so: the access token here, or sign in in a new tab and reload.
    return `<!doctype html><html lang="en" class="embedded"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rekindle · Sign in</title><style>${CSS}</style></head>
<body><div class="panel" style="max-width:420px">${error ? `<div class="banner bad">${esc(error)}</div>` : ''}<div style="display:flex;align-items:center;gap:8px">${FLAME}<b>Rekindle</b></div>
<p class="sub" style="margin:0">Campfire didn't sign you in to Rekindle automatically.</p>
${token ? `<form method="post" action="/login" style="display:flex;flex-direction:column;gap:8px"><label for="token" class="small muted">Access token (admins)</label>
<input id="token" name="token" type="password" autocomplete="current-password" required style="min-height:36px;padding:0 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit">
<button class="btn primary" type="submit">Sign in with token</button></form>` : ''}
<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="/login" target="_blank" rel="noopener">Sign in in a new tab</a><a class="btn" href="">Reload</a></div>
<p class="small muted" style="margin:0">After signing in in a new tab, press Reload. If it still asks, your browser is blocking Rekindle's sign-in inside Campfire; use the token here instead.</p></div></body></html>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><title>Rekindle · Sign in</title><style>${CSS}</style></head>
<body><main style="max-width:420px;margin:12vh auto"><div class="card pad" style="gap:16px;padding:28px">${FLAME}<h1>Rekindle</h1>
${error ? `<div class="banner bad">${esc(error)}</div>` : ''}
${campfire ? '<a class="btn primary" href="/auth/campfire">Sign in with Campfire</a>' : ''}
${google ? `<a class="btn${campfire ? '' : ' primary'}" href="/auth/google">Sign in with Google</a>` : ''}
${(google || campfire) && token ? '<p class="sub" style="margin:0;text-align:center">or, for admins</p>' : ''}
${token ? `<form method="post" action="/login" style="display:flex;flex-direction:column;gap:10px"><label for="token" class="small muted">Access token</label>
<input id="token" name="token" type="password" autocomplete="current-password" required style="min-height:44px;padding:0 12px;border:1px solid var(--field-line);border-radius:8px;font:inherit">
<button class="btn${google || campfire ? '' : ' primary'}" type="submit">Sign in with token</button></form>
<p class="sub" style="margin:0">The token is <code>REKINDLE_ADMIN_TOKEN</code> in the Render service's Environment tab.</p>` : ''}</div></main></body></html>`;
}

const atET = (v) => (v ? new Date(v).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET' : '—');
const workspaceName = (w) => (w == null ? null : typeof w === 'object' ? w.name || w.title || w.id || JSON.stringify(w) : String(w));

export function settingsPage(ctx, flash = null) {
  const st = ctx.settings;
  const c = st.connection;
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}">${esc(flash.text)}</div>` : '';
  const row = (k, v) => `<tr><th style="width:200px">${k}</th><td>${v}</td></tr>`;
  let status;
  if (!st.appConfigured) {
    status = `<div class="banner bad"><b>The Campfire app isn't set up in Rekindle.</b> Add <code>CAMPFIRE_CLIENT_ID</code> and <code>CAMPFIRE_CLIENT_SECRET</code> on Render (Environment), from the app under Settings → Apps in Campfire.</div>`;
  } else if (c) {
    status = `<div class="banner good"><b>Connected to Campfire</b>${workspaceName(c.workspace) ? ` · ${esc(workspaceName(c.workspace))}` : ''}. Rekindle reads bills and creates invoices with this connection${st.apiKey ? (st.fallbacks?.length ? '; some calls still need the API key (below)' : '; once this has worked for a while with nothing listed under "Still using the API key", the API key on Render can be deleted') : ''}.</div>`;
  } else {
    status = `<div class="banner ${st.apiKey ? 'demo' : 'bad'}"><b>Not connected.</b> ${st.apiKey ? 'Rekindle is using the API key on Render for now.' : 'Rekindle is showing demo data.'} Connect to use the Rekindle app in Campfire instead.</div>`;
  }
  const actions = !st.appConfigured ? '' : ctx.admin
    ? `<div class="pad" style="flex-direction:row;gap:8px;align-items:center"><a class="btn primary" href="/connect/campfire">${c ? 'Reconnect Campfire' : 'Connect Campfire'}</a>${c ? '<form method="post" action="/connect/campfire/disconnect"><button class="btn" type="submit">Disconnect</button></form>' : ''}<span class="small muted">Campfire asks you to approve Rekindle's access and pick the workspace.</span></div>`
    : '<div class="pad"><span class="small muted">Only admins can connect or disconnect Campfire.</span></div>';
  const details = c ? `<div class="scroll"><table><tbody>
${row('Workspace', esc(workspaceName(c.workspace) || 'not reported by Campfire'))}
${row('Connected by', esc(c.connectedBy))}
${row('Connected', esc(atET(c.connectedAt)))}
${row('Access', esc(c.scope || 'not reported by Campfire'))}
${row('Current token expires', `${esc(atET(c.expiresAt))}${c.refreshable ? ' · renewed automatically' : ' · <span class="no">no refresh token: reconnect when it expires</span>'}`)}
</tbody></table></div>` : '';
  const ep = st.endpoints;
  const tech = !st.appConfigured ? '' : `<details class="card pad"><summary><b>Technical details</b></summary><div class="scroll"><table><tbody>
${row('Redirect URI', '<code>/auth/campfire/callback</code> on this site')}
${row('Connect URL', '<code>/connect/campfire</code>')}
${row('Manage URL', '<code>/campfire/manage</code>')}
${row('Scopes requested', st.scopesWanted ? esc(st.scopesWanted) : "the app's allowed scopes (set <code>CAMPFIRE_OAUTH_SCOPES</code> to narrow them)")}
${ep?.error ? row('Endpoints', `<span class="no">${esc(ep.error)}</span>`) : ep ? `${row('Authorize', `<code>${esc(ep.authorize)}</code>`)}${row('Token', `<code>${esc(ep.token)}</code>`)}${row('Found via', esc(ep.from))}${ep.scopes ? row('Scopes Campfire offers', esc(ep.scopes.join(' '))) : ''}` : ''}
</tbody></table></div></details>`;
  return layout({
    active: 'settings', title: 'Settings', ctx,
    body: `${flashHtml}<div class="head"><div><h1 class="title">Settings</h1><p class="sub">How Rekindle connects to Campfire, and this workspace's setup.</p></div></div>
${ctx.user?.campfireUserId != null ? `<div class="banner ${ctx.admin ? 'good' : 'demo'}">Signed in from Campfire as user <b>${esc(ctx.user.campfireUserId)}</b>${ctx.user.workspace != null ? ` in workspace <b>${esc(ctx.user.workspace)}</b>` : ''}. ${String(ctx.user.email || '').startsWith('campfire-user-') ? 'Not linked to a Rekindle email yet: use <b>Link my account</b>, or an admin can add it in <code>REKINDLE_CAMPFIRE_USERS</code>.' : `Linked to <b>${esc(ctx.user.email)}</b>.`} ${ctx.admin ? 'You are an admin.' : ''}${ctx.user.workspace != null ? ` To accept only this workspace, set <code>REKINDLE_CAMPFIRE_WORKSPACES</code> to <code>${esc(ctx.user.workspace)}</code>.` : ''}</div>` : ''}
${ctx.loadError ? `<div class="banner bad">Couldn't read Campfire just now: ${esc(ctx.loadError)}</div>` : ''}
<div class="card"><div class="pad"><h2 style="margin:0">Campfire connection</h2>${status}</div>${details}${actions}</div>
${st.fallbacks?.length ? `<div class="card"><div class="pad"><h2 style="margin:0">Still using the API key</h2><p class="sub" style="margin:0">Campfire refused the app these calls, so Rekindle made them with <code>CAMPFIRE_API_KEY</code>. Give the Rekindle app the matching permission in Campfire (Settings → Apps), reconnect, and keep the API key until this list stays empty.</p></div><div class="scroll"><table><thead><tr><th>Call</th><th class="num">Times</th><th>Last</th></tr></thead><tbody>${st.fallbacks.map((f) => `<tr><td><code>${esc(f.path)}</code></td><td class="num">${f.count}</td><td>${esc(atET(f.last))}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
${ctx.admin && ctx.workspace ? workspaceCard(ctx.workspace) : ''}
${ctx.admin && ctx.admins ? adminsCard(ctx.admins, ctx.user) : ''}
${ctx.admin ? apiKeysCard(ctx.apiKeys || [], ctx.mcpUrl) : ''}
${ctx.admin && ctx.reclassSetup ? reclassAccountsCard(ctx.reclassSetup) : ''}
${ctx.admin ? linkedPeople(ctx.links || []) : ''}
${tech}`,
  });
}

function adminsCard(admins, me) {
  const mine = String(me?.email || '').toLowerCase();
  const fromEnv = new Set(admins.env);
  const rows = [
    ...admins.settings.filter((a) => !fromEnv.has(a.email)).map((a) => `<tr><td>${esc(a.email)}</td><td class="muted">Added by ${esc(a.added_by)} · ${esc(atET(a.added_at))}</td><td>${a.email === mine ? '<span class="small muted">You</span>' : `<form method="post" action="/admins/remove"><input type="hidden" name="email" value="${esc(a.email)}"><button class="btn sm" type="submit">Remove</button></form>`}</td></tr>`),
    ...admins.env.map((e) => `<tr><td>${esc(e)}</td><td class="muted">Set on Render (REKINDLE_ADMINS)</td><td><span class="small muted">Change on Render</span></td></tr>`),
  ].join('');
  return `<div class="card"><div class="pad"><h2 style="margin:0">Admins</h2><p class="sub" style="margin:0">Admins set up deals, create invoices, connect Campfire and manage people. Anyone signed in with the access token is also an admin.</p></div>
<div class="scroll"><table><thead><tr><th>Email</th><th>How</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="muted">No admins by email yet.</td></tr>'}</tbody></table></div>
<form method="post" action="/admins/add" class="pad" style="flex-direction:row;flex-wrap:wrap;gap:8px;align-items:flex-end"><label class="filter grow"><span>Add an admin by email</span><input name="email" type="email" required placeholder="name@firm.com"></label><button class="btn primary" type="submit">Add admin</button></form></div>`;
}

function linkedPeople(links) {
  const rows = links.map((l) => `<tr><td>${esc(l.email)}</td><td>${esc(l.campfire_user_id)}</td><td>${esc(l.workspace ?? '')}</td><td>${esc(atET(l.linked_at))}</td><td><form method="post" action="/link/remove"><input type="hidden" name="campfire_user" value="${esc(l.campfire_user_id)}"><button class="btn sm" type="submit">Unlink</button></form></td></tr>`).join('');
  return `<div class="card"><div class="pad"><h2 style="margin:0">People linked from Campfire</h2><p class="sub" style="margin:0">Each person links once with <b>Link my account</b> inside Campfire. Their admin rights and deal approvals then follow them there.</p></div>
${links.length ? `<div class="scroll"><table><thead><tr><th>Email</th><th>Campfire user</th><th>Workspace</th><th>Linked</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="pad"><span class="small muted">No one yet.</span></div>'}</div>`;
}

export function linkPage({ state, email, link, error, loginOpts = {} }) {
  const body = {
    signin: `<p class="sub" style="margin:0">Sign in to link your Campfire account to your Rekindle email. You only do this once.</p>
${loginOpts.campfire ? '<a class="btn primary" href="/auth/campfire">Sign in with Campfire</a>' : ''}${loginOpts.google ? `<a class="btn${loginOpts.campfire ? '' : ' primary'}" href="/auth/google">Sign in with Google</a>` : ''}
${!loginOpts.campfire && !loginOpts.google ? '<div class="banner bad">No sign-in with an email is set up, so this can\'t be linked here. Ask an admin to add you in <code>REKINDLE_CAMPFIRE_USERS</code>.</div>' : ''}`,
    assign: `<p class="sub" style="margin:0">You're signed in as an admin with the access token. Enter the email Campfire user <b>${esc(link?.campfireUserId)}</b> should be in Rekindle (their admin rights and deal approvals follow it).</p>
${error ? `<div class="banner bad">${esc(error)}</div>` : ''}<form method="post" action="/link/assign" style="display:flex;flex-direction:column;gap:10px"><label for="email" class="small muted">Email</label><input id="email" name="email" type="email" required autocomplete="email" style="min-height:44px;padding:0 12px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)"><button class="btn primary" type="submit">Link</button></form>`,
    done: `<div class="banner good">Linked to <b>${esc(email || '')}</b>.</div><p class="sub" style="margin:0">Go back to Campfire and press Reload in Rekindle. You can close this tab.</p>`,
    expired: '<div class="banner bad">This link has expired or isn\'t valid.</div><p class="sub" style="margin:0">Go back to Rekindle in Campfire and press <b>Link my account</b> again. Links last 10 minutes.</p>',
    workspace: '<div class="banner bad">This Campfire workspace isn\'t one Rekindle serves.</div>',
  }[state];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><title>Rekindle · Link your account</title><style>${CSS}</style></head>
<body><main style="max-width:440px;margin:12vh auto"><div class="card pad" style="gap:16px;padding:28px">${FLAME}<h1>Link your account</h1>${body}</div></main></body></html>`;
}

// ---- Panels inside Campfire's bill and invoice pages
const cfStatus = (line, config) => (line.tags || []).find((t) => t.group === config.tagGroups.billbackStatus && !t.is_deleted)?.name || '—';
const dealOf = (line, config) => (line.tags || []).find((t) => t.group === config.tagGroups.deals && !t.is_deleted)?.name || null;

export function panelPage(p) {
  const open = (href, label, primary = false) => `<a class="btn${primary ? ' primary' : ''}" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;
  let body;
  if (p.error) {
    body = `<div class="banner bad">Rekindle couldn't load this: ${esc(p.error)}</div>`;
  } else if (p.kind === 'bill') {
    if (p.missing) {
      body = '<p class="sub" style="margin:0">Rekindle can\'t find this bill.</p>';
    } else if (!p.lines.length) {
      body = `<p class="sub" style="margin:0">No lines on ${esc(p.config.unbilledAccountNumber)} Unbilled Receivable, so nothing to bill back.</p>`;
    } else {
      const rows = p.lines.map(({ line, plan }) => {
        const inv = p.invoices.filter((i) => i.line_id === line.id);
        let billed;
        if (plan?.exception) billed = `<span class="no">${esc(plan.exception)}</span>`;
        else if (plan?.billingType === 'Expense') billed = '<span class="muted">Not billed back</span>';
        else if (plan?.billTo?.length) billed = plan.billTo.map((b) => `${esc(b.customer.name)}${b.percent < 100 ? ` ${fmtPct(b.percent)}%` : ''}${b.expensed ? ' (expensed)' : ''}`).join('<br>');
        else billed = '<span class="muted">—</span>';
        const rc = (p.reclasses || []).find((r) => r.line_id === line.id);
        const invoices = rc ? `Reclassed · JE ${rc.je_number ? cfLink('je', rc.campfire_je_id, rc.je_number, true) : 'posting…'}` : inv.length
          ? inv.map((i) => `${i.invoice_number ? cfLink('invoice', i.campfire_invoice_id, i.invoice_number, true) : 'creating…'} <span class="muted">${esc(i.customer_name || '')}</span>`).join('<br>')
          : '<span class="muted">Not invoiced</span>';
        return `<tr><td>${esc(line.description || '')}<div class="muted">${esc(dealOf(line, p.config) || 'No deal')}${plan?.billingType ? ` · ${pill(plan.billingType, TYPE_STYLE[plan.billingType] || '')}` : ''}</div></td>
<td class="num">${usd(Math.round(Number(line.amount) * 100))}</td><td>${esc(cfStatus(line, p.config))}</td><td>${billed}</td><td>${invoices}</td></tr>`;
      }).join('');
      body = `<div class="scroll"><table><thead><tr><th>Line</th><th class="num">Amount</th><th>Billback status</th><th>Billed to</th><th>Invoice / reclass</th></tr></thead><tbody>${rows}</tbody></table></div>
<div style="display:flex;gap:8px;flex-wrap:wrap">${open(`/?bill=${encodeURIComponent(p.bill.bill_number || '')}`, 'Open in Rekindle', true)}${open('/approvals', 'Approvals')}</div>`;
    }
  } else if (!p.run) {
    body = '<p class="sub" style="margin:0">Rekindle didn\'t create this invoice, so there are no billback details for it.</p>';
  } else {
    const r = p.run;
    const lines = new Map((r.payload?.pdfInput?.plan?.lines || []).map((l) => [l.lineId, l]));
    const rows = p.items.map((i) => {
      const l = lines.get(i.line_id) || {};
      return `<tr><td>${esc(l.billNumber || i.bill_id)}</td><td>${esc(l.dealsTag || '')}</td><td>${esc(l.rechargeCategory || '')}</td><td>${esc(l.description || '')}</td><td class="num">${i.percent < 100 ? `${fmtPct(i.percent)}% · ` : ''}${usd(i.cents)}</td></tr>`;
    }).join('');
    const flash = p.flash ? `<div class="banner ${p.flash === 'yes' ? 'good' : 'bad'}">${p.flash === 'yes' ? 'Tags and departments applied to this invoice\'s lines.' : 'Tags weren\'t applied; see the note below.'}</div>` : '';
    const retag = p.admin && p.write && r.campfire_invoice_id
      ? `<form method="post" action="/invoices/retag" style="display:inline"><input type="hidden" name="run" value="${esc(r.id)}"><input type="hidden" name="back" value="${esc(p.back)}"><button class="btn" type="submit">Re-apply tags</button></form>` : '';
    body = `${flash}<div><b>${esc(r.customer_name)}</b> · ${usd(r.total_cents)} · Rekindle ref <code>${esc(r.ref)}</code> · ${esc(r.status)}</div>
${r.error ? `<div class="banner bad">${esc(r.error)}</div>` : ''}
<div class="scroll"><table><thead><tr><th>Bill</th><th>Deal</th><th>Category</th><th>Description</th><th class="num">Billed</th></tr></thead><tbody>${rows}</tbody></table></div>
<div style="display:flex;gap:8px;flex-wrap:wrap">${r.has_pdf !== false && r.pdf !== null ? open(`/invoices/run/${r.id}/pdf`, 'Rekindle PDF', true) : ''}${retag}${open('/invoices', 'Open in Rekindle')}</div>`;
  }
  return `<!doctype html><html lang="en" class="embedded"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rekindle</title><style>${CSS}</style></head>
<body><div class="panel">${p.demo ? '<div class="banner demo">Demo data</div>' : ''}${linkBanner(p)}${body}</div></body></html>`;
}

// ---- Reclass: Expense lines moved off the unbilled account
const RECLASS_STATUS = {
  creating: ['Posting…', 'background:var(--warn-tint);color:var(--warn)'],
  created: ['Posted · lines not marked', 'background:var(--warn-tint);color:var(--warn)'],
  complete: ['Complete', 'background:var(--good-tint);color:var(--good)'],
  failed: ['Not posted', 'background:var(--bad-tint);color:var(--bad)'],
  unknown: ['Check Campfire', 'background:var(--bad-tint);color:var(--bad)'],
};

function reclassHistory(ctx) {
  const runs = ctx.reclass?.runs || [];
  if (!runs.length) return '';
  const rows = runs.map((r) => {
    const [label, style] = RECLASS_STATUS[r.status] || [r.status, ''];
    const actions = [];
    if (ctx.admin && r.status === 'created') actions.push(`<form method="post" action="/reclass/retry"><input type="hidden" name="run" value="${esc(r.id)}"><button class="btn sm" type="submit">Retry</button></form>`);
    if (ctx.admin && r.status === 'unknown') {
      actions.push(`<form class="inline" method="post" action="/reclass/resolve"><input type="hidden" name="run" value="${esc(r.id)}">
<label class="filter" style="min-width:120px"><span>Campfire journal entry ID</span><input name="campfire_id" inputmode="numeric" pattern="[0-9]*" placeholder="if it was posted"></label>
<button class="btn sm" type="submit" name="outcome" value="found">It was posted</button>
<button class="btn sm" type="submit" name="outcome" value="not_created">It wasn't posted</button></form>`);
    }
    return `<tr><td>${esc(atET(r.created_at))}</td><td>${esc(r.je_date)}<div class="small muted">${esc(r.ref)}</div></td><td>${r.je_number ? cfLink('je', r.campfire_je_id, r.je_number, ctx.embed) : '—'}</td><td>${esc(r.line_count)}</td><td class="num">${usd(r.total_cents)}</td>
<td>${pill(label, style)}${r.error ? `<div class="small no" style="white-space:normal;max-width:360px;margin-top:4px">${esc(r.error)}</div>` : ''}</td>
<td style="white-space:normal"><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end">${actions.join('')}</div></td></tr>`;
  }).join('');
  return `<div class="card"><div class="cardhead"><h2>Reclass history</h2><span class="small muted">Newest first</span></div>
<div class="scroll"><table><thead><tr><th>When</th><th>JE date</th><th>Journal entry</th><th>Lines</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

// What Reclass moves for a line: all of an Expense line, or the shares
// allocated to customers marked Expensed (e.g. the management company).
const reclassAmount = (l) => (l.billingType === 'Expense' ? l.amountCents : (l.reclassCents ?? 0));
const shareNote = (l) => {
  if (l.billingType === 'Expense' || l.wholeExpense) return '';
  const shares = (l.billTo || []).filter((b) => b.expensed);
  return shares.length ? `<div class="small muted">${shares.map((b) => `${esc(fmtPct(b.percent))}% for ${esc(b.customer.name)}`).join(' · ')} of ${usd(l.amountCents)}</div>` : '';
};

export function reclassPage(ctx, flash = null) {
  const { waiting = [], accounts = new Map() } = ctx.reclass || {};
  const durable = ctx.storeKind === 'postgres' || process.env.REKINDLE_ALLOW_MEMORY_STORE === 'true';
  const canPost = ctx.admin && ctx.write && !ctx.demo && durable;
  const total = waiting.reduce((t, l) => t + reclassAmount(l), 0);
  const problemOf = (l) => {
    if (!l.rechargeCategoryId) return 'No Recharge Category tag on the line';
    if (!accounts.get(Number(l.rechargeCategoryId))) return `No expense account for ${l.rechargeCategory}`;
    return null;
  };
  const rows = waiting.map((l) => {
    const problem = problemOf(l);
    const acct = accounts.get(Number(l.rechargeCategoryId));
    const box = canPost && !problem
      ? `<input type="checkbox" class="pick" name="line" value="${esc(l.lineId)}" form="reclass-form" aria-label="Select line ${esc(l.lineId)}">`
      : '<input type="checkbox" disabled aria-label="Can\'t be reclassed yet">';
    const to = problem ? `<span class="no">${esc(problem)}</span>${ctx.admin ? ' <a href="/settings#reclass-accounts">Set</a>' : ''}` : esc(acct.account_label || `Account ${acct.account_id}`);
    return `<tr><td class="check">${box}</td><td>${sourceLink(l, Boolean(ctx.embed))}<div class="small muted">${esc(l.vendorName || '')}</div></td><td class="wrap">${esc(l.description || '')}</td><td>${esc(l.dealsTag || '')}</td><td>${esc(l.rechargeCategory || '—')}</td>
<td class="wrap">${to}</td><td>${pill(l.status, l.status === 'To be expensed' ? 'background:var(--warn-tint);color:var(--warn)' : 'background:var(--hover);color:var(--nav-ink)')}</td><td class="num">${usd(reclassAmount(l))}${shareNote(l)}</td></tr>`;
  }).join('');
  let why = '';
  if (!ctx.admin) why = 'Only admins can post reclass entries.';
  else if (ctx.demo) why = 'Demo mode: connect Campfire to post reclasses.';
  else if (!ctx.write) why = 'Writing to Campfire is off (REKINDLE_WRITE).';
  else if (!durable) why = 'Connect the database (DATABASE_URL) first.';
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}" style="white-space:pre-line">${esc(flash.text)}</div>` : '';
  return layout({
    active: 'reclass', title: 'Reclass', ctx, scripts: ['/static/queue.js'],
    body: `${flashHtml}<div class="head"><div><h1 class="title">Reclass</h1><p class="sub">Deal expenses that won't be billed back, moved off unbilled receivable.</p></div>
${canPost ? `<form id="reclass-form" method="post" action="/reclass/confirm" class="inline"><label class="filter" style="min-width:160px"><span>Journal entry date</span><input type="date" name="date" value="${esc(todayLocal())}" required></label><button class="btn primary" type="submit" id="stamp-selected" data-verb="Reclass">Reclass selected</button></form>` : `<button class="btn primary" type="button" disabled title="${esc(why)}">Reclass selected</button>`}</div>
${why && ctx.admin ? `<p class="sub" style="margin:0">${esc(why)}</p>` : ''}
<div class="card"><div class="selbar"><span>${waiting.length} line${waiting.length === 1 ? '' : 's'} waiting · ${usd(total)}</span>${canPost ? '<span id="sel-count" aria-live="polite"></span>' : ''}</div>
<div class="scroll"><table><thead><tr><th class="check">${canPost ? '<input type="checkbox" id="select-all" aria-label="Select all lines ready to reclass">' : ''}</th><th>Bill</th><th>Description</th><th>Deal</th><th>Category</th><th>Debit account</th><th>Status</th><th class="num">Amount</th></tr></thead>
<tbody>${rows || '<tr><td colspan="8" class="muted">No Expense lines waiting.</td></tr>'}</tbody>${waiting.length ? `<tfoot><tr><td></td><td colspan="6">Total</td><td class="num">${usd(total)}</td></tr></tfoot>` : ''}</table></div></div>
<p class="sub" style="margin:0">Each selected line becomes a debit to its category's expense account and a credit to the unbilled account, with the line's deal, department and tags, in one journal entry. The lines are then marked Expensed.</p>
${reclassHistory(ctx)}`,
  });
}
const todayLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export function confirmReclassPage(ctx, { lines, date, preview }) {
  const total = lines.reduce((t, l) => t + reclassAmount(l), 0);
  const problems = preview.problems || [];
  const byAccount = new Map();
  for (const r of preview.runs || []) for (const l of r.run.payload.lines) byAccount.set(l.account, (byAccount.get(l.account) || 0) + l.cents);
  const rows = [...byAccount.entries()].map(([acct, cents]) => `<tr><td>Dr ${esc(acct)}</td><td class="num">${usd(cents)}</td><td></td></tr>`).join('')
    + `<tr><td>Cr unbilled receivable (each line's account)</td><td></td><td class="num">${usd(total)}</td></tr>`;
  const hidden = lines.map((l) => `<input type="hidden" name="line" value="${esc(l.lineId)}">`).join('');
  return layout({
    active: 'reclass', title: 'Confirm reclass', ctx,
    body: `<div><span class="small muted">Reclass › Confirm</span><h1 style="margin-top:6px">Reclass ${lines.length} line${lines.length === 1 ? '' : 's'} · ${usd(total)}</h1>
<p class="sub">This posts a real journal entry in Campfire dated ${esc(date)}${(preview.runs || []).length > 1 ? ` (one per entity: ${preview.runs.length})` : ''} and marks the lines Expensed (a line also billed to other customers becomes Billed once those shares are invoiced). A mistake is fixed by reversing the entry in Campfire.</p></div>
${problems.length ? `<div class="banner bad">${problems.map(esc).join('<br>')}</div>` : ''}
<div class="card"><div class="scroll"><table><thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${rows}</tbody></table></div>
<form method="post" action="/reclass/create" class="pad" style="flex-direction:row;gap:8px">${hidden}<input type="hidden" name="date" value="${esc(date)}">
${problems.length ? '<span class="no">Fix the problems above first.</span>' : `<button class="btn primary" type="submit" name="confirm" value="yes">Post reclass in Campfire</button>`}<a class="btn" href="/reclass">Cancel</a></form></div>`,
  });
}

function reclassAccountsCard(setup) {
  const { categories = [], accounts, accountsError, saved = new Map(), suggestions = new Map() } = setup;
  const unsetWithGuess = categories.filter((c) => !saved.get(Number(c.id)) && suggestions.get(Number(c.id))).length;
  const rows = categories.map((c) => {
    const cur = saved.get(Number(c.id));
    const guess = !cur && suggestions.get(Number(c.id));
    const choice = accounts
      ? `<select name="account" required style="min-height:36px;max-width:320px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)"><option value="">Choose an expense account</option>${accounts.map((a) => `<option value="${esc(`${a.id}|${a.label}`)}"${(cur && Number(cur.account_id) === Number(a.id)) || (guess && Number(guess.id) === Number(a.id)) ? ' selected' : ''}>${esc(a.label)}</option>`).join('')}</select>`
      : `<input name="account" required inputmode="numeric" placeholder="Campfire account ID" value="${esc(cur ? `${cur.account_id}${cur.account_label ? `|${cur.account_label}` : ''}` : '')}" style="min-height:36px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)">`;
    return `<tr><td><b>${esc(c.name)}</b></td><td>${cur ? esc(cur.account_label || `Account ${cur.account_id}`) : `<span class="no">Not set</span>${guess ? `<div class="small muted">Suggested: ${esc(guess.label)}</div>` : ''}`}</td>
<td><form method="post" action="/settings/reclass-account" class="inline"><input type="hidden" name="category" value="${esc(c.id)}"><input type="hidden" name="category_name" value="${esc(c.name)}">${choice}<button class="btn sm" type="submit">Save</button></form></td></tr>`;
  }).join('');
  return `<div class="card" id="reclass-accounts"><div class="pad"><h2 style="margin:0">Reclass accounts</h2><p class="sub" style="margin:0">Where each Recharge Category's expenses go when a deal cost isn't billed back. The reclass entry debits this account and credits unbilled receivable.</p>
${accountsError ? `<div class="banner bad">Couldn't list expense accounts from Campfire (${esc(accountsError)}). Enter the account's Campfire ID instead.</div>` : ''}
${unsetWithGuess ? `<form method="post" action="/settings/reclass-accounts/fill" class="inline"><button class="btn primary" type="submit">Fill by name (${unsetWithGuess})</button><span class="small muted">Sets each unset category to the expense account tagged with it or named the same. Review after.</span></form>` : ''}</div>
${rows ? `<div class="scroll"><table><thead><tr><th>Recharge category</th><th>Expense account</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="pad"><span class="small muted">No Recharge Category tags found.</span></div>'}</div>`;
}

// ---- New deal
export function newDealPage(ctx, { canCreate, form = {}, errors = [] }) {
  const customers = ctx.config.billbackCustomers || [];
  const type = form.billingType || '';
  const typeOptions = ['Deal', 'Fund', 'Allocation', 'Expense'].map((t) => `<option value="${t}"${t === type ? ' selected' : ''}>${t}</option>`).join('');
  const cust = form.customer || '';
  const custOptions = `<option value="">Choose…</option><option value="new"${cust === 'new' ? ' selected' : ''}>New company…</option>${customers.map((c) => `<option value="${esc(c.billbackTagId)}"${String(c.billbackTagId) === cust ? ' selected' : ''}>${esc(c.name)}${c.customerId ? '' : ' (not linked to a customer)'}</option>`).join('')}`;
  const field = 'min-height:40px;padding:0 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  return layout({
    active: 'deals', title: 'New deal', ctx, scripts: ['/static/newdeal.js'],
    body: `<div><span class="small muted"><a href="/deals">Deals &amp; Allocations</a> › New deal</span><h1 class="title" style="margin-top:6px">New deal</h1><p class="sub">Creates the deal in Campfire and sets it up here, in one step.</p></div>
${errors.length ? `<div class="banner bad">${errors.map(esc).join('<br>')}</div>` : ''}
${canCreate ? '' : '<div class="banner demo">Creating deals needs a live Campfire connection with writing on (REKINDLE_WRITE).</div>'}
<form class="card pad newdeal" method="post" action="/deals/create" style="gap:16px;max-width:720px">
<label class="filter" style="flex:none;width:100%"><span>Deal name</span><input name="name" required maxlength="250" value="${esc(form.name || '')}" placeholder="e.g. Project Atlas" style="${field}"></label>
<label class="filter" style="flex:none;width:100%"><span>Billing type</span><select name="billingType" required style="${field}">${type ? '' : '<option value="" selected>Choose…</option>'}${typeOptions}</select></label>
<p class="sub" style="margin:0"><b>Deal</b>: the company itself reimburses. <b>Fund</b>: a fund pays (e.g. a deal in diligence). <b>Allocation</b>: split across owners, which you add next. <b>Expense</b>: not billed back.</p>
<div id="nd-billed-to" style="display:flex;flex-direction:column;gap:12px">
<label class="filter" style="flex:none;width:100%"><span>Billed to</span><select name="customer" style="${field}">${custOptions}</select></label>
<div id="nd-new-company" class="card pad" style="gap:12px;background:var(--soft);flex:none"><b>New company</b><span class="small muted">Rekindle creates the customer in Campfire, on Net 30 terms, and its Billback Customer tag, linked together.</span>
<label class="filter" style="flex:none;width:100%"><span>Company name</span><input name="companyName" value="${esc(form.companyName || '')}" maxlength="250" style="${field}"></label>
<label class="filter" style="flex:none;width:100%"><span>Billing email (optional)</span><input name="companyEmail" type="email" value="${esc(form.companyEmail || '')}" style="${field}"></label></div></div>
<label class="filter" style="flex:none;width:100%"><span>Approver email (optional)</span><input name="approver" type="email" value="${esc(form.approver || '')}" placeholder="Who approves this deal's billbacks" style="${field}"></label>
<div style="display:flex;gap:8px">${canCreate ? '<button class="btn primary" type="submit">Create deal</button>' : '<button class="btn primary" type="button" disabled>Create deal</button>'}<a class="btn" href="/deals">Cancel</a></div></form>`,
  });
}

// ---- Allocation splits over time
const dayAfterISO = (d) => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
const dayBeforeISO = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
// The periods a deal's owners define: each with its dates and the owners in force.
export function splitPeriods(owners) {
  const points = [...new Set(['', ...owners.map((o) => o.start).filter(Boolean), ...owners.map((o) => o.end).filter(Boolean).map(dayAfterISO)])].sort();
  const periods = [];
  points.forEach((p, i) => {
    const next = points[i + 1];
    const on = p || '0000-01-01';
    const rows = owners.filter((o) => (!o.start || o.start <= on) && (!o.end || o.end >= on));
    if (!rows.length) return;
    const total = Math.round(rows.reduce((t, o) => t + Number(o.percent), 0) * 10000) / 10000;
    periods.push({ from: p || null, to: next ? dayBeforeISO(next) : null, rows, total });
  });
  return periods;
}

function splitsCard(owners) {
  const periods = splitPeriods(owners);
  if (!periods.length) return '';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const items = periods.map((p) => {
    const now = (!p.from || p.from <= today) && (!p.to || p.to >= today);
    const when = `${p.from ? `From ${esc(p.from)}` : 'From the start'}${p.to ? ` to ${esc(p.to)}` : ' onwards'}`;
    const ok = Math.abs(p.total - 100) < 1e-6;
    return `<div class="card pad" style="gap:8px;${now ? 'border-color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)' : ''}"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${when}</b>${now ? pill('In force today', 'background:var(--accent-tint);color:var(--accent-dark)') : ''}${ok ? pill('100%', 'background:var(--good-tint);color:var(--good)') : pill(`${fmtPct(p.total)}% · must be 100%`, 'background:var(--bad-tint);color:var(--bad)')}</div>
<div class="small">${p.rows.map((o) => `${esc(o.customer?.name ?? '?')} <b>${esc(fmtPct(o.percent))}%</b>${o.amount !== null && o.amount !== undefined ? ` <span class="muted">(${esc(fmtAmount(o.amount))})</span>` : ''}`).join(' · ')}</div></div>`;
  }).join('');
  return `<div style="display:flex;flex-direction:column;gap:8px"><h2 style="margin:0">Splits over time</h2><p class="sub" style="margin:0">Each bill line uses the split in force on its bill date.</p>${items}</div>`;
}

// Change the split from a date: ends today's open rows the day before and
// starts the new owners on that date. target = { action, field, id }: a deal
// (/deals/change-split) or a saved allocation (/allocations/change-split).
function changeSplitForm(ctx, target, owners, flash) {
  const customers = ctx.config.billbackCustomers || [];
  const periods = splitPeriods(owners);
  const latest = periods[periods.length - 1]?.rows || [];
  const byAmount = latest.some((o) => o.amount !== null && o.amount !== undefined);
  const rows = [...latest.map((o) => ({ id: String(o.customer?.billbackTagId ?? ''), amt: plainAmount(o.amount), pct: byAmount ? fmtPct(o.percent) : String(o.percent) })), { id: '', amt: '', pct: '' }, { id: '', amt: '', pct: '' }];
  const opts = (sel) => `<option value="">Choose…</option>${customers.map((c) => `<option value="${esc(c.billbackTagId)}"${String(c.billbackTagId) === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  const field = 'min-height:36px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  return `<form class="card pad change-split" method="post" action="${esc(target.action)}" style="gap:12px"><input type="hidden" name="${esc(target.field)}" value="${esc(target.id)}">
<h2 style="margin:0">Change the split</h2><p class="sub" style="margin:0">Pick the date the new split starts and the new owners, with $ amounts or %. Rekindle ends the current owners the day before. Bills dated earlier keep the old split.</p>
<label class="filter" style="flex:none;max-width:220px"><span>New split starts</span><input type="date" name="date" required style="${field}"></label>
<div class="scroll"><table><thead><tr><th>Billback customer</th><th>$ amount</th><th>Share %</th></tr></thead><tbody class="split-rows">${rows.map((r, i) => `<tr><td><select name="new_${i}_customer" aria-label="New owner ${i + 1}" style="${field}">${opts(r.id)}</select></td><td><input name="new_${i}_amount" type="text" inputmode="decimal" placeholder="$" value="${esc(r.amt)}" aria-label="New owner ${i + 1} amount in dollars" style="${field};width:150px"></td><td><input name="new_${i}_percent" type="number" min="0" max="100" step="any" inputmode="decimal" value="${esc(r.pct)}"${byAmount ? ' readonly' : ''} aria-label="New owner ${i + 1} share" style="${field};width:110px"></td></tr>`).join('')}</tbody></table></div>
<span class="split-total small muted" aria-live="polite"></span>
${flash && !flash.ok && flash.split ? `<div class="banner bad" role="alert">Not saved: ${esc(flash.text)}</div>` : ''}
<div><button class="btn primary" type="submit">Save new split</button></div></form>`;
}

// Delete a deal: what's stopping it, or a confirmation.
export function deleteDealPage(ctx, deal, { blockers = [], canWrite = true } = {}) {
  const back = `/deals?deal=${encodeURIComponent(deal.dealsTag)}`;
  const body = blockers.length
    ? `<div class="banner bad" role="alert"><b>${esc(deal.dealsTag)} can't be deleted:</b> transactions are booked to it.<ul style="margin:6px 0 0 18px">${blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>
<p class="sub">A deal with history stays. If it's finished, leave it set up; nothing new is billed unless lines are coded to it.</p><div><a class="btn" href="${esc(back)}">Back to the deal</a></div>`
    : !canWrite
      ? `<div class="banner bad">${ctx.demo ? 'Demo mode: connect Campfire to delete deals.' : 'Writing to Campfire is off (REKINDLE_WRITE).'}</div><div><a class="btn" href="${esc(back)}">Back to the deal</a></div>`
      : `<div class="card pad" style="gap:12px"><p style="margin:0">No bills, invoices or reclass entries use <b>${esc(deal.dealsTag)}</b>. Deleting it retires its Deals tag in Campfire (so AP can't pick it) and removes its setup, owners and approver here.</p>
<form method="post" action="/deals/delete" style="display:flex;gap:8px;flex-wrap:wrap"><input type="hidden" name="deal" value="${esc(deal.dealsTagId)}"><button class="btn primary" type="submit" name="confirm" value="yes">Delete ${esc(deal.dealsTag)}</button><a class="btn" href="${esc(back)}">Cancel</a></form></div>`;
  return layout({
    active: 'deals', title: `Delete ${deal.dealsTag}`, ctx,
    body: `<div><span class="small muted">Deals › ${esc(deal.dealsTag)}</span><h1 style="margin-top:6px">Delete deal</h1></div>${body}`,
  });
}

// ---- Allocations tab: saved splits several Allocation deals can use.
export function allocationsPage(ctx, { selected = null, creating = false, flash = null, draft = null } = {}) {
  const saved = ctx.config.savedAllocations || [];
  const pick = creating ? null : saved.find((a) => String(a.id) === String(selected)) || saved[0] || null;
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}"${flash.ok ? '' : ' role="alert"'}>${esc(flash.text)}</div>` : '';
  const list = saved.length
    ? saved.map((a) => `<a class="dealrow${pick && a.id === pick.id ? ' on' : ''}" href="/allocations?a=${esc(a.id)}"${pick && a.id === pick.id ? ' aria-current="true"' : ''}><b>${esc(a.name)}</b><span>${a.owners.filter((o) => !o.end).length} owner${a.owners.filter((o) => !o.end).length === 1 ? '' : 's'} · ${a.deals.length ? `${a.deals.length} deal${a.deals.length === 1 ? '' : 's'}` : 'not used yet'}</span></a>`).join('')
    : '<div class="pad"><p class="sub" style="margin:0">No saved allocations yet.</p></div>';

  const editor = (a) => {
    const rows = draft ? draft.owners : a ? ownerFormRows(a.owners) : [];
    const name = draft ? draft.name : a?.name || '';
    return `<form class="card pad setup alloc-edit" method="post" action="/allocations/save" style="gap:14px">${a ? `<input type="hidden" name="id" value="${esc(a.id)}">` : ''}
<h2 style="margin:0">${a ? 'Edit allocation' : 'New allocation'}</h2>
<label class="filter" style="max-width:420px"><span>Name</span><input name="name" required maxlength="120" value="${esc(name)}" placeholder="e.g. Fund II Investors" style="min-height:36px;padding:0 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)"></label>
${ownersEditor(ctx, rows)}
${a ? '<p class="sub" style="margin:0">Saving here replaces this allocation\'s owners for every date. To change the split from a date and keep the old one for earlier bills, use Change the split.</p>' : ''}
${draft && flash && !flash.ok ? '' : ''}
<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">${a ? 'Save allocation' : 'Create allocation'}</button>${a ? '' : '<a class="btn" href="/allocations">Cancel</a>'}</div></form>`;
  };

  let detail;
  if (!pick) {
    detail = ctx.admin ? editor(null) : '<div class="card pad"><p class="sub" style="margin:0">No saved allocations yet. An admin can create one here.</p></div>';
  } else {
    const dealsUsing = pick.deals.length
      ? pick.deals.map((n) => `<a href="/deals?deal=${encodeURIComponent(n)}">${esc(n)}</a>`).join(' · ')
      : '<span class="muted">No deals use it yet. Pick it in a deal\'s Setup (Billing type Allocation).</span>';
    detail = `<div class="card pad" style="flex-direction:row;flex-wrap:wrap;gap:32px">
<div><span class="small muted">Allocation</span><div style="font-size:20px;font-weight:700">${esc(pick.name)}</div></div>
<div style="flex:1;min-width:240px"><span class="small muted">Used by</span><div class="small">${dealsUsing}</div></div></div>
${splitsCard(pick.owners)}
${ctx.admin && pick.owners.length ? changeSplitForm(ctx, { action: '/allocations/change-split', field: 'id', id: pick.id }, pick.owners, flash) : ''}
${ctx.admin ? editor(pick) : ''}
${ctx.admin && pick.usedAt && !pick.deals.length ? '<div class="card pad"><p class="sub" style="margin:0">This allocation has split lines on invoices or reclass entries, so it can\'t be deleted; it\'s kept for the record.</p></div>' : ''}
${ctx.admin && !pick.deals.length && !pick.usedAt ? `<form method="post" action="/allocations/delete" class="card pad" style="flex-direction:row;align-items:center;gap:12px;flex-wrap:wrap"><input type="hidden" name="id" value="${esc(pick.id)}"><span class="sub" style="margin:0;flex:1">Not used by any deal, so it can be deleted.</span><button class="btn" type="submit">Delete allocation</button></form>` : ''}`;
  }

  return layout({
    active: 'allocations', title: 'Allocations', ctx, scripts: ['/static/deals.js'],
    body: `${flashHtml}<div class="head"><div><h1 class="title">Allocations</h1><p class="sub">Saved splits to reuse: set the owners once (by $ amount or %), then pick the allocation on each Allocation deal. Change it here and every deal using it follows.</p></div>
${ctx.admin ? '<a class="btn primary" href="/allocations?new=1">New allocation</a>' : ''}</div>
<div class="split"><div class="card side" style="overflow:hidden"><div class="cardhead"><span class="small muted"><b>${saved.length} allocation${saved.length === 1 ? '' : 's'}</b></span></div>${list}</div>
<div class="wide" style="display:flex;flex-direction:column;gap:16px">${detail}</div></div>`,
  });
}

function billingGroupControl(ctx, deal) {
  const groups = ctx.config.billingGroups || [];
  const cur = deal.billingGroup;
  if (!ctx.admin || !groups.length) return cur ? esc(cur.name) : '<span class="muted">—</span>';
  return `<form method="post" action="/deals/billing-group" class="inline billing-group" style="gap:6px"><input type="hidden" name="deal" value="${esc(deal.dealsTagId)}">
<select name="group" aria-label="Billing group" style="min-height:32px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;font-size:13px;background:var(--surface);color:var(--ink)"><option value="">None</option>${groups.map((g) => `<option value="${esc(g.id)}"${cur && Number(cur.id) === Number(g.id) ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
<button class="btn sm" type="submit">Save</button></form>`;
}

// ---- Import deal setup and allocation splits from a CSV file
const CHANGE_STYLE = {
  'New deal': 'background:var(--accent-tint);color:var(--accent-dark)',
  'New setup': 'background:var(--good-tint);color:var(--good)',
  Changed: 'background:var(--warn-tint);color:var(--warn)',
  'No change': 'background:var(--hover);color:var(--nav-ink)',
};
function importNewSetup(d) {
  const s = d.setup;
  const newTag = (c) => (c?.new ? ' <span class="small" style="color:var(--accent-dark)">(new company)</span>' : '');
  if (s.billingType === 'Deal' || s.billingType === 'Fund') return `${typePill(s.billingType)} bills <b>${esc(s.customer?.name)}</b>${newTag(s.customer)}`;
  if (s.billingType === 'Expense') return `${typePill('Expense')} not billed back`;
  const rows = d.owners.map((o) => `<div>${esc(o.customer?.name)}${newTag(o.customer)} · <b>${esc(fmtPct(o.percent))}%</b>${o.amount !== null && o.amount !== undefined ? ` (${esc(fmtAmount(o.amount))})` : ''} · <span class="muted">${esc(o.start || 'From the start')} → ${esc(o.end || 'open-ended')}</span></div>`).join('');
  return `${typePill('Allocation')}<div class="small" style="margin-top:4px">${rows}</div>`;
}

// step: 'upload' (choose a file) or 'preview' (what will change, or what's wrong).
export function importPage(ctx, { result = null, text = '', filename = '', error = null, canCreate = false } = {}) {
  const field = 'padding:8px 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  const crumbs = '<span class="small muted"><a href="/deals">Deals</a> › Import</span>';
  const upload = `<form class="card pad" method="post" action="/deals/import/preview" enctype="multipart/form-data" style="gap:14px;max-width:760px">
<h2>1. Fill in the template</h2>
<p class="sub" style="margin:0">One row per owner. A deal or billback customer that isn't in Campfire yet is created there when you save (you'll see the list first). <b>Deal</b> and <b>Fund</b> deals take one row with their billback customer; <b>Allocation</b> deals take a row per owner and period, with a % (or $ amount) and the dates it's in force (blank = from the start / open-ended); <b>Expense</b> deals take one row with no customer. <b>Approver</b> is optional.</p>
<div><a class="btn" href="/deals/import/template.csv" download>Download template (CSV)</a></div>
<h2 style="margin-top:6px">2. Upload it</h2>
<label class="filter" style="flex:none;width:100%"><span>CSV file</span><input type="file" name="file" accept=".csv,text/csv,text/plain" style="${field}"></label>
<details><summary class="small" style="cursor:pointer;color:var(--accent-dark)">Or paste the rows instead</summary>
<textarea name="csv" rows="8" style="${field};width:100%;margin-top:8px;font-family:ui-monospace,monospace;font-size:12px" placeholder="Deal,Billing type,Billback customer,%,$ amount,Effective from,Effective to,Approver">${esc(text)}</textarea></details>
<p class="small muted" style="margin:0">Using Excel? Save as <b>CSV</b> first, or copy the cells and paste them above. Deals and billback customers are matched by name (case and spacing ignored). <b>Customer email</b> is the billing email for a new company (optional).</p>
<div style="display:flex;gap:8px"><button class="btn primary" type="submit">Preview</button><a class="btn" href="/deals">Cancel</a></div></form>`;

  let body = '';
  if (!result) {
    body = `${error ? `<div class="banner bad">${esc(error)}</div>` : ''}${upload}`;
  } else {
    const { errors, deals, warnings = [], newDeals = [], newCompanies = [] } = result;
    const changing = deals.filter((d) => d.change !== 'No change');
    const creating = newDeals.length + newCompanies.length;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const createList = creating && !errors.length ? `<div class="card pad" style="gap:8px"><h2>Created in Campfire when you save</h2>
${newDeals.length ? `<div><b>${plural(newDeals.length, 'new deal', 'new deals')}</b> (a Deals tag each): ${newDeals.map(esc).join(', ')}</div>` : ''}
${newCompanies.length ? `<div><b>${plural(newCompanies.length, 'new company', 'new companies')}</b> (a Campfire customer and its Billback Customer tag each): ${newCompanies.map((c) => `${esc(c.name)}${c.email ? ` <span class="muted">(${esc(c.email)})</span>` : ''}`).join(', ')}</div>` : ''}
<p class="sub" style="margin:0">A customer or tag that already exists in Campfire under the same name is used instead of creating another. Check the spelling: a misspelled name becomes a new record in Campfire.</p></div>` : '';
    const warnHtml = warnings.length && !errors.length ? `<div class="banner" style="background:var(--warn-tint);color:var(--warn)"><b>Check ${warnings.length === 1 ? 'this' : 'these'} before saving:</b><ul style="margin:8px 0 0;padding-left:20px">${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '';
    const cantCreate = creating && !canCreate && !errors.length ? `<div class="banner bad">This file creates deals or companies in Campfire, which needs a live Campfire connection with writing on (REKINDLE_WRITE). Remove those rows, or turn writing on.</div>` : '';
    const rows = deals.map((d) => `<tr><td><b>${esc(d.deal.dealsTag)}</b><div class="small muted">Row${d.rows.length === 1 ? '' : 's'} ${esc(d.rows.join(', '))}</div></td><td class="small">${esc(d.before)}</td><td style="white-space:normal">${importNewSetup(d)}</td><td class="small">${d.approver ? esc(d.approver) : '<span class="muted">unchanged</span>'}</td><td>${pill(d.change, CHANGE_STYLE[d.change])}</td></tr>`).join('');
    const table = deals.length ? `<div class="card"><div class="cardhead"><h2>${errors.length ? 'Rows that check out' : 'What will be saved'}</h2><span class="small muted">${deals.length} deal${deals.length === 1 ? '' : 's'} · ${changing.length} with changes</span></div>
<div class="scroll"><table><thead><tr><th>Deal</th><th>Now</th><th>From the file</th><th>Approver</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="sub" style="padding:0 16px 14px">New deals are created in Campfire and set up. Each existing deal in the file has its setup and owners replaced by the file's. A deal using a saved allocation switches to its own split. Deals not in the file are left alone. Every change goes to the audit log.</p></div>` : '';
    const problems = errors.length ? `<div class="banner bad"><b>${errors.length} problem${errors.length === 1 ? '' : 's'} to fix. Nothing has been saved.</b> Fix the file and upload it again.<ul style="margin:8px 0 0;padding-left:20px">${errors.slice(0, 200).map((e) => `<li>${esc(e)}</li>`).join('')}${errors.length > 200 ? `<li>…and ${errors.length - 200} more</li>` : ''}</ul></div>` : '';
    const confirm = !errors.length && changing.length && !(creating && !canCreate)
      ? `<form method="post" action="/deals/import/save" class="inline" style="gap:8px;flex-direction:column;align-items:flex-start"><textarea name="csv" hidden>${esc(text)}</textarea><input type="hidden" name="confirm" value="yes">${creating ? `<label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="createNew" value="yes" required> Create ${[newDeals.length ? plural(newDeals.length, 'deal', 'deals') : '', newCompanies.length ? plural(newCompanies.length, 'company', 'companies') : ''].filter(Boolean).join(' and ')} in Campfire</label>` : ''}<div style="display:flex;gap:8px"><button class="btn primary" type="submit">Save ${plural(changing.length, 'deal', 'deals')}</button><a class="btn" href="/deals/import">Start over</a></div></form>`
      : !errors.length ? '<div class="banner good">Everything in the file already matches. Nothing to save.</div><div><a class="btn" href="/deals/import">Start over</a></div>' : '';
    body = `${error ? `<div class="banner bad">${esc(error)}</div>` : ''}${problems}${warnHtml}${cantCreate}${createList}${table}${confirm}${errors.length ? upload : ''}`;
  }
  return layout({
    active: 'deals', title: 'Import deals', ctx,
    body: `<div>${crumbs}<h1 class="title" style="margin-top:6px">Import deals &amp; splits</h1><p class="sub">Set up many deals at once, or load a firm's allocation schedule, from a CSV file.${filename ? ` File: <b>${esc(filename)}</b>.` : ''}</p></div>${body}`,
  });
}


// ---- Time: billing back time at cost
const hrs = (h) => Number(h).toLocaleString('en-US', { maximumFractionDigits: 2 });
const TIME_STATUS = {
  imported: ['Ready to post', 'background:var(--warn-tint);color:var(--warn)'],
  posted: ['In billback', 'background:var(--t-deal-bg);color:var(--t-deal)'],
  billed: ['Billed', 'background:var(--good-tint);color:var(--good)'],
  expensed: ['Expensed', 'background:var(--hover);color:var(--nav-ink)'],
};
const TIME_RUN_STATUS = {
  creating: ['Posting…', 'background:var(--warn-tint);color:var(--warn)'],
  complete: ['Posted', 'background:var(--good-tint);color:var(--good)'],
  failed: ['Not posted', 'background:var(--bad-tint);color:var(--bad)'],
  unknown: ['Check Campfire', 'background:var(--bad-tint);color:var(--bad)'],
};

function timeHistory(ctx, runs) {
  if (!runs.length) return '';
  const rows = runs.map((r) => {
    const [label, style] = TIME_RUN_STATUS[r.status] || [r.status, ''];
    const resolve = ctx.admin && r.status === 'unknown' ? `<form class="inline" method="post" action="/time/resolve"><input type="hidden" name="run" value="${esc(r.id)}">
<label class="filter" style="min-width:120px"><span>Campfire journal entry ID</span><input name="campfire_id" inputmode="numeric" pattern="[0-9]*" placeholder="if it was posted"></label>
<button class="btn sm" type="submit" name="outcome" value="found">It was posted</button>
<button class="btn sm" type="submit" name="outcome" value="not_created">It wasn't posted</button></form>` : '';
    return `<tr><td>${esc(atET(r.created_at))}</td><td>${esc(r.je_date)}<div class="small muted">${esc(r.ref)}</div></td><td>${r.je_number ? cfLink('je', r.campfire_je_id, r.je_number, ctx.embed) : '—'}</td><td>${esc(r.entry_count)}</td><td class="num">${usd(r.total_cents)}</td>
<td>${pill(label, style)}${r.error ? `<div class="small no" style="white-space:normal;max-width:360px;margin-top:4px">${esc(r.error)}</div>` : ''}</td><td style="white-space:normal">${resolve}</td></tr>`;
  }).join('');
  return `<div class="card"><div class="cardhead"><h2>Time journal entries</h2><span class="small muted">Newest first</span></div>
<div class="scroll"><table><thead><tr><th>When</th><th>JE date</th><th>Journal entry</th><th>Entries</th><th class="num">At cost</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

export function timePage(ctx, { entries = [], runs = [], problems = [], show = 'open', flash = null } = {}) {
  const durable = ctx.storeKind === 'postgres' || process.env.REKINDLE_ALLOW_MEMORY_STORE === 'true';
  const canPost = ctx.admin && ctx.write && !ctx.demo && durable && !problems.length;
  const ready = entries.filter((e) => e.status === 'imported' && !e.time_run_id);
  const shown = show === 'all' ? entries : entries.filter((e) => e.status === 'imported' || e.status === 'posted');
  const total = (xs) => xs.reduce((t, e) => t + Number(e.cost_cents), 0);
  const totalHours = (xs) => xs.reduce((t, e) => t + Number(e.hours), 0);
  const rows = shown.map((e) => {
    const [label, style] = TIME_STATUS[e.status] || [e.status, ''];
    const pickable = e.status === 'imported' && !e.time_run_id;
    const box = ctx.admin && pickable ? `<input type="checkbox" class="pick" name="entry" value="${esc(e.id)}" form="time-form" aria-label="Select time entry ${esc(e.id)}">` : '<input type="checkbox" disabled aria-label="Already posted">';
    const je = e.je_number ? cfLink('je', e.campfire_je_id, e.je_number, ctx.embed) : (e.time_run_id && e.status === 'imported' ? '<span class="small muted">posting…</span>' : '—');
    return `<tr><td class="check">${box}</td><td>${esc(shortDate(e.entry_date))}</td><td>${esc(e.employee_name)}<div class="small muted">${esc(e.employee_email || '')}</div>${e.imported_by && String(e.imported_by).toLowerCase() !== String(e.employee_email || '').toLowerCase() ? `<div class="small muted">Logged ${esc(String(e.imported_by).startsWith('via ') ? e.imported_by : `by ${e.imported_by}`)}</div>` : ''}</td><td>${esc(e.deals_tag_name)}</td><td class="wrap">${esc(e.description || '')}${(e.tags || []).length ? `<div class="small muted">${esc(e.tags.map((t) => t.name).join(' · '))}</div>` : ''}</td>
<td class="num">${esc(hrs(e.hours))}</td><td class="num">${usd(e.rate_cents)}</td><td class="num">${usd(e.cost_cents)}</td><td>${pill(label, style)}</td><td>${je}</td></tr>`;
  }).join('');
  let why = '';
  if (!ctx.admin) why = 'Only admins can post time.';
  else if (ctx.demo) why = 'Demo mode: connect Campfire to post time.';
  else if (!ctx.write) why = 'Writing to Campfire is off (REKINDLE_WRITE).';
  else if (!durable) why = 'Connect the database (DATABASE_URL) first.';
  const flashHtml = flash ? `<div class="banner ${flash.ok ? 'good' : 'bad'}" style="white-space:pre-line">${esc(flash.text)}</div>` : '';
  const setupHtml = problems.length ? `<div class="banner demo"><b>Before time can be posted:</b><ul style="margin:8px 0 0;padding-left:20px">${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : '';
  const tabs = `<div class="tabs" style="padding:0;border:0;background:none"><a href="/time"${show !== 'all' ? ' class="on"' : ''}>Open</a><a href="/time?show=all"${show === 'all' ? ' class="on"' : ''}>All</a></div>`;
  return layout({
    active: 'time', title: 'Time', ctx, scripts: ['/static/queue.js'],
    body: `${flashHtml}<div class="head"><div><h1 class="title">Time</h1><p class="sub">Hours billed back at cost. Import them from anywhere, post them to unbilled receivable, and they're approved and invoiced with the deal's expenses.</p></div>
<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">${ctx.admin ? '<a class="btn" href="/time/import">Import time</a>' : ''}
${canPost ? `<form id="time-form" method="post" action="/time/post" class="inline"><label class="filter" style="min-width:160px"><span>Journal entry date</span><input type="date" name="date" value="${esc(todayLocal())}" required></label><button class="btn primary" type="submit" id="stamp-selected" data-verb="Post">Post selected</button><button class="btn" type="submit" formaction="/time/delete" formnovalidate title="Remove entries imported by mistake (only ones not yet posted)">Delete selected</button></form>` : `<button class="btn primary" type="button" disabled title="${esc(why || problems.join(' '))}">Post selected</button>`}</div></div>
${setupHtml}${why && ctx.admin && !problems.length ? `<p class="sub" style="margin:0">${esc(why)}</p>` : ''}
<div class="card"><div class="selbar"><span>${ready.length} ready to post · ${esc(hrs(totalHours(ready)))} hrs · ${usd(total(ready))}</span>${tabs}${canPost ? '<span id="sel-count" aria-live="polite"></span>' : ''}</div>
<div class="scroll"><table><thead><tr><th class="check">${canPost ? '<input type="checkbox" id="select-all" aria-label="Select all entries ready to post">' : ''}</th><th>Date</th><th>Employee</th><th>Deal</th><th>Description</th><th class="num">Hours</th><th class="num">Cost rate</th><th class="num">At cost</th><th>Status</th><th>Journal entry</th></tr></thead>
<tbody>${rows || `<tr><td colspan="10" class="muted">${show === 'all' ? 'No time imported yet.' : 'No open time entries.'} ${ctx.admin ? '<a href="/time/import">Import time</a>' : ''}</td></tr>`}</tbody></table></div></div>
<p class="sub" style="margin:0">Posting makes one journal entry: each entry debits unbilled receivable and credits the time recovery account, tagged with its deal and the Recharge Category for time. From then on it's on the Billback Queue: split by the deal's owners on the day the work was done, approved with the deal's expenses, and invoiced at cost. Each entry keeps the cost rate it was imported with.</p>
${timeHistory(ctx, runs)}`,
  });
}

export function confirmTimePostPage(ctx, { entries, date, problems = [], recoveryLabel = 'time recovery account' }) {
  const total = entries.reduce((t, e) => t + Number(e.cost_cents), 0);
  const hours = entries.reduce((t, e) => t + Number(e.hours), 0);
  const byDeal = new Map();
  for (const e of entries) byDeal.set(e.deals_tag_name, (byDeal.get(e.deals_tag_name) || 0) + Number(e.cost_cents));
  const rows = [...byDeal.entries()].map(([deal, cents]) => `<tr><td>Dr unbilled receivable · ${esc(deal)}</td><td class="num">${usd(cents)}</td><td></td></tr>`).join('')
    + `<tr><td>Cr ${esc(recoveryLabel)}</td><td></td><td class="num">${usd(total)}</td></tr>`;
  const hidden = entries.map((e) => `<input type="hidden" name="entry" value="${esc(e.id)}">`).join('');
  return layout({
    active: 'time', title: 'Post time', ctx,
    body: `<div><span class="small muted"><a href="/time">Time</a> › Post</span><h1 style="margin-top:6px">Post ${entries.length} time entr${entries.length === 1 ? 'y' : 'ies'} · ${esc(hrs(hours))} hrs · ${usd(total)}</h1>
<p class="sub">This posts a real journal entry in Campfire dated ${esc(date)}. The entries then join the Billback Queue for approval and invoicing. A mistake is fixed by reversing the entry in Campfire.</p></div>
${problems.length ? `<div class="banner bad">${problems.map(esc).join('<br>')}</div>` : ''}
<div class="card"><div class="scroll"><table><thead><tr><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${rows}</tbody></table></div>
<form method="post" action="/time/post" class="pad" style="flex-direction:row;gap:8px">${hidden}<input type="hidden" name="date" value="${esc(date)}">
${problems.length ? '<span class="no">Fix the problems above first.</span>' : '<button class="btn primary" type="submit" name="confirm" value="yes">Post time in Campfire</button>'}<a class="btn" href="/time">Cancel</a></form></div>`,
  });
}

export function timeImportPage(ctx, { result = null, text = '', filename = '', error = null } = {}) {
  const field = 'padding:8px 10px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  const upload = `<form class="card pad" method="post" action="/time/import/preview" enctype="multipart/form-data" style="gap:14px;max-width:760px">
<h2>1. Export time from wherever it's kept</h2>
<p class="sub" style="margin:0">One row per person, per day, per deal: <b>entry_date</b>, <b>employee_email</b> (or <b>employee_name</b>), <b>hours</b>, <b>deal</b>, <b>description</b>, and optionally <b>external_id</b> (the entry's ID in the tool it came from) and a column for each of the workspace's tag groups (Class, Location, …) with a tag's name, which goes on the journal entry and invoice line. Column names are matched loosely, so most timesheet exports work after renaming a column or two.</p>
<div><a class="btn" href="/time/import/template.csv" download>Download template (CSV)</a></div>
<h2 style="margin-top:6px">2. Upload it</h2>
<label class="filter" style="flex:none;width:100%"><span>CSV file</span><input type="file" name="file" accept=".csv,text/csv,text/plain" style="${field}"></label>
<details><summary class="small" style="cursor:pointer;color:var(--accent-dark)">Or paste the rows instead</summary>
<textarea name="csv" rows="8" style="${field};width:100%;margin-top:8px;font-family:ui-monospace,monospace;font-size:12px" placeholder="entry_date,employee_email,employee_name,hours,deal,description,external_id">${esc(text)}</textarea></details>
<p class="small muted" style="margin:0">Each person is matched to their Campfire <b>Employee</b> payee (or Vendor payee) by email, or exactly the same name, and valued at its <b>Hourly Cost Rate</b>. Deals are matched by name and must already be set up. Rows already imported are skipped, so re-uploading an export is safe.</p>
<div style="display:flex;gap:8px"><button class="btn primary" type="submit">Preview</button><a class="btn" href="/time">Cancel</a></div></form>`;
  let body;
  if (!result) body = `${error ? `<div class="banner bad">${esc(error)}</div>` : ''}${upload}`;
  else {
    const { errors, warnings = [], entries, duplicates = 0 } = result;
    const total = entries.reduce((t, e) => t + e.costCents, 0);
    const hours = entries.reduce((t, e) => t + e.hours, 0);
    const problems = errors.length ? `<div class="banner bad"><b>${errors.length} problem${errors.length === 1 ? '' : 's'} to fix. Nothing has been saved.</b> Fix the file and upload it again.<ul style="margin:8px 0 0;padding-left:20px">${errors.slice(0, 200).map((e) => `<li>${esc(e)}</li>`).join('')}${errors.length > 200 ? `<li>…and ${errors.length - 200} more</li>` : ''}</ul></div>` : '';
    const warnHtml = warnings.length ? `<div class="banner" style="background:var(--warn-tint);color:var(--warn)"><ul style="margin:0;padding-left:20px">${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '';
    const dupHtml = duplicates ? `<p class="sub" style="margin:0">${duplicates} row${duplicates === 1 ? ' was' : 's were'} already imported and will be skipped.</p>` : '';
    const rows = entries.map((e) => `<tr><td class="muted">${esc(e.row)}</td><td>${esc(shortDate(e.date))}</td><td>${esc(e.employeeName)}</td><td>${esc(e.dealsTagName)}${e.billingType === 'Expense' ? ' <span class="small muted">(Expense)</span>' : ''}</td><td class="wrap">${esc(e.description || '')}</td><td class="small">${esc((e.tags || []).map((t) => t.name).join(', '))}</td><td class="num">${esc(hrs(e.hours))}</td><td class="num">${usd(e.rateCents)}</td><td class="num">${usd(e.costCents)}</td></tr>`).join('');
    const table = entries.length ? `<div class="card"><div class="cardhead"><h2>${errors.length ? 'Rows that check out' : 'What will be imported'}</h2><span class="small muted">${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} · ${esc(hrs(hours))} hrs · ${usd(total)} at cost</span></div>
<div class="scroll"><table><thead><tr><th>Row</th><th>Date</th><th>Employee</th><th>Deal</th><th>Description</th><th>Tags</th><th class="num">Hours</th><th class="num">Cost rate</th><th class="num">At cost</th></tr></thead><tbody>${rows}</tbody></table></div></div>` : '';
    const confirm = !errors.length && entries.length
      ? `<form method="post" action="/time/import/save" class="inline" style="gap:8px"><textarea name="csv" hidden>${esc(text)}</textarea><input type="hidden" name="confirm" value="yes"><button class="btn primary" type="submit">Import ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}</button><a class="btn" href="/time/import">Start again</a></form>`
      : `<div><a class="btn" href="/time/import">Start again</a></div>`;
    const nothing = !errors.length && !entries.length ? '<div class="banner demo">Nothing new to import: every row is already in Rekindle.</div>' : '';
    body = `${error ? `<div class="banner bad">${esc(error)}</div>` : ''}${problems}${nothing}${warnHtml}${dupHtml}${table}${confirm}`;
  }
  return layout({
    active: 'time', title: 'Import time', ctx,
    body: `<div><span class="small muted"><a href="/time">Time</a> › Import</span><h1 class="title" style="margin-top:6px">Import time</h1><p class="sub">From any timesheet tool, a spreadsheet, or by hand.${filename ? ` File: <b>${esc(filename)}</b>.` : ''}</p></div>${body}`,
  });
}


// ---- Settings → Workspace setup: this customer's IDs, kept in Rekindle
const FROM = { saved: 'Saved here', Render: 'Render variable', starter: 'Starter file' };
function workspaceCard({ check }) {
  const missing = check.filter((f) => f.required && !f.ok);
  const field = 'min-height:34px;width:100%;max-width:260px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  let area = '';
  const rows = check.map((f) => {
    const head = f.area !== area ? `<tr><th colspan="4" style="background:var(--soft)">${esc(f.area)}${f.area === 'Time billing' ? ' <span class="small muted">(only if billing back time)</span>' : ''}</th></tr>` : '';
    area = f.area;
    const state = f.ok ? pill('Set', 'background:var(--good-tint);color:var(--good)') : f.required ? pill('Missing', 'background:var(--bad-tint);color:var(--bad)') : pill('Not set', 'background:var(--hover);color:var(--nav-ink)');
    const value = f.from === 'saved' ? f.value ?? '' : '';
    const placeholder = f.ok && f.from !== 'saved' ? `${f.value} (${FROM[f.from] || f.from})` : (f.text ? '' : 'ID');
    return `${head}<tr><td><b>${esc(f.label)}</b>${f.hint ? `<div class="small muted" style="white-space:normal;max-width:360px">${esc(f.hint)}</div>` : ''}</td><td>${state}${f.foundName ? `<div class="small muted">${esc(f.foundName)}</div>` : ''}</td>
<td><input name="${esc(f.path)}" form="ws-form" value="${esc(value)}" placeholder="${esc(placeholder)}" ${f.text ? '' : 'inputmode="numeric"'} style="${field}" aria-label="${esc(f.label)}"></td><td class="small muted">${f.from ? esc(FROM[f.from] || f.from) : '—'}</td></tr>`;
  }).join('');
  return `<div class="card" id="workspace"><div class="pad"><h2 style="margin:0">Workspace setup</h2>
<p class="sub" style="margin:0">The tag groups, tags, accounts and fields Rekindle uses in this customer's Campfire. <b>Find in Campfire</b> fills them by name; anything entered here wins over Render variables and the starter file. Blank = not set here.</p>
${missing.length ? `<div class="banner bad">Missing: ${missing.map((f) => esc(f.label)).join(', ')}.</div>` : '<div class="banner good">Everything Rekindle needs is set.</div>'}
<div style="display:flex;gap:8px;flex-wrap:wrap"><form method="post" action="/settings/workspace/find"><button class="btn" type="submit">Find in Campfire</button></form><button class="btn primary" type="submit" form="ws-form">Save</button></div>
<p class="small muted" style="margin:0">Rekindle can't check these for you; set them up in Campfire too: the <b>Billing Type</b> custom field on bill lines (Deal, Fund, Allocation, Expense), the <b>Expensed</b> checkbox on customers, the <b>Hourly Cost Rate</b> number field on payees, filled in on each Employee payee (for time), and the invoice product's <b>Invoice Credit Account</b> = the unbilled account.</p></div>
<form id="ws-form" method="post" action="/settings/workspace"></form>
<div class="scroll"><table><thead><tr><th>Setting</th><th>Status</th><th>Value</th><th>From</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

// ---- Settings → API keys and the MCP connector
const SCOPE_TEXT = { time: 'Log and see own time', shared: 'Shared connector (e.g. Ember): anyone\'s time, hours only', admin: 'Admin: anyone\'s time, costs, unbilled' };
function apiKeysCard(keys, mcpUrl) {
  const field = 'min-height:36px;padding:0 8px;border:1px solid var(--field-line);border-radius:8px;font:inherit;background:var(--surface);color:var(--ink)';
  const rows = keys.map((k) => `<tr${k.revoked_at ? ' style="opacity:.6"' : ''}><td><b>${esc(k.name)}</b><div class="small muted"><code>${esc(k.prefix)}…</code></div></td><td>${esc(k.email)}</td><td>${esc(SCOPE_TEXT[k.scope] || k.scope)}</td><td class="small">${esc(atET(k.created_at))}<div class="muted">by ${esc(k.created_by)}</div></td><td class="small">${k.last_used_at ? esc(atET(k.last_used_at)) : 'Never'}</td>
<td>${k.revoked_at ? pill('Revoked', 'background:var(--hover);color:var(--nav-ink)') : `<form method="post" action="/settings/api-keys/revoke"><input type="hidden" name="id" value="${esc(k.id)}"><button class="btn sm" type="submit">Revoke</button></form>`}</td></tr>`).join('');
  return `<div class="card" id="api-keys"><div class="pad"><h2 style="margin:0">API keys and MCP connector</h2>
<p class="sub" style="margin:0">Each key belongs to one person, so time it logs is theirs and the audit log says who. A <b>time</b> key logs and lists its owner's own hours (no costs). A <b>shared connector</b> key is for a tool where everyone shares one token, like Ember's: it logs anyone's time but must always be told whose, sees hours only, and each entry is marked as logged via that key. An <b>admin</b> key can log anyone's time and see costs and unbilled amounts. Keys work for the time API (<code>POST /api/time</code>) and the MCP connector at <code>${esc(mcpUrl || '/mcp')}</code>. A key is shown once, when it's made.</p>
<form method="post" action="/settings/api-keys" class="inline" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
<label class="filter" style="min-width:180px"><span>Name</span><input name="name" required maxlength="80" placeholder="e.g. Jordan · Ember" style="${field}"></label>
<label class="filter" style="min-width:220px"><span>Person's email</span><input name="email" type="email" required placeholder="for a shared key: who looks after it" style="${field}"></label>
<label class="filter" style="min-width:200px"><span>Can</span><select name="scope" style="${field}"><option value="time">Log and see own time</option><option value="shared">Shared connector (e.g. Ember)</option><option value="admin">Admin</option></select></label>
<button class="btn primary" type="submit">Make key</button></form></div>
${rows ? `<div class="scroll"><table><thead><tr><th>Key</th><th>Person</th><th>Can</th><th>Made</th><th>Last used</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}</div>`;
}

export function apiKeyCreatedPage(ctx, { key, name, email, scope, base }) {
  const box = 'width:100%;min-height:36px;padding:0 8px;border:1px solid var(--field-line);border-radius:6px;font:inherit;font-family:ui-monospace,monospace;font-size:12px;background:var(--surface);color:var(--ink)';
  return layout({
    active: 'settings', title: 'New API key', ctx, scripts: ['/static/link.js'],
    body: `<div><span class="small muted"><a href="/settings#api-keys">Settings</a> › New API key</span><h1 class="title" style="margin-top:6px">${esc(name)}</h1><p class="sub">For ${esc(email)} · ${esc(SCOPE_TEXT[scope] || scope)}</p></div>
<div class="banner demo"><b>Copy it now.</b> Rekindle keeps only a fingerprint of the key, so it can't show it again. Lost it? Revoke it and make another.</div>
<div class="card pad" style="gap:14px;max-width:820px">
<label class="filter" style="flex:none;width:100%"><span>API key</span><div style="display:flex;gap:8px"><input id="k-key" readonly value="${esc(key)}" style="${box}"><button type="button" class="btn sm" data-copy-link="k-key">Copy</button></div></label>
<label class="filter" style="flex:none;width:100%"><span>MCP connector URL (key in the address, for connectors that only take a URL)</span><div style="display:flex;gap:8px"><input id="k-url" readonly value="${esc(`${base}/mcp/${key}`)}" style="${box}"><button type="button" class="btn sm" data-copy-link="k-url">Copy</button></div></label>
<p class="sub" style="margin:0">Or connect to <code>${esc(base)}/mcp</code> with the header <code>Authorization: Bearer &lt;key&gt;</code>. The same key works for <code>POST ${esc(base)}/api/time</code>. Treat the URL like a password: anyone with it can log time as ${esc(email)}.</p>
<div><a class="btn primary" href="/settings#api-keys">Done</a></div></div>`,
  });
}
