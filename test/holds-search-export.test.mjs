// US-05 pre-flight, US-09 search, US-07 export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshService, golden, goldenText } from './helpers.mjs';
import { PLAN_COLUMNS, KILL_COLUMNS, BOM } from '../docs/js/core/csv.js';

test('AC-26 pre-flight: sold seats under an active exclusive hold, with coverage path = golden', () => {
  const pf = freshService().preflight();
  assert.deepEqual(pf.soldUnderHold.map(({ chain, ...r }) => r), golden('preflight.json').soldUnderHold);
  for (const r of pf.soldUnderHold) assert.equal(r.chain.filter((x) => x.kind === 'node').length, r.path.length);
  assert.equal(pf.soldUnderHold.length, 2);
  const viaSection = pf.soldUnderHold.find((r) => r.hold === 'H-SPONSOR-110');
  const viaRow = pf.soldUnderHold.find((r) => r.hold === 'H-PROD-106A');
  assert.deepEqual(viaSection.path.slice(0, 4), ['H-SPONSOR-110', '110', '110-A', '110-A-1']);
  assert.deepEqual(viaRow.path.slice(0, 3), ['H-PROD-106A', '106-A', '106-A-12']);
});

test('AC-27 pre-flight: seats under two active exclusive holds = golden (1 planted)', () => {
  const pf = freshService().preflight();
  assert.deepEqual(pf.doubleHold, golden('preflight.json').doubleHold);
  assert.equal(pf.doubleHold.length, 1);
});

test('AC-28 negative: an inactive hold or a non-exclusive hold over sold seats gives no conflict', () => {
  const svc = freshService();
  const holds = new Set(svc.preflight().soldUnderHold.map((r) => r.hold));
  // both of these really do cover sold seats
  for (const id of ['H-OLD-105C', 'H-ACC-107']) {
    const sold = svc.rows('MATCH (:Hold {id: $id})-[:COVERS]->()<-[:IN*0..2]-(s:Seat)<-[:FOR]-(:Ticket) RETURN count(s) AS n', { id })[0].n;
    assert.ok(sold > 0, `${id} covers sold seats`);
    assert.equal(holds.has(id), false, `${id} must not conflict`);
  }
});

test('AC-39 search "wheelchair", affected only, under S1 = golden', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  const r = svc.search('wheelchair', true);
  assert.ok(r.ok);
  assert.deepEqual(r.rows.map(({ score, ...x }) => x), golden('search-wheelchair-affected-S1.json'));
  // without the filter there are many more
  assert.ok(svc.search('wheelchair', false).rows.length > r.rows.length);
  // Arabic note text is indexed
  svc.setScenarios(['FX-S3']);
  assert.deepEqual(svc.search('عيد', true).rows.map((x) => x.order), ['O-10009']);
});

test('AC-40 negative: short queries and special characters never throw', () => {
  const svc = freshService();
  assert.deepEqual(svc.search('', true), { ok: false, error: 'Type at least 2 characters' });
  assert.deepEqual(svc.search(' a ', false), { ok: false, error: 'Type at least 2 characters' });
  for (const q of ['""', "''", '**', '~~', '::', 'a:b', 'wheel"chair', "o'neil", 'x~', '(((', 'AND OR']) {
    const r = svc.search(q, false);
    assert.equal(typeof r.ok, 'boolean', q);
    if (!r.ok) assert.equal(typeof r.error, 'string');
  }
  assert.equal(svc.info().nodes > 0, true);
});

test('AC-33 plan CSV: columns, one row per affected order, UTF-8 BOM, = golden for S1', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1', 'FX-S2', 'FX-S3']);
  const plan = svc.plan();
  const csv = svc.planCsv();
  assert.ok(csv.startsWith(BOM));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], PLAN_COLUMNS.join(','));
  assert.deepEqual(lines[0].split(',').slice(0, 10), ['order', 'customer', 'lang', 'party', 'old_seats', 'new_seats', 'old_tier', 'new_tier', 'status', 'reason']);
  assert.equal(lines.length - 1, plan.orders.length);
  const s1 = freshService();
  s1.setScenarios(['FX-S1']);
  s1.plan();
  assert.equal(s1.planCsv(), goldenText('plan-S1.csv'));
});

test('AC-33 Arabic customer names survive the CSV', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1', 'FX-S2', 'FX-S3']);
  const plan = svc.plan();
  const ar = plan.orders.filter((o) => o.lang === 'ar');
  assert.ok(ar.length > 0, 'some affected customers have Arabic names');
  const csv = svc.planCsv();
  for (const o of ar) assert.ok(csv.includes(o.customer), o.customer);
});

test('AC-34 kill sheet lists every killed seat with fixture, seat, state_before, order', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  const csv = svc.killSheetCsv();
  assert.equal(csv, goldenText('killsheet-S1.csv'));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], KILL_COLUMNS.join(','));
  assert.equal(lines.length - 1, svc.impact().killed);
});

test('AC-35 each MOVED row has a notice from the fixed template; others none (English only, v1)', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  const plan = svc.plan();
  const csv = svc.planCsv();
  for (const o of plan.orders) {
    if (o.status === 'MOVED') assert.ok(csv.includes(`affects your booking ${o.order}. Your party of ${o.party} has new seats together: ${o.newSeats.join(', ')}`), o.order);
  }
  const nd = csv.split('\r\n').find((l) => l.includes('NEEDS_DECISION'));
  assert.ok(nd.endsWith(','), 'no notice for a needs-decision row');
});

test('CSV cells cannot start a spreadsheet formula', async () => {
  const { csvCell } = await import('../docs/js/core/csv.js');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1'), "'+1");
});
