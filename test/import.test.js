import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveConfig } from '../src/setup.js';
import { parseCsv, parseDate, planImport, templateCsv, readUpload, looksLikeExcel } from '../src/import.js';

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
});

test('every problem is reported with its row, and nothing is planned for a broken deal', () => {
  const csv = HEAD + [
    'Project Nope,Deal,Fund I,,,,,',                        // 2: unknown deal
    'Project Atlas,Deal,Fund Nine,,,,,',                    // 3: unknown customer
    'Fund II,Allocation,Fund II Main,60,,,,',               // 4: totals 90%
    'Fund II,Allocation,Fund II Co-Invest,30,,,,',          // 5
    'Fund I,Fund,Fund I,50,,,,',                            // 6: Fund at 50%
    'Deal XYZ,Allocaton,Deal XYZ,100,,,,',                  // 7: bad type
    'Fund II - Employees Only,Allocation,Fund I,100,,13/40/2026,,', // 8: bad date
    ',Deal,Fund I,,,,,',                                    // 9: no deal
  ].join('\n');
  const r = planImport(csv, config);
  assert.equal(r.deals.length, 0);
  const all = r.errors.join('\n');
  assert.match(all, /Row 2: no deal called "Project Nope"/);
  assert.match(all, /Row 3 \(Project Atlas\): no billback customer called "Fund Nine"/);
  assert.match(all, /Fund II: Owners total 90%; they must total 100%/);
  assert.match(all, /Row 6 \(Fund I\): a Fund deal bills 100%/);
  assert.match(all, /Row 7 \(Deal XYZ\): "Allocaton" isn't a billing type/);
  assert.match(all, /Row 8 .*Effective from "13\/40\/2026" isn't a date/);
  assert.match(all, /Row 9: no deal name/);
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
  assert.match(t.split('\r\n')[0], /^Deal,Billing type,Billback customer,%,\$ amount,Effective from,Effective to,Approver$/);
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
