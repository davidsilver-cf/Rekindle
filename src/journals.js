// Billing back card spend (and other journal entries) coded to 13190.
//
// Ramp, Brex and other card feeds post each charge to Campfire as a journal
// entry (Dr the account it was coded to / Cr the card liability), not a bill.
// Each such entry with a line on the unbilled account becomes a "journal bill"
// so the engine stamps, splits, approves, invoices and reclasses it like any
// bill line.
//
// Which lines are read:
//   - Card entries (Campfire type "credit_card"): every line on 13190. Nobody
//     sets an accounting status while coding a card charge, so one with no
//     Billback Status counts as Pending and is stamped so.
//   - Other journal entries: only lines tagged with an open Billback Status,
//     the same rule as bills. An untagged journal on 13190 is left alone.
// Never read: the entries behind bills and invoices (they come in as bills, or
// are Rekindle's own billing), and the time and reclass entries Rekindle posts.
//
// Campfire numbers journal entries and their lines separately from bills, so
// inside Rekindle both ids are moved up by JOURNAL_BASE and can't collide with
// a bill's (or, being positive, with a time entry's).

export const JOURNAL_BASE = 1_000_000_000_000;
export const isJournalId = (id) => Number(id) > JOURNAL_BASE;
export const toJournalId = (id) => JOURNAL_BASE + Number(id);
export const campfireIdOf = (id) => Number(id) - JOURNAL_BASE;

export const CARD_TYPE = 'credit_card';
export const JOURNAL_TYPES = [CARD_TYPE, 'expense', 'journal_entry'];
const OWN_MEMO = /^Rekindle (time|reclass) RK-/;

// Debit less credit, in the entity's own currency when Campfire gives it. A
// card refund is a credit, so it comes out negative and nets off what's owed.
export function lineAmount(t) {
  for (const suffix of ['_book', '_native', '']) {
    const d = t[`debit_amount${suffix}`];
    const c = t[`credit_amount${suffix}`];
    if (d != null || c != null) return Math.round((Number(d || 0) - Number(c || 0)) * 100) / 100;
  }
  return 0;
}

const filesOf = (t) => {
  const lists = [t.journal_attachments, t.files].filter(Array.isArray);
  return lists.length ? lists.find((l) => l.length) || [] : undefined;
};
const jeNumber = (order, id) => (order ? (/^\d+$/.test(String(order)) ? `JE-${order}` : String(order)) : `JE-${id}`);

// One journal entry in the shape of a bill. transactions: its ledger lines.
export function journalBill(transactions) {
  const t0 = transactions[0];
  return {
    id: toJournalId(t0.journal),
    bill_number: jeNumber(t0.journal_order, t0.journal),
    bill_date: t0.posted_at,
    vendor: t0.vendor ?? null,
    vendor_name: t0.vendor_name || t0.merchant_name || '',
    entity: t0.entity ?? null,
    entity_name: t0.entity_name || null,
    attachments: filesOf(t0),
    rekindleJournal: { jeId: Number(t0.journal), card: t0.journal_type === CARD_TYPE },
    lines: transactions.map((t) => ({
      id: toJournalId(t.id),
      account: t.account,
      account_number: String(t.account_number ?? ''),
      amount: lineAmount(t),
      department: t.department ?? null,
      description: t.bank_description || t.journal_memo || t.merchant_name || '',
      tags: (t.tags || []).filter((x) => !x.is_deleted),
    })),
  };
}

// The ledger lines of a journal entry read on its own, carrying the header
// fields a listed line has.
export const linesOfEntry = (je) => (je.transactions || []).filter((t) => !t.is_deleted).map((t) => ({
  ...t, journal: je.id, journal_type: je.type, journal_memo: je.memo, journal_order: je.order,
  posted_at: t.posted_at || je.date, entity: t.entity ?? je.entity, bill: t.bill, invoice: t.invoice ?? je.invoice,
  journal_attachments: je.attachments ?? t.journal_attachments,
}));

// Ledger lines on the unbilled account -> the journal bills to bill back.
//   ownEntries  Set of journal entry ids Rekindle posted (time, reclass)
//   recorded    Map journal bill id -> [line ids] already on an invoice or reclass
export function journalBills(transactions, config, { ownEntries = new Set(), recorded = new Map() } = {}) {
  const status = config.tagGroups.billbackStatus;
  const pending = config.billbackStatusTags.Pending;
  const byEntry = new Map();
  for (const t of new Map(transactions.map((x) => [x.id, x])).values()) {
    if (t.is_deleted || !t.journal || String(t.account_number) !== String(config.unbilledAccountNumber)) continue;
    if (!JOURNAL_TYPES.includes(t.journal_type) || t.bill || t.bill_id || t.invoice || t.invoice_id) continue;
    if (ownEntries.has(Number(t.journal)) || OWN_MEMO.test(t.journal_memo || '')) continue;
    if (!byEntry.has(t.journal)) byEntry.set(t.journal, []);
    byEntry.get(t.journal).push(t);
  }
  return [...byEntry.values()].map((ts) => {
    const bill = journalBill(ts.sort((a, b) => a.id - b.id));
    bill.lines = bill.lines.filter((l) => l.amount !== 0);
    // A line Rekindle billed is no longer on the entry: the card feed or a
    // person rewrote it, so what's there now may be the same charge again.
    const here = new Set(bill.lines.map((l) => l.id));
    const billed = recorded.get(bill.id) || [];
    const rewritten = billed.some((id) => !here.has(id));
    for (const l of bill.lines) {
      if (rewritten && !billed.includes(l.id)) l.hold = 'This entry was changed in Campfire after Rekindle billed it. If this charge is already billed, set its Billback Status to Billed.';
      if (bill.rekindleJournal.card && !l.tags.some((t) => t.group === status)) {
        l.tags = [...l.tags, { id: pending, group: status, name: 'Pending', is_deleted: false }];
        l.untagged = true;
      }
    }
    return bill;
  }).filter((b) => b.lines.length);
}
