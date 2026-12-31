// Document review: the files attached to a bill or journal entry in Campfire
// (vendor invoices, card receipts synced from Ramp or Brex), shown beside
// their lines on Rekindle's Document review screen.
//
// Only records with a line on the unbilled receivable account (13190) are
// served, and only files that are on that record, so this can't be used to
// read any other file in the workspace. Files are fetched from Campfire on
// demand and kept in memory: a Campfire file id never changes its content
// (a replaced file gets a new id), so the id is the cache key.

export const KINDS = { bill: 'bill', journal_entry: 'journal_entry' };
const LIST_TTL = 120_000;
const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;
const CACHE_BYTES = 150 * 1024 * 1024;

// One attachment as Rekindle uses it. Campfire's field names vary a little
// between record types, so the likely ones are all read.
export function normalizeAttachment(a) {
  if (a === null || a === undefined) return null;
  if (typeof a === 'number' || /^\d+$/.test(String(a))) return { id: Number(a), name: `File ${a}`, type: null, size: null, createdAt: null };
  const f = a.file && typeof a.file === 'object' ? { ...a.file, ...a } : a;
  const id = Number(f.file_id ?? f.id ?? (typeof a.file === 'number' ? a.file : NaN));
  if (!Number.isFinite(id) || id <= 0) return null;
  if (f.is_deleted || f.deleted_at) return null;
  return {
    id,
    name: String(f.name || f.file_name || f.filename || f.original_name || f.original_filename || `File ${id}`),
    type: f.content_type || f.mime_type || f.file_type || null,
    size: f.size ?? f.file_size ?? null,
    createdAt: f.created_at || null,
  };
}

// The attachments on a record, or null when the payload doesn't say (so the
// screen shows "unknown" rather than a false No backup warning).
export function attachmentsOf(record) {
  const raw = record?.attachments ?? record?.files ?? record?.file_attachments;
  if (!Array.isArray(raw)) return null;
  return raw.map(normalizeAttachment).filter(Boolean);
}

const lineAccount = (l) => String(l?.account_number ?? l?.account?.number ?? l?.account_detail?.number ?? '');
export function isBillback(record, unbilledAccountNumber) {
  return (record?.lines || record?.transactions || []).some((l) => lineAccount(l) === String(unbilledAccountNumber));
}

// What a file really is, from its first bytes. Only these are shown inline;
// anything else (HTML, SVG, Office files) is offered as a download only, so
// nothing a vendor sends can run as a Rekindle page.
export function sniffType(buf) {
  if (!buf || buf.length < 4) return null;
  const head = buf.subarray(0, 12);
  const at = (i, bytes) => bytes.every((b, j) => head[i + j] === b);
  if (at(0, [0x25, 0x50, 0x44, 0x46])) return 'application/pdf'; // %PDF
  if (at(0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

// A filename safe to put in a Content-Disposition header.
export const safeFilename = (name) => String(name || 'attachment').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'attachment';

export function createAttachmentService({ api, unbilledAccountNumber, now = () => Date.now() }) {
  const lists = new Map(); // "kind:id" -> { at, record }
  const files = new Map(); // fileId -> { buf, type }
  let cachedBytes = 0;

  async function record(kind, id) {
    if (!KINDS[kind]) { const e = new Error('unknown record type'); e.status = 400; throw e; }
    const key = `${kind}:${Number(id)}`;
    const hit = lists.get(key);
    if (hit && hit.at > now() - LIST_TTL) return hit.record;
    const rec = kind === 'bill' ? await api.getBill(Number(id)) : await api.getJournalEntry(Number(id));
    if (!rec || !isBillback(rec, unbilledAccountNumber)) { const e = new Error('Not a billback record'); e.status = 404; throw e; }
    lists.set(key, { at: now(), record: rec });
    if (lists.size > 2000) lists.delete(lists.keys().next().value);
    return rec;
  }

  // The attachment list for the viewer. attachments: null = Campfire didn't say.
  async function list(kind, id) {
    const rec = await record(kind, id);
    return { kind, id: Number(id), attachments: attachmentsOf(rec) };
  }

  function remember(fileId, entry) {
    if (entry.buf.length > CACHE_BYTES / 4) return;
    files.set(fileId, entry);
    cachedBytes += entry.buf.length;
    while (cachedBytes > CACHE_BYTES && files.size) {
      const [oldId, old] = files.entries().next().value;
      files.delete(oldId);
      cachedBytes -= old.buf.length;
    }
  }

  // One file on one record: { buf, type (null = not previewable), name }.
  async function file(kind, id, fileId) {
    const { attachments } = await list(kind, id);
    const meta = (attachments || []).find((a) => a.id === Number(fileId));
    if (!meta) { const e = new Error('That file is not on this record'); e.status = 404; throw e; }
    const hit = files.get(meta.id);
    if (hit) { files.delete(meta.id); files.set(meta.id, hit); return { ...hit, name: meta.name }; }
    const link = await api.fileDownloadUrl(meta.id);
    const buf = await api.fetchFileBytes(link, { maxBytes: MAX_PREVIEW_BYTES });
    const entry = { buf, type: sniffType(buf) };
    remember(meta.id, entry);
    return { ...entry, name: meta.name };
  }

  return { list, file, forget: () => { lists.clear(); files.clear(); cachedBytes = 0; } };
}
