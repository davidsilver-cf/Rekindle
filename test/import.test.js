import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveConfig } from '../src/setup.js';
import { parseCsv, parseDate, planImport, templateCsv, readUpload, looksLikeExcel, resolveCreated } from '../src/import.js';

const base = JSON.parse(readFileSync(new URL('../config/rekindle.json', import.meta.url), 'utf8'));
// The starter deals plus Project Atlas (a Deals tag with no setup yet).
const tags = {
  deals: [...base.deals.map((d) => ({ id: d.dealsTagId, name: d.dealsTag })), { id: 1029001, name: 'Project Atlas' }],
  billbackCustomers: [
    { id: 1027957, name: 'Deal XYZ', customer: 22874410 }, { id: 1027953, name: 'Fund I', customer: 22874359 },
    { id: 1027955, name: 'Fund II Main', customer: 22874366 }, { id: 1027954, name: 'Fund II Co-Invest', customer: 22874367 },
    { id: 1027956, name: 'Fund II Employees Only', customer: 22874368 },
  ],
};
const config = effectiveConfig(base, { tags });
const HEAD = 'Deal,Billing type,Billback customer,%,$ amount,Effective from,Effective to,Approver\n';

test('CSV parsing: quotes, doubled quotes, CRLF, BOM, blank lines, tabs', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n,,\n1,2'), [['a', 'b'], ['x, y', 'say "hi"'], ['1', '2']]);
  assert.deepEqual(parseCsv('Deal\tBillback customer\nFund I\tFund I\n'), [['Deal', 'Billback customer'], ['Fund I', 'Fund I']]);
  assert.deepEqual(parseCsv('a,"line\nbreak"\n'), [['a', 'line\nbreak']]);
});

test('dates: ISO or US style, real calendar days only', () => {
  assert.equal(parseDate('2026-07-01').value, '2026-07-01');
  assert.equal(parseDate('7/1/2026').value, '2026-07-01');
  assert.equal(parseDate('7/1/26').value, '2026-07-01');
  assert.equal(parseDate('').value, '');
  assert.ok(parseDate('2026-02-30').error);
  assert.ok(parseDate('July 1').error);
});

test('a mixed file: new Deal setup, a dated Allocation schedule, an approver', () => {
  const csv = HEAD + [
    'project atlas,Fund,Fund I,,,,,ann@campfire.ai',
    'Fund II,Allocation,Fund II Main,60,,,6/30/2026,',
    'Fund II,Allocation,fund ii co-invest,40%,,,6/30/2026,',
    'Fund II,Allocation,Fund II Main,50,,2026-07-01,,',
    'Fund II,Allocation,Fund II Co-Invest,50,,2026-07-01,,',
  ].join('\n');
  const r = planImport(csv, config);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.deals.map((d) => [d.deal.dealsTag, d.setup.billingType, d.change]), [['Fund II', 'Allocation', 'Changed'], ['Project Atlas', 'Fund', 'New setup']]);
  const atlas = r.deals[1];
  assert.equal(atlas.setup.customer.name, 'Fund I');
  assert.equal(atlas.approver, 'ann@campfire.ai');
  const fund2 = r.deals[0];
  assert.deepEqual(fund2.owners.map((o) => [o.customer.name, o.percent, o.start, o.end]), [
    ['Fund II Main', 60, null, '2026-06-30'], ['Fund II Co-Invest', 40, null, '2026-06-30'],
    ['Fund II Main', 50, '2026-07-01', null], ['Fund II Co-Invest', 50, '2026-07-01', null],
  ]);
});

test('billing type can be left out for Allocation rows; $ amounts become %', () => {
  const r = planImport('Deal,Billback customer,$ amount\nFund II,Fund II Main,"$75,000,000"\nFund II,Fund II Co-Invest,25000000\n', config);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.deals[0].owners.map((o) => [o.amount, o.percent]), [[75000000, 75], [25000000, 25]]);
});

test('re-importing the current setup is "No change"', () => {
  const r = planImport(`${HEAD}Deal XYZ,Deal,Deal XYZ,,,,,\n`, config);
  assert.deepEqual(r.errors, []);
  assert.equal(r.deals[0].change, 'No change');
  // A new approver alone is a change.
  const a = `${HEAD}Deal XYZ,Deal,Deal XYZ,,,,,ann@campfire.ai\n`;
  assert.equal(planImport(a, config).deals[0].change, 'Changed');
  assert.equal(planImport(a, config, { approvers: new Map([[1027801, 'Ann@campfire.ai']]) }).deals[0].change, 'No change');
});

test('every problem is reported with its row, and nothing is planned for a broken deal', () => {
  const csv = HEAD + [
    'Project Atlas,Deal,,,,,,',                             // 2: Deal with no customer
    'Fund II,Allocation,Fund II Main,60,,,,',               // 3: totals 90%
    'Fund II,Allocation,Fund II Co-Invest,30,,,,',          // 4
    'Fund I,Fund,Fund I,50,,,,',                            // 5: Fund at 50%
    'Deal XYZ,Allocaton,Deal XYZ,100,,,,',                  // 6: bad type
    'Fund II - Employees Only,Allocation,Fund I,100,,13/40/2026,,', // 7: bad date
    ',Deal,Fund I,,,,,',                                    // 8: no deal
    'Project Nova,,Fund I,,,,,',                            // 9: new deal, no type
  ].join('\n');
  const r = planImport(csv, config);
  assert.equal(r.deals.length, 0);
  assert.deepEqual(r.newDeals, []);
  const all = r.errors.join('\n');
  assert.match(all, /Row 2 \(Project Atlas\): a Deal deal needs its billback customer/);
  assert.match(all, /Fund II: Owners total 90%; they must total 100%/);
  assert.match(all, /Row 5 \(Fund I\): a Fund deal bills 100%/);
  assert.match(all, /Row 6 \(Deal XYZ\): "Allocaton" isn't a billing type/);
  assert.match(all, /Row 7 .*Effective from "13\/40\/2026" isn't a date/);
  assert.match(all, /Row 8: no deal name/);
  assert.match(all, /Project Nova: give a billing type/);
});

test('deals and customers not found are planned as new, to create in Campfire', () => {
  const csv = 'Deal,Billing type,Billback customer,%,Customer email\n' + [
    'Project Nova,Deal,Nova Holdings,,ap@nova.com',
    'Project Orion,Allocation,Fund II Main,50,',
    'Project Orion,Allocation,Orion Co-Invest LP,50,',
    'Fund II,Allocation,Fund II Main,80,',
    'Fund II,Allocation,orion co-invest lp,20,',
  ].join('\n');
  const r = planImport(csv, config);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.newDeals, ['Project Nova', 'Project Orion']);
  assert.deepEqual(r.newCompanies.map((c) => [c.name, c.email]), [['Nova Holdings', 'ap@nova.com'], ['Orion Co-Invest LP', null]]);
  assert.deepEqual(r.deals.map((d) => [d.deal.dealsTag, d.before, d.change]), [
    ['Fund II', 'Allocation · 3 owner rows', 'Changed'], ['Project Nova', 'Not in Campfire yet', 'New deal'], ['Project Orion', 'Not in Campfire yet', 'New deal'],
  ]);
  // The same new company in two deals is one company.
  const orion = r.newCompanies[1].tempId;
  assert.equal(r.deals[0].owners[1].customer.billbackTagId, orion);
  assert.equal(r.deals[2].owners[1].customer.billbackTagId, orion);
  // After Campfire creates them, the real ids go in.
  const out = resolveCreated(r.deals, new Map([[r.deals[1].deal.dealsTagId, 501], [r.deals[2].deal.dealsTagId, 502]]),
    new Map([[r.newCompanies[0].tempId, { name: 'Nova Holdings', billbackTagId: 601, customerId: 701 }], [orion, { name: 'Orion Co-Invest LP', billbackTagId: 602, customerId: 702 }]]));
  assert.deepEqual(out.map((d) => [d.name, d.dealsTagId, d.isNew]), [['Fund II', 1027965, false], ['Project Nova', 501, true], ['Project Orion', 502, true]]);
  assert.equal(out[1].setup.customer.billbackTagId, 601);
  assert.deepEqual(out[2].owners.map((o) => o.customer.billbackTagId), [1027955, 602]);
});

test('a new name close to an existing one is flagged as a likely typo', () => {
  const r = planImport(HEAD + 'Fund 11 - Employees Only,Fund,Fund II Employes Only,,,,,\n', config);
  assert.deepEqual(r.errors, []);
  assert.match(r.warnings.join(' '), /New deal "Fund 11 - Employees Only" looks like the existing deal "Fund II - Employees Only"/);
  assert.match(r.warnings.join(' '), /New company "Fund II Employes Only" \(row 2\) looks like the existing billback customer "Fund II Employees Only"/);
  assert.deepEqual(planImport(HEAD + 'Project Nova,Deal,Nova Holdings,,,,,\n', config).warnings, []);
});

test('overlapping periods are caught; two rows for a Deal deal are refused', () => {
  const overlap = planImport(HEAD + 'Fund II,,Fund II Main,100,,,2026-06-30,\nFund II,,Fund II Co-Invest,100,,2026-06-01,,\n', config);
  assert.match(overlap.errors.join(' '), /Owners total 200% from 2026-06-01/);
  const two = planImport(HEAD + 'Deal XYZ,Deal,Deal XYZ,,,,,\nDeal XYZ,Deal,Fund I,,,,,\n', config);
  assert.match(two.errors.join(' '), /bills one customer, so give it one row/);
});

test('missing columns, empty files and the template', () => {
  assert.match(planImport('Name,Who\nx,y\n', config).errors[0], /"Deal" and "Billback customer"/);
  assert.match(planImport('', config).errors[0], /empty/);
  const t = templateCsv(config);
  assert.match(t.split('\r\n')[0], /^Deal,Billing type,Billback customer,%,\$ amount,Effective from,Effective to,Approver,Customer email$/);
  // The template's own example rows import cleanly.
  assert.deepEqual(planImport(t, config).errors, []);
});

test('reading an upload: multipart file, pasted text, Excel detection', () => {
  const b = 'XyZ';
  const body = Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="csv"\r\n\r\n\r\n--${b}\r\nContent-Disposition: form-data; name="file"; filename="deals.csv"\r\nContent-Type: text/csv\r\n\r\nDeal,Billback customer\r\nFund I,Fund I\r\n\r\n--${b}--\r\n`);
  const u = readUpload(`multipart/form-data; boundary=${b}`, body);
  assert.equal(u.filename, 'deals.csv');
  assert.equal(u.text, 'Deal,Billback customer\r\nFund I,Fund I\r\n');
  const pasted = readUpload('application/x-www-form-urlencoded', Buffer.from(new URLSearchParams({ csv: 'a,b', confirm: 'yes' }).toString()));
  assert.equal(pasted.text, 'a,b');
  assert.equal(pasted.fields.get('confirm'), 'yes');
  assert.ok(looksLikeExcel('PK\u0003\u0004...', 'x.xlsx'));
  assert.ok(!looksLikeExcel('Deal,x', 'x.csv'));
});
