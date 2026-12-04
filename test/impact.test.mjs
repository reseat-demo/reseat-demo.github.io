// US-02: impact of a production change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshService, golden, impactRows, impactSummary, SCENARIOS } from './helpers.mjs';

for (const name of ['S1', 'S2', 'S3']) {
  test(`AC-07 impact for ${name} alone = golden`, () => {
    const svc = freshService();
    svc.setScenarios(SCENARIOS[name]);
    const g = golden(`impact-${name}.json`);
    assert.deepEqual(impactRows(svc), g.rows);
    assert.deepEqual(impactSummary(svc), g.summary);
  });
}

test('AC-07 S1 headline numbers (planted): 7 orders, 21 people, 1 wheelchair party, 24 kills of which 5 unsold', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  assert.deepEqual(impactSummary(svc), { orders: 7, people: 21, accessibleOrders: 1, killed: 24, killedSold: 19, killedUnsold: 5 });
});

test('AC-08 killed unsold seats are counted separately and never appear as affected orders', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1', 'FX-S2', 'FX-S3']);
  const imp = svc.impact();
  const unsold = svc.killSheet().filter((r) => r.order === null).map((r) => r.seat);
  assert.equal(unsold.length, imp.killedUnsold);
  assert.ok(unsold.length > 0);
  const inImpact = new Set(imp.rows.flatMap((r) => r.killedSeats));
  for (const s of unsold) assert.ok(!inImpact.has(s), `${s} should not be in impact`);
});

test('AC-09 S1 on/off restores seat states; 3 cycles give identical impact and hash', () => {
  const svc = freshService();
  const base = svc.stateHash();
  let firstImpact = null, firstHash = null;
  for (let i = 0; i < 3; i++) {
    svc.setScenarios(['FX-S1']);
    const imp = JSON.stringify(impactRows(svc));
    const h = svc.stateHash();
    if (i === 0) { firstImpact = imp; firstHash = h; }
    assert.equal(imp, firstImpact);
    assert.equal(h, firstHash);
    svc.setScenarios([]);
    assert.equal(svc.stateHash(), base);
  }
});

test('AC-10 S1 + S2 = union of effects, no duplicate orders, = golden', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1']);
  const a = impactRows(svc);
  svc.setScenarios(['FX-S2']);
  const b = impactRows(svc);
  svc.setScenarios(['FX-S1', 'FX-S2']);
  const both = impactRows(svc);
  const ids = both.map((r) => r.order);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates');
  assert.deepEqual(new Set(ids), new Set([...a, ...b].map((r) => r.order)));
  assert.deepEqual(both, golden('impact-S1+S2.json').rows);
});

test('AC-10 an order hit by two fixtures appears once and lists both', () => {
  const svc = freshService();
  // custom kill overlapping S1: one seat already killed by S1, one more in the same order
  svc.setScenarios(['FX-S1']);
  const r = svc.customKill('104-S-9 104-S-1');
  assert.ok(r.ok);
  const rows = svc.impact().rows.filter((x) => x.order === 'O-10004' || x.order === 'O-10006');
  const o4 = rows.find((x) => x.order === 'O-10004');
  assert.deepEqual([...o4.fixtures].sort(), ['Camera platform (Sec 104)', 'Custom kill']);
  assert.equal(svc.impact().rows.filter((x) => x.order === 'O-10004').length, 1);
});

test('AC-11 custom kill by pasted ids creates a custom fixture and updates impact', () => {
  const svc = freshService();
  const r = svc.customKill('104-S-1, 104-S-2\n104-A-1');
  assert.ok(r.ok);
  const fx = svc.fixtures().find((f) => f.id === 'FX-CUSTOM');
  assert.equal(fx.kind, 'custom');
  assert.equal(fx.active, true);
  assert.equal(fx.seats, 3);
  const orders = svc.impact().rows.map((x) => x.order);
  assert.ok(orders.includes('O-10004'));
  svc.clearCustom();
  assert.equal(svc.impact().orders, 0);
});

test('AC-11 negative: unknown ids are rejected and nothing changes', () => {
  const svc = freshService();
  const before = svc.stateHash();
  const r = svc.customKill('104-A-1 999-Z-99');
  assert.equal(r.ok, false);
  assert.equal(r.error, 'Unknown seat ids: 999-Z-99');
  assert.equal(svc.stateHash(), before);
  assert.equal(svc.fixtures().some((f) => f.id === 'FX-CUSTOM'), false);
});

test('AC-12 negative: injection text in the seat-id box is an unknown id; node count unchanged', () => {
  const svc = freshService();
  const nodes = svc.info().nodes;
  const before = svc.stateHash();
  const r = svc.customKill("104-A-1'}) DETACH DELETE (n) //");
  assert.equal(r.ok, false);
  assert.match(r.error, /^Unknown seat ids: /);
  assert.equal(svc.info().nodes, nodes);
  assert.equal(svc.stateHash(), before);
  // also a single token with no spaces
  const r2 = svc.customKill("104-A-1'})-[:X]->(m)DETACH_DELETE");
  assert.equal(r2.ok, false);
  assert.equal(svc.info().nodes, nodes);
});
