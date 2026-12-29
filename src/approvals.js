// Approval, decided per deal and kept per line: an approver signs off all of a
// deal's open lines, or only those in a range of bill dates. A changed amount
// or split needs approving again; a new line waits without undoing the rest.
import { createHash } from 'node:crypto';
import { isAdmin } from './session.js';

// What was approved for one line: its amount and who pays what. Invoicing
// doesn't change it, so a line stays approved while its shares are billed.
export function linePrint(l) {
  const raw = `${l.amountCents}:${l.billTo.map((b) => `${b.customer.billbackTagId ?? b.customer.name}=${b.cents}`).join('|')}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function dealGroups(plan, config) {
  const groups = new Map();
  for (const l of plan.lines) {
    // Expense lines and lines expensed in full are reclassed straight away, without approval.
    if (l.exception || l.billingType === 'Expense' || l.wholeExpense) continue;
    const deal = config.deals.find((d) => d.dealsTag === l.dealsTag);
    if (!deal) continue;
    if (!groups.has(deal.dealsTagId)) groups.set(deal.dealsTagId, { deal, lines: [], cents: 0 });
    const g = groups.get(deal.dealsTagId);
    g.lines.push(l);
    g.cents += l.amountCents;
  }
  for (const g of groups.values()) {
    g.linePrints = Object.fromEntries(g.lines.map((l) => [l.lineId, linePrint(l)]));
    g.fingerprint = printOf(g.lines, g.linePrints);
  }
  return [...groups.values()].sort((a, b) => b.cents - a.cents);
}

const printOf = (lines, prints) => createHash('sha256').update(lines.map((l) => `${l.lineId}:${prints[l.lineId]}`).sort().join('\n')).digest('hex').slice(0, 32);

// Bill date within from/to (inclusive, either may be blank).
export const inBillDates = (l, f) => (!f?.from || (l.billDate || '') >= f.from) && (!f?.to || (l.billDate || '') <= f.to);

// One line's status from the latest decision that covered it. An approval
// holds only while the line's amount and split are what was approved.
function lineStatusOf(l, d, g) {
  if (!d) return 'waiting';
  // Approvals from before per-line prints match on the whole deal instead.
  const covered = d.line_prints?.[l.lineId] === g.linePrints[l.lineId] || d.fingerprint === g.fingerprint;
  if (covered) return d.decision;
  return d.decision === 'approved' ? 'changed' : 'waiting';
}

// The same deal, cut down to some of its lines (all of them, or one bill
// date's): their total and status, and the open lines a decision would cover.
function withLines(g, lines) {
  const states = lines.map((l) => g.lineStatus.get(l.lineId));
  const status = states.length && states.every((s) => s === 'approved') ? 'approved'
    : states.includes('sent_back') ? 'sent_back'
      : states.includes('changed') ? 'changed'
        : states.includes('approved') ? 'partial' : 'waiting';
  const openLines = lines.filter((l) => g.lineStatus.get(l.lineId) !== 'approved');
  const sum = (xs) => xs.reduce((t, l) => t + l.amountCents, 0);
  const seen = lines.map((l) => g.lineDecisions.get(l.lineId)).filter(Boolean);
  const lastDecision = seen.reduce((a, d) => (!a || d.created_at > a.created_at ? d : a), null);
  return { ...g, lines, cents: sum(lines), status, openLines, openCents: sum(openLines), openPrint: printOf(openLines, g.linePrints), lastDecision };
}

// status: waiting | approved | partial | sent_back | changed
// decisions: each deal's latest decision. lineDecisions: deal -> line ID
// (as text) -> the latest decision covering that line.
export function withStatus(groups, approvers, decisions, lineDecisions = null) {
  return groups.map((g) => {
    const id = g.deal.dealsTagId;
    const d = decisions.get(id) || null;
    const byLine = new Map(g.lines.map((l) => [l.lineId, (lineDecisions ? lineDecisions.get(id)?.get(String(l.lineId)) : d) || null]));
    const lineStatus = new Map(g.lines.map((l) => [l.lineId, lineStatusOf(l, byLine.get(l.lineId), g)]));
    return withLines({ ...g, approver: approvers.get(id) || null, decision: d, lineDecisions: byLine, lineStatus }, g.lines);
  });
}

// Deals with lines in these bill dates, cut down to those lines.
export function groupsInDates(groups, f) {
  if (!f?.from && !f?.to) return groups;
  return groups.map((g) => withLines(g, g.lines.filter((l) => inBillDates(l, f)))).filter((g) => g.lines.length);
}

// The deal cut down to the lines someone ticked. picks: Map of line ID (text)
// -> the print they saw. Lines since changed, approved or gone are left out.
export function groupForPicks(g, picks) {
  return withLines(g, g.openLines.filter((l) => picks.get(String(l.lineId)) === g.linePrints[l.lineId]));
}

// Open lines not already sent back.
export const undecidedLines = (g) => g.openLines.filter((l) => g.lineStatus.get(l.lineId) !== 'sent_back');

// What a decision on the whole deal covers. A line sent back on its own keeps
// its note and isn't swept up with the rest; once only sent-back lines are
// left, the decision covers those.
export function wholeDeal(g) {
  const waiting = undecidedLines(g);
  return waiting.length && waiting.length < g.openLines.length ? withLines(g, waiting) : g;
}

export const approvedLineIds = (groups) => new Set((groups || []).flatMap((g) => g.lines.filter((l) => g.lineStatus.get(l.lineId) === 'approved').map((l) => l.lineId)));

// The deal's approver decides; with no approver set, an admin can.
export function canDecide(user, group) {
  if (!user) return false;
  if (group.approver) return String(user.email).toLowerCase() === group.approver.toLowerCase();
  return isAdmin(user);
}

export const runReady = (groups) => groups.length > 0 && groups.every((g) => g.status === 'approved');

// A customer is fully ready when every line feeding its invoice is approved.
export function customerReady(customer, plan, groups) {
  const byLine = new Map();
  for (const g of groups) for (const l of g.lines) byLine.set(l.lineId, g);
  const waiting = new Set();
  for (const s of customer.sources) {
    const g = byLine.get(s.lineId);
    if (!g || g.lineStatus.get(s.lineId) !== 'approved') waiting.add(g ? g.deal.dealsTag : `line ${s.lineId}`);
  }
  return { ready: waiting.size === 0, waitingOn: [...waiting].sort() };
}
