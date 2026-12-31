// Rekindle engine: pure functions, no network.
// Turns Campfire bills + Rekindle config into a plan: what to stamp on each
// line, how each line is billed, and what each billback customer owes.
// Money is handled in integer cents to avoid floating-point drift.
import { attachmentsOf } from './attachments.js';

export const BILLING_TYPES = ['Deal', 'Fund', 'Allocation', 'Expense'];

const toCents = (amount) => Math.round(Number(amount) * 100);
export const fromCents = (cents) => cents / 100;

function tagInGroup(line, groupId) {
  return (line.tags || []).find((t) => t.group === groupId && !t.is_deleted) || null;
}

// Owners of an Allocation deal on a given date: rows whose start/end cover it.
// A blank start means "from the beginning"; a blank end means "still active".
export function activeOwners(config, dealsTagId, onDate) {
  return config.allocations.filter(
    (a) =>
      a.dealsTagId === dealsTagId &&
      (!a.start || a.start <= onDate) &&
      (!a.end || a.end >= onDate),
  );
}

// Split cents across owners by percent. Each share is rounded down to the
// cent and any leftover cents go to the largest share, so the split always
// adds back to the line amount exactly.
export function splitCents(totalCents, owners) {
  const shares = owners.map((o) => ({
    owner: o,
    cents: Math.floor((totalCents * o.percent) / 100),
  }));
  const leftover = totalCents - shares.reduce((s, x) => s + x.cents, 0);
  if (shares.length && leftover !== 0) {
    const largest = shares.reduce((a, b) => (b.owner.percent > a.owner.percent ? b : a));
    largest.cents += leftover;
  }
  return shares;
}

// A share billed to a customer marked Expensed (custom field on the Campfire
// customer) isn't invoiced: it's reclassed to the P&L (Reclass screen).
const isExpensed = (customer, config) => Boolean(customer) && (Boolean(customer.expensed) || Boolean(config.expensedTagIds?.has(Number(customer.billbackTagId))));

// After the billTo is known: mark expensed shares, and treat a line whose
// every share is expensed like an Expense line (To be expensed, then
// Expensed after its reclass entry). reclassCents is what Reclass moves.
function markExpensed(base, status, config) {
  for (const b of base.billTo) b.expensed = isExpensed(b.customer, config);
  const expensed = base.billTo.filter((b) => b.expensed);
  base.reclassCents = expensed.reduce((t, b) => t + b.cents, 0);
  base.wholeExpense = base.billTo.length > 0 && expensed.length === base.billTo.length;
  const toExpense = config.billbackStatusTags?.['To be expensed'];
  if (base.wholeExpense && status.name === 'Pending' && toExpense) {
    base.stamps.push({ field: 'billbackStatusTag', value: 'To be expensed', tagId: toExpense, replace: Object.values(config.billbackStatusTags) });
  }
  return base;
}

// Billback statuses Rekindle works on: Pending (nothing invoiced yet),
// Allocated Pending Invoice (a split line with some shares invoiced) and
// To be expensed (an Expense line waiting for its reclass entry).
export const OPEN_STATUSES = ['Pending', 'Allocated Pending Invoice', 'To be expensed'];

// Plan one bill line. Returns null for lines Rekindle should not touch
// (wrong account, or not in an open billback status).
export function planLine(bill, line, config) {
  if (line.account_number !== config.unbilledAccountNumber) return null;

  const status = tagInGroup(line, config.tagGroups.billbackStatus);
  const open = OPEN_STATUSES.map((n) => config.billbackStatusTags[n]).filter(Boolean);
  if (!status || !open.includes(status.id)) return null;

  const base = {
    billId: bill.id,
    billNumber: bill.bill_number,
    billDate: bill.bill_date,
    vendorName: (bill.vendor_name || '').replace(/\s*\(VEN-\d+\)\s*$/, '') || null,
    entityName: bill.entity_name || null,
    entityId: bill.entity ?? null,
    // Files on the bill (null = the bill payload didn't say), for Document review.
    attachmentCount: attachmentsOf(bill)?.length ?? null,
    status: status.name,
    lineId: line.id,
    departmentId: line.department ?? null,
    // Every tag on the bill line, so invoice lines can carry the same ones.
    sourceTags: (line.tags || []).filter((t) => !t.is_deleted).map((t) => ({ id: t.id, group: t.group })),
    description: line.description,
    amountCents: toCents(line.amount),
    rechargeCategory: tagInGroup(line, config.tagGroups.rechargeCategory)?.name ?? null,
    rechargeCategoryId: tagInGroup(line, config.tagGroups.rechargeCategory)?.id ?? null,
    accountId: line.account ?? null,
    vendorId: bill.vendor ?? null,
    stamps: [],
    warnings: [],
    exception: null,
    billingType: null,
    billTo: [],
  };

  const dealTag = tagInGroup(line, config.tagGroups.deals);
  if (!dealTag) return { ...base, exception: 'No Deals tag on line' };
  base.dealsTag = dealTag.name;

  const deal = config.deals.find((d) => d.dealsTagId === dealTag.id);
  if (!deal) return { ...base, exception: `Deals tag "${dealTag.name}" has no Tag Setup row` };
  if (!deal.billingType && !line[config.billingTypeField]) {
    return { ...base, exception: `"${dealTag.name}" needs setup on the Deals screen` };
  }

  // Billing type: the line's value wins; Rekindle only fills a blank.
  const lineType = line[config.billingTypeField] || null;
  const billingType = lineType || deal.billingType;
  base.billingType = billingType;
  if (!lineType) {
    base.stamps.push({ field: config.billingTypeField, value: billingType });
  } else if (lineType !== deal.billingType) {
    base.warnings.push(`Line says ${lineType}, Tag Setup says ${deal.billingType}; using the line's value`);
  }

  if (billingType === 'Expense') {
    // Not billed back: marked To be expensed, then moved off the unbilled
    // account by a reclass journal entry (Reclass screen).
    const toExpense = config.billbackStatusTags?.['To be expensed'];
    if (status.name === 'Pending' && toExpense) {
      base.stamps.push({ field: 'billbackStatusTag', value: 'To be expensed', tagId: toExpense, replace: Object.values(config.billbackStatusTags) });
    }
    base.reclassCents = base.amountCents;
    base.wholeExpense = true;
    return base;
  }

  if (billingType === 'Deal' || billingType === 'Fund') {
    if (!deal.customer) {
      return { ...base, exception: `"${dealTag.name}" is ${billingType} but has no billback customer in Tag Setup` };
    }
    const existing = tagInGroup(line, config.tagGroups.billbackCustomer);
    if (!existing) {
      base.stamps.push({ field: 'billbackCustomerTag', value: deal.customer.name, tagId: deal.customer.billbackTagId });
    } else if (existing.id !== deal.customer.billbackTagId) {
      base.warnings.push(`Line already tagged ${existing.name}, Tag Setup says ${deal.customer.name}; using the line's tag`);
    }
    const customer = existing && existing.id !== deal.customer.billbackTagId
      ? (config.billbackCustomers || []).find((c) => c.billbackTagId === existing.id) || { name: existing.name, billbackTagId: existing.id }
      : deal.customer;
    base.billTo = [{ customer, percent: 100, cents: base.amountCents }];
    return markExpensed(base, status, config);
  }

  if (billingType === 'Allocation') {
    const owners = activeOwners(config, dealTag.id, bill.bill_date);
    const totalPct = owners.reduce((s, o) => s + o.percent, 0);
    if (!owners.length) return { ...base, exception: `"${dealTag.name}" has no owners active on ${bill.bill_date}` };
    if (Math.abs(totalPct - 100) > 1e-9) {
      return { ...base, exception: `"${dealTag.name}" owners total ${totalPct}% on ${bill.bill_date}, not 100%` };
    }
    base.billTo = splitCents(base.amountCents, owners).map((s) => ({
      customer: s.owner.customer,
      percent: s.owner.percent,
      cents: s.cents,
    }));
    return markExpensed(base, status, config);
  }

  return { ...base, exception: `Unknown billing type "${billingType}"` };
}

// invoiced: Set of "lineId:billbackTagId" shares already on a Rekindle
// invoice. Those shares are kept on the line (marked invoiced) but left out
// of what each customer still owes, so nothing is billed twice.
export const shareKey = (lineId, billbackTagId) => `${lineId}:${billbackTagId}`;

// reclassed: Set of line ids whose reclass entry is done (their expensed shares).
export function planBills(bills, config, { invoiced = new Set(), reclassed = new Set() } = {}) {
  const lines = [];
  for (const bill of bills) {
    for (const line of bill.lines || []) {
      const p = planLine(bill, line, config);
      if (!p) continue;
      // A posted time entry (see time.js) lives in Rekindle, not on a Campfire
      // bill: nothing to stamp, and it carries its hours and journal entry.
      if (bill.rekindleTime) { p.stamps = []; p.time = bill.time; }
      // A card charge or other journal entry (see journals.js): journal lines
      // have no Billing Type field, so only tags are stamped.
      if (bill.rekindleJournal) {
        p.journal = bill.rekindleJournal;
        p.stamps = p.stamps.filter((s) => s.field !== config.billingTypeField);
        if (line.hold) Object.assign(p, { exception: line.hold, stamps: [], billTo: [], reclassCents: 0, wholeExpense: false });
        else if (line.untagged && !p.stamps.some((s) => s.field === 'billbackStatusTag')) {
          p.stamps.push({ field: 'billbackStatusTag', value: 'Pending', tagId: config.billbackStatusTags.Pending, replace: Object.values(config.billbackStatusTags) });
        }
      }
      lines.push(p);
    }
  }
  for (const l of lines) {
    for (const b of l.billTo) {
      b.invoiced = !b.expensed && invoiced.has(shareKey(l.lineId, b.customer.billbackTagId));
      if (b.expensed) b.reclassed = reclassed.has(l.lineId);
    }
    l.invoicedShares = l.billTo.filter((b) => b.invoiced).length;
  }

  // What each billback customer still owes, by recharge category (one invoice line each).
  const byCustomer = new Map();
  for (const l of lines) {
    if (l.exception) continue;
    for (const b of l.billTo) {
      if (b.invoiced || b.expensed) continue;
      const key = b.customer.name;
      if (!byCustomer.has(key)) byCustomer.set(key, { customer: b.customer, cents: 0, sources: [], categories: new Map() });
      const c = byCustomer.get(key);
      c.cents += b.cents;
      c.sources.push({ lineId: l.lineId, billNumber: l.billNumber, percent: b.percent, cents: b.cents });
      const cat = l.rechargeCategory || 'Uncategorized';
      c.categories.set(cat, (c.categories.get(cat) || 0) + b.cents);
    }
  }

  const pendingCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const billedCents = [...byCustomer.values()].reduce((s, c) => s + c.cents, 0);
  const invoicedCents = lines.filter((l) => !l.exception).reduce((s, l) => s + l.billTo.filter((b) => b.invoiced).reduce((t, b) => t + b.cents, 0), 0);
  // Expense lines, and expensed shares of billed-back lines (reclassed, not invoiced).
  const expenseCents = lines.filter((l) => !l.exception).reduce((s, l) => s + (l.billingType === 'Expense' ? l.amountCents : l.billTo.filter((b) => b.expensed).reduce((t, b) => t + b.cents, 0)), 0);
  const exceptionCents = lines.filter((l) => l.exception).reduce((s, l) => s + l.amountCents, 0);

  return {
    lines,
    customers: [...byCustomer.values()].sort((a, b) => b.cents - a.cents),
    totals: {
      pendingCents,
      billedCents,
      invoicedCents,
      expenseCents,
      exceptionCents,
      // Every open cent must land somewhere: still to bill, already invoiced, expensed, or an exception.
      ties: pendingCents === billedCents + invoicedCents + expenseCents + exceptionCents,
    },
  };
}

// What each billback customer owes counting only the lines keep() accepts
// (e.g. one Billing Group's deals). Same shape as planBills().customers.
export function customersFor(plan, keep) {
  const byCustomer = new Map();
  for (const l of plan.lines) {
    if (l.exception || !keep(l)) continue;
    for (const b of l.billTo) {
      if (b.invoiced || b.expensed) continue;
      const key = b.customer.name;
      if (!byCustomer.has(key)) byCustomer.set(key, { customer: b.customer, cents: 0, sources: [], categories: new Map() });
      const c = byCustomer.get(key);
      c.cents += b.cents;
      c.sources.push({ lineId: l.lineId, billNumber: l.billNumber, percent: b.percent, cents: b.cents });
      const cat = l.rechargeCategory || 'Uncategorized';
      c.categories.set(cat, (c.categories.get(cat) || 0) + b.cents);
    }
  }
  return [...byCustomer.values()].sort((a, b) => b.cents - a.cents);
}
