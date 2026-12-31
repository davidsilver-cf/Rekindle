// Document review: the queue's lines grouped by the bill (or journal entry)
// they came from, with that record's attachments beside them. The page works
// without script (each bill is a link); public/review.js only makes switching
// faster, adds keyboard navigation and fills in unknown attachment counts.
import { esc, layout, pill, typePill, customerCell, usd, readFilters, filterLines, sourceLink, lineState, STATES, STATE_STYLE } from './ui.js';

const KIND_LABEL = { bill: 'Bill', journal_entry: 'JE', time: 'Time' };

// The record a line came from: "bill:ID", or for time its journal entry.
export const srcKey = (l) => (l.time ? (l.time.jeId ? `journal_entry:${l.time.jeId}` : `time:${l.time.entryId}`) : l.journal ? `journal_entry:${l.journal.jeId}` : `bill:${l.billId}`);

// One group per source record, in queue order.
export function sourceGroups(lines) {
  const groups = new Map();
  for (const l of lines) {
    const key = srcKey(l);
    if (!groups.has(key)) {
      const [kind, id] = key.split(':');
      groups.set(key, {
        key, kind, id: Number(id), time: Boolean(l.time),
        number: l.billNumber, vendor: l.time ? l.time.employee : l.vendorName, date: l.billDate,
        // Time entries are Rekindle's own journal entries: no receipt is expected.
        expectsBackup: !l.time,
        count: l.time ? null : l.attachmentCount,
        lines: [], cents: 0, line: l,
      });
    }
    const g = groups.get(key);
    g.lines.push(l);
    g.cents += l.amountCents;
  }
  return [...groups.values()];
}

export function readReviewFilters(params) {
  const f = readFilters(params);
  const backup = (params.get('backup') || '').trim();
  return { ...f, backup: ['missing', 'has', 'unknown'].includes(backup) ? backup : '', src: (params.get('src') || '').trim().slice(0, 60), file: (params.get('file') || '').trim().slice(0, 20) };
}

const backupBadge = (g) => {
  if (!g.expectsBackup) return `<span class="small muted" data-badge>No backup expected</span>`;
  if (g.count === 0) return pill('No backup', 'background:var(--warn-tint);color:var(--warn)').replace('<span class="pill"', '<span class="pill" data-badge');
  if (g.count == null) return `<span class="small muted" data-badge>📎 ?</span>`;
  return `<span class="small muted" data-badge>📎 ${g.count}</span>`;
};

export const isImage = (f) => /^image\//i.test(f?.type || '') || /\.(png|jpe?g|gif|webp)$/i.test(f?.name || '');
const fileUrl = (g, fileId, extra = '', token = null) => `/review/file?kind=${esc(g.kind)}&amp;id=${esc(g.id)}&amp;file=${esc(fileId)}${extra}${token ? `&amp;t=${esc(encodeURIComponent(token))}` : ''}`;

// The right-hand pane for the selected record. viewer: { attachments, error }.
export function viewerHead(g, embedded = false) {
  const open = g.time ? '' : sourceLink(g.line, embedded);
  return `<div class="viewer-head"><div><b>${esc(KIND_LABEL[g.kind] || '')} ${esc(g.number)}</b> <span class="muted">${esc(g.vendor || '')}${g.date ? ` · ${esc(g.date)}` : ''}</span></div>${open ? `<span class="small">Open in Campfire: ${open}</span>` : ''}</div>`;
}

export function viewerPane(g, viewer, fileId, embedded = false, token = null) {
  if (!g) return `<div class="viewer-empty muted">Pick a bill on the left to see its documents.</div>`;
  const head = viewerHead(g, embedded);
  if (!g.expectsBackup) return `${head}<div class="viewer-empty muted">Time entries are posted by Rekindle; there's no receipt to show.</div>`;
  if (viewer?.error) return `${head}<div class="viewer-empty"><span class="no">Couldn't load the documents: ${esc(viewer.error)}</span></div>`;
  const files = viewer?.attachments;
  if (files === null || files === undefined) return `${head}<div class="viewer-empty muted">Campfire didn't list this record's attachments. Open it in Campfire to check.</div>`;
  if (!files.length) return `${head}<div class="viewer-empty">${pill('No backup', 'background:var(--warn-tint);color:var(--warn)')}<p class="muted">Nothing is attached to this record in Campfire. It can still be invoiced; attach the receipt in Campfire if you have it.</p></div>`;
  const current = files.find((f) => String(f.id) === String(fileId)) || files[0];
  const tabs = files.length > 1
    ? `<div class="file-tabs" role="tablist">${files.map((f) => `<a role="tab" class="file-tab${f.id === current.id ? ' on' : ''}"${f.id === current.id ? ' aria-selected="true"' : ''} data-file="${esc(f.id)}" href="/review?src=${esc(g.key)}&amp;file=${esc(f.id)}">${esc(f.name)}</a>`).join('')}</div>`
    : `<div class="file-tabs"><span class="small muted">${esc(current.name)}</span></div>`;
  // Images scale to the pane; PDFs (and anything else) go in a frame.
  const doc = isImage(current)
    ? `<div class="doc img"><img alt="${esc(current.name)}" src="${fileUrl(g, current.id, '', token)}"></div>`
    : `<iframe class="doc" title="${esc(current.name)}" src="${fileUrl(g, current.id, '', token)}"></iframe>`;
  return `${head}${tabs}${doc}
<div class="small muted viewer-foot"><a data-download href="${fileUrl(g, current.id, '&amp;download=1', token)}">Download</a> · <a data-newtab href="${fileUrl(g, current.id, '', token)}" target="_blank" rel="noopener">Open in a new tab</a></div>`;
}

const REVIEW_CSS = `
.review-grid{display:grid;grid-template-columns:minmax(340px,1fr) minmax(0,1.15fr);gap:16px;align-items:start}
@media (max-width:980px){.review-grid{grid-template-columns:1fr}}
.srcs{max-height:calc(100vh - 230px);overflow:auto}
.src{border-bottom:1px solid var(--line)}
.src > a.src-link{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;text-decoration:none;color:var(--ink)}
.src > a.src-link:hover{background:var(--hover)}
.src.on > a.src-link{background:var(--accent-tint)}
.src .meta{display:flex;flex-direction:column;gap:2px;min-width:0}
.src .meta b{font-size:14px}
.src .meta span{font-size:12px;color:var(--quiet)}
.src .right{display:flex;flex-direction:column;align-items:flex-end;gap:4px;white-space:nowrap}
.src table{margin:0 0 8px}
.src td{font-size:13px;padding:6px 14px}
.viewer{min-width:0;position:sticky;top:12px;display:flex;flex-direction:column;gap:8px;padding:12px;min-height:420px}
.viewer-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:baseline}
.viewer-empty{padding:40px 12px;text-align:center}
.file-tabs{display:flex;flex-wrap:wrap;gap:6px}
.file-tab{font-size:12px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--ink)}
.file-tab.on{background:var(--accent-tint);border-color:var(--accent)}
iframe.doc,div.doc.img{width:100%;height:calc(100vh - 230px);min-height:420px;border:1px solid var(--line);border-radius:8px;background:#fff}
div.doc.img{overflow:auto;text-align:center}
div.doc.img img{display:inline-block;max-width:100%;height:auto}
.kbd{font-family:ui-monospace,monospace;font-size:11px;border:1px solid var(--line);border-radius:4px;padding:0 4px}
`;

// The records shown for these filters, and the one selected (src, else the first).
export function visibleGroups(ctx, filters) {
  let groups = sourceGroups(filterLines(ctx.plan.lines, { ...filters, review: '' }));
  if (filters.backup === 'missing') groups = groups.filter((g) => g.expectsBackup && g.count === 0);
  if (filters.backup === 'has') groups = groups.filter((g) => g.expectsBackup && g.count > 0);
  if (filters.backup === 'unknown') groups = groups.filter((g) => g.expectsBackup && g.count == null);
  return groups;
}
export function selectedGroup(ctx, filters, groups = visibleGroups(ctx, filters)) {
  return groups.find((g) => g.key === filters.src) || groups[0] || null;
}

export function reviewPage(ctx, filters, viewer = null) {
  const groups = visibleGroups(ctx, filters);
  const missing = sourceGroups(ctx.plan.lines).filter((g) => g.expectsBackup && g.count === 0).length;
  const selected = selectedGroup(ctx, filters, groups);
  const keep = new URLSearchParams(Object.entries({ q: filters.q, deal: filters.deal, state: filters.state, type: filters.type, backup: filters.backup }).filter(([, v]) => v));
  const qs = (src) => { const p = new URLSearchParams(keep); p.set('src', src); return `/review?${p.toString().replace(/&/g, '&amp;')}`; };

  const list = groups.map((g) => `<div class="src${g === selected ? ' on' : ''}" data-key="${esc(g.key)}" data-kind="${esc(g.kind)}" data-id="${esc(g.id)}" data-count="${g.count == null ? '' : esc(g.count)}" data-expects="${g.expectsBackup ? '1' : ''}">
<a class="src-link" href="${qs(g.key)}"${g === selected ? ' aria-current="true"' : ''}><span class="meta"><b>${esc(KIND_LABEL[g.kind] || '')} ${esc(g.number)}</b><span>${esc(g.vendor || '—')}${g.date ? ` · ${esc(g.date)}` : ''} · ${g.lines.length} line${g.lines.length === 1 ? '' : 's'}</span></span>
<span class="right"><b>${usd(g.cents)}</b>${backupBadge(g)}</span></a>
<template class="vh">${viewerHead(g, Boolean(ctx.embed))}</template>
<table><tbody>${g.lines.map((l) => `<tr><td class="wrap">${esc(l.description)}</td><td class="wrap">${esc(l.dealsTag ?? '—')}</td><td>${typePill(l.billingType)}</td><td class="wrap">${customerCell(l)}</td><td class="num">${usd(l.amountCents)}</td></tr>`).join('')}</tbody></table></div>`).join('');

  const sel = (name, label, current, options) => `<label class="filter"><span>${label}</span><select name="${name}"><option value="">All</option>${options.map(([v, t]) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const deals = [...new Set(ctx.plan.lines.map((l) => l.dealsTag).filter(Boolean))].sort();
  const active = Boolean(filters.q || filters.deal || filters.backup);
  const filterBar = `<form class="filters" method="get" action="/review" role="search">
<label class="filter grow"><span>Search</span><input type="search" name="q" value="${esc(filters.q)}" placeholder="Bill, description, deal"></label>
${sel('backup', 'Backup', filters.backup, [['missing', 'No backup'], ['has', 'Has backup'], ['unknown', 'Not checked yet']])}
${sel('deal', 'Deal', filters.deal, deals.map((d) => [d, d]))}
<div class="filter-actions"><button class="btn" type="submit">Apply</button>${active ? '<a class="btn" href="/review">Clear</a>' : ''}</div></form>`;

  return layout({
    active: 'queue', title: 'Document review', ctx,
    body: `<style>${REVIEW_CSS}</style><div class="head"><div><h1 class="title">Document review</h1><p class="sub">Each bill's lines beside the documents attached to it in Campfire. On the <a href="/">Billback Queue</a>, click a line to see this in a pop-up.</p></div></div>
${missing ? `<div class="banner" style="background:var(--warn-tint);color:var(--warn)">${missing} bill${missing === 1 ? ' has' : 's have'} no backup attached. That's a warning only: those lines can still be approved and invoiced. <a href="/review?backup=missing">Show them</a></div>` : ''}
<div class="review-grid"><div class="card">${filterBar}<div class="srcs" id="srcs">${list || `<p class="muted" style="padding:14px">${active ? 'No bills match these filters.' : 'No pending lines.'}</p>`}</div></div>
<div class="card viewer" id="viewer" aria-live="polite">${viewerPane(selected, viewer, filters.file, Boolean(ctx.embed), ctx.viewToken)}</div></div>`,
  });
}

// What the file endpoint shows for a file it won't display inline.
export function notPreviewablePage(name, downloadHref) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(name)}</title><style>body{font:14px system-ui,sans-serif;color:#444;display:flex;align-items:center;justify-content:center;height:90vh;text-align:center}</style></head><body><div><p><b>${esc(name)}</b> can't be shown here.</p><p><a href="${esc(downloadHref)}" target="_blank" rel="noopener">Download it</a> or open the record in Campfire.</p></div></body></html>`;
}

// ---- The pop-up on the Billback Queue: click a line to see its bill's lines
// beside the bill's documents. One <template> per record holds its header and
// lines; public/docs.js fills the dialog from it and loads the files.
const POPUP_CSS = `
tr.openable{cursor:pointer}
tr.openable:hover td{background:var(--accent-tint)}
dialog.docs{width:min(1400px,94vw);height:90vh;max-height:90vh;padding:0;border:0;border-radius:16px;background:var(--surface);color:var(--ink);box-shadow:0 30px 80px rgba(0,0,0,.35);overflow:hidden}
dialog.docs:focus{outline:none}
dialog.docs::backdrop{background:rgba(15,18,14,.55);backdrop-filter:blur(2px)}
dialog.docs[open]{display:flex;flex-direction:column;animation:dl-in .16s ease-out}
@keyframes dl-in{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}
.dl-bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;padding:16px 20px;border-top:5px solid var(--accent);background:linear-gradient(180deg,var(--accent-tint),var(--surface));border-bottom:1px solid var(--line)}
.dl-title{display:flex;align-items:center;gap:14px;min-width:260px;flex:1}
.dl-kind{flex:none;width:46px;height:46px;border-radius:12px;background:var(--accent);color:var(--on-accent);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;box-shadow:0 4px 12px rgba(0,0,0,.12)}
.dl-name{display:flex;flex-direction:column;gap:3px;min-width:0}
.dl-name b{font-size:19px;letter-spacing:-.01em}
.dl-name .dl-vendor{font-weight:500;color:var(--quiet)}
.dl-meta{font-size:12.5px;color:var(--quiet);display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}
.dl-meta a{color:var(--accent-dark);font-weight:600}
.dl-right{display:flex;align-items:center;gap:16px}
.dl-total{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.dl-total strong{font-size:22px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.chip{display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap}
.chip.files{background:var(--good-tint);color:var(--good)}
.chip.none{background:var(--warn-tint);color:var(--warn)}
.chip.quiet{background:var(--soft);color:var(--quiet)}
.chip.deal{background:var(--t-deal-bg);color:var(--t-deal)}
.dl-nav{display:flex;gap:6px}
.icon-btn{width:38px;height:38px;border-radius:10px;border:1px solid var(--field-line);background:var(--surface);color:var(--ink);font-size:18px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .12s,border-color .12s}
.icon-btn:hover:not(:disabled){background:var(--accent-tint);border-color:var(--accent);color:var(--accent-dark)}
.icon-btn:disabled{opacity:.35;cursor:default}
.icon-btn.close{margin-left:6px}
.dl-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(320px,2fr) minmax(0,3fr)}
@media (max-width:900px){.dl-body{grid-template-columns:1fr;grid-template-rows:auto 1fr}}
.dl-lines{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line);background:var(--surface)}
.dl-label{padding:14px 18px 8px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--quiet)}
.dl-list{flex:1;overflow:auto;padding:0 12px 12px;display:flex;flex-direction:column;gap:8px}
.dl-line{border:1px solid var(--line);border-left:4px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;grid-template-columns:1fr auto;gap:6px 12px;background:var(--surface);transition:border-color .12s,box-shadow .12s}
.dl-line:hover{border-color:var(--field-line);border-left-color:var(--accent);box-shadow:0 2px 8px rgba(0,0,0,.06)}
.dl-line.hl{border-left-color:var(--accent);background:var(--accent-tint);box-shadow:0 2px 10px rgba(0,0,0,.08)}
.dl-line .desc{font-weight:600;font-size:14px}
.dl-line .amt{font-weight:700;font-size:15px;font-variant-numeric:tabular-nums;text-align:right}
.dl-line .tags{grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dl-line .who{grid-column:1 / -1;font-size:12.5px;color:var(--quiet)}
.dl-line .who b{color:var(--ink);font-weight:600}
.dl-foot{display:flex;justify-content:space-between;padding:12px 18px;border-top:1px solid var(--line);background:var(--soft);font-size:13px}
.dl-foot strong{font-variant-numeric:tabular-nums}
.dl-viewer{min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;padding:14px 16px;background:var(--soft)}
.dl-viewer .doc{flex:1;min-height:0;width:100%;border:0;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.10)}
.dl-viewer div.doc.img{overflow:auto;text-align:center;padding:12px}
.dl-viewer div.doc.pdf{overflow:auto;background:transparent;box-shadow:none;display:flex;flex-direction:column;align-items:center;gap:14px;padding:2px 2px 14px}
.dl-viewer div.doc.pdf canvas{display:block;max-width:100%;height:auto;background:#fff;border-radius:4px;box-shadow:0 1px 2px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.10)}
.dl-viewer div.doc.pdf .pdf-status{font-size:12px;color:var(--quiet);align-self:stretch;text-align:center}
.dl-viewer div.doc.img img{display:inline-block;max-width:100%;height:auto}
.dl-viewer .viewer-empty{margin:auto;max-width:420px;padding:36px 28px;text-align:center;background:var(--surface);border:1px dashed var(--field-line);border-radius:14px}
.dl-viewer .viewer-empty .big{font-size:34px;line-height:1;margin-bottom:10px}
.dl-viewer .viewer-empty h3{margin:0 0 6px;font-size:16px}
.dl-viewer .viewer-empty p{margin:0}
.file-tabs{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.file-tab{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;padding:6px 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);background:var(--surface);cursor:pointer;font-family:inherit;transition:background .12s,border-color .12s}
.file-tab:hover{border-color:var(--accent)}
.file-tab.on{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.dl-actions{display:flex;justify-content:flex-end;gap:8px}
.dl-actions a{font-size:12.5px;font-weight:600;padding:6px 12px;border-radius:8px;border:1px solid var(--field-line);background:var(--surface);color:var(--ink);text-decoration:none}
.dl-actions a:hover{border-color:var(--accent);color:var(--accent-dark)}
`;

const kindLabel = (g) => (g.time ? 'Time' : g.kind === 'journal_entry' ? 'JE' : 'Bill');
const filesChip = (g) => {
  if (!g.expectsBackup) return '<span class="chip quiet" data-files>No receipt expected</span>';
  if (g.count === 0) return '<span class="chip none" data-files>⚠ No backup</span>';
  if (g.count == null) return '<span class="chip quiet" data-files>📎 Checking…</span>';
  return `<span class="chip files" data-files>📎 ${esc(g.count)} file${g.count === 1 ? '' : 's'}</span>`;
};

function popupLine(l) {
  const st = lineState(l);
  return `<div class="dl-line" data-line="${esc(l.lineId)}"><div class="desc">${esc(l.description)}</div><div class="amt">${usd(l.amountCents)}</div>
<div class="tags">${l.dealsTag ? `<span class="chip deal">◆ ${esc(l.dealsTag)}</span>` : '<span class="chip none">No Deals tag</span>'}${typePill(l.billingType)}${pill(STATES[st], STATE_STYLE[st])}</div>
<div class="who">Bill to: <b>${customerCell(l)}</b></div></div>`;
}

export function docsPopup(ctx, lines) {
  const embedded = Boolean(ctx.embed);
  const templates = sourceGroups(lines).map((g) => {
    const open = g.time ? '' : sourceLink(g.line, embedded);
    return `<template id="src-${esc(g.key)}" data-kind="${esc(g.kind)}" data-id="${esc(g.id)}" data-expects="${g.expectsBackup ? '1' : ''}" data-count="${g.count == null ? '' : esc(g.count)}">
<div class="dl-head"><div class="dl-kind">${esc(kindLabel(g))}</div><div class="dl-name"><b>${esc(g.number)} <span class="dl-vendor">· ${esc(g.vendor || '—')}</span></b>
<div class="dl-meta">${g.date ? `<span>📅 ${esc(g.date)}</span>` : ''}${g.line.entityName ? `<span>${esc(g.line.entityName)}</span>` : ''}${open ? `<span>Open in Campfire ↗ ${open}</span>` : ''}</div></div></div>
<div class="dl-sum"><strong>${usd(g.cents)}</strong>${filesChip(g)}</div>
<div class="dl-label">Lines on this ${g.time ? 'entry' : 'bill'} · ${g.lines.length}</div>
<div class="dl-list">${g.lines.map(popupLine).join('')}</div>
<div class="dl-foot"><span>Total on the Billback Queue</span><strong>${usd(g.cents)}</strong></div></template>`;
  }).join('');
  return `<style>${POPUP_CSS}</style>${templates}
<dialog class="docs" id="docs" aria-label="Bill documents" data-t="${esc(ctx.viewToken || '')}" autofocus><div class="dl-bar"><div class="dl-title"></div><div class="dl-right"><div class="dl-total"></div><div class="dl-nav">
<button type="button" class="icon-btn" data-prev title="Previous bill (←)" aria-label="Previous bill">‹</button><button type="button" class="icon-btn" data-next title="Next bill (→)" aria-label="Next bill">›</button><button type="button" class="icon-btn close" data-close title="Close (Esc)" aria-label="Close">✕</button></div></div></div>
<div class="dl-body"><div class="dl-lines"></div><div class="dl-viewer" aria-live="polite"></div></div></dialog>`;
}
