// US-03 / US-04: the reseat planner and its invariants (rules r1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReseatService } from '../docs/js/core/service.js';
import { freshService, goldenText, planted, SCENARIOS } from './helpers.mjs';

const preCache = new Map();
function preState(name) {
  if (!preCache.has(name)) { const s = freshService(); s.setScenarios(SCENARIOS[name]); preCache.set(name, s); }
  return preCache.get(name);
}
const REASONS = new Set(['NO_RUN_SAME_OR_BETTER_TIER', 'NO_ACCESSIBLE_RUN']);
const PLANS = ['S1', 'S2', 'S3', 'S1+S2+S3'];

// Read-only tests share one planned store per scenario; tests that write use freshPlan.
const cache = new Map();
function planFor(name) {
  if (!cache.has(name)) cache.set(name, freshPlan(name));
  return cache.get(name);
}
function freshPlan(name) {
  const svc = freshService();
  svc.setScenarios(SCENARIOS[name]);
  const impact = svc.impact();
  const plan = svc.plan();
  return { svc, impact, plan };
}

for (const name of PLANS) {
  test(`AC-13 every affected order has exactly one outcome (${name})`, () => {
    const { svc, impact, plan } = planFor(name);
    assert.deepEqual(plan.orders.map((o) => o.order).sort(), impact.rows.map((r) => r.order).sort());
    for (const o of plan.orders) {
      if (o.status === 'MOVED') assert.equal(o.newSeats.length, o.party);
      else { assert.equal(o.status, 'NEEDS_DECISION'); assert.ok(REASONS.has(o.reason), o.reason); }
    }
    // in the graph too: one IN_PLAN per order, NEEDS_DECISION only for those orders
    const g = svc.rows(`MATCH (o:Order)-[:IN_PLAN]->(p:Plan) RETURN o.id AS order, EXISTS { (o)-[:NEEDS_DECISION]->(p) } AS nd ORDER BY order`);
    assert.equal(g.length, plan.orders.length);
    for (const r of g) assert.equal(r.nd, plan.orders.find((o) => o.order === r.order).status === 'NEEDS_DECISION');
  });

  test(`AC-14 R1 checked by a separate Cypher query: moved parties sit together in one row (${name})`, () => {
    const { svc, plan } = planFor(name);
    const rows = svc.checkR1();
    assert.equal(rows.length, plan.orders.filter((o) => o.status === 'MOVED').length);
    for (const r of rows) {
      assert.equal(r.rowCount, 1, `${r.order} in one row`);
      assert.equal(r.links, r.n - 1, `${r.order} consecutive by NEXT_TO`);
    }
  });

  test(`AC-15 R2-R5 hold, checked from the graph (${name})`, () => {
    const { svc, plan } = planFor(name);
    const rows = svc.finalSeats();
    const seen = new Map();
    for (const r of rows) {
      assert.ok(r.newRank <= r.oldRank, `R2 ${r.order} ${r.seat} tier`);
      assert.equal(r.killed, false, `R4 ${r.seat} not killed`);
      assert.equal(r.held, false, `R4 ${r.seat} not held`);
      assert.deepEqual(r.soldToOthers, [], `R5 ${r.seat} not another order's seat`);
      assert.ok(!seen.has(r.seat) || seen.get(r.seat) === r.order, `R5 ${r.seat} used twice`);
      seen.set(r.seat, r.order);
    }
    // R3: accessible orders start on an accessible seat and include a companion seat; others use neither
    for (const o of plan.orders.filter((x) => x.status === 'MOVED')) {
      const mine = rows.filter((r) => r.order === o.order);
      const first = mine.find((r) => r.seat === o.newSeats[0]);
      if (o.accessible) {
        assert.equal(first.accessible, true, `R3 ${o.order}`);
        assert.ok(mine.some((r) => r.companion), `R3 companion ${o.order}`);
      } else {
        assert.ok(mine.every((r) => !r.accessible && !r.companion), `R3b ${o.order}`);
      }
    }
    // R4 at the moment of assignment: every moved-to seat was free (or the order's own) before the plan
    const pre = preState(name);
    const states = new Map(pre.seatStates().map((s) => [s.id, s.state]));
    for (const o of plan.orders.filter((x) => x.status === 'MOVED')) {
      for (const s of o.newSeats) {
        const own = o.oldSeats.includes(s);
        assert.ok(own ? states.get(s) === 'sold' : states.get(s) === 'free', `R4 ${o.order} ${s} was ${states.get(s)}`);
      }
    }
  });

  test(`AC-16 processing order (R6) and preference (R7): plan = golden (${name})`, () => {
    const { plan } = planFor(name);
    assert.equal(ReseatService.planJson(plan) + '\n', goldenText(`plan-${name}.json`));
  });
}

test('AC-16 R6 processing order: accessible first, then larger parties, then placedAt, then id', () => {
  const { plan, impact } = planFor('S1+S2+S3');
  const byId = new Map(impact.rows.map((r) => [r.order, r]));
  const key = (o) => { const r = byId.get(o.order); return [r.accessible ? 0 : 1, -r.party, r.placedAt, r.order]; };
  const cmp = (a, b) => { for (let i = 0; i < a.length; i++) { if (a[i] < b[i]) return -1; if (a[i] > b[i]) return 1; } return 0; };
  for (let i = 1; i < plan.orders.length; i++) {
    assert.equal(cmp(key(plan.orders[i - 1]), key(plan.orders[i])), -1, `rank ${i} before rank ${i + 1}`);
    assert.equal(plan.orders[i].rank, i + 1);
  }
});

test('AC-17 R8: planner twice from a fresh load gives byte-identical plan JSON', () => {
  const a = ReseatService.planJson(freshPlan('S1+S2+S3').plan);
  const b = ReseatService.planJson(freshPlan('S1+S2+S3').plan);
  assert.equal(a, b);
});

test('AC-18 planted party that only fits at a lower tier: NEEDS_DECISION + suggestion, no MOVED_TO', () => {
  const { svc, plan } = planFor('S1');
  const o = plan.orders.find((x) => x.order === planted['S1-party6']);
  assert.equal(o.status, 'NEEDS_DECISION');
  assert.equal(o.reason, 'NO_RUN_SAME_OR_BETTER_TIER');
  assert.ok(o.suggestion, 'has a suggestion');
  assert.equal(o.suggestion.tier, 'SILVER');
  assert.equal(o.suggestion.seats.length, 6);
  const moved = svc.rows('MATCH (:Order {id: $id})-[:HAS]->(:Ticket)-[m:MOVED_TO]->() RETURN count(m) AS n', { id: o.order })[0].n;
  assert.equal(moved, 0);
});

test('AC-19 planted wheelchair order whose only same-tier runs lack an accessible seat: NO_ACCESSIBLE_RUN', () => {
  const { plan } = planFor('S3');
  const o = plan.orders.find((x) => x.order === planted['S3-wheelchair5']);
  assert.equal(o.status, 'NEEDS_DECISION');
  assert.equal(o.reason, 'NO_ACCESSIBLE_RUN');
  // same-tier runs of 5 exist; they fail only on accessibility
  assert.ok(o.census.accessibility > 0);
  assert.equal(o.census.fits ?? 0, 0);
});

test('AC-20 a free-looking block under a section-level sponsor hold is never proposed', () => {
  const { svc, plan } = planFor('S3');
  const in110 = plan.orders.flatMap((o) => o.newSeats).filter((s) => s.startsWith('110-'));
  assert.deepEqual(in110, []);
  // the hold covers the section, not the seats directly
  const direct = svc.rows("MATCH (:Hold {id: 'H-SPONSOR-110'})-[:COVERS]->(x) RETURN labels(x)[0] AS l")[0].l;
  assert.equal(direct, 'Section');
  // control: with the hold switched off, the same scenario does use Section 110
  const ctl = freshService();
  ctl.run("MATCH (h:Hold {id: 'H-SPONSOR-110'}) SET h.active = false");
  ctl.setScenarios(['FX-S3']);
  const ctlSeats = ctl.plan().orders.flatMap((o) => o.newSeats).filter((s) => s.startsWith('110-'));
  assert.ok(ctlSeats.length > 0, 'without the hold, 110 is the nearest same-tier block');
});

test('AC-21 Clear plan removes MOVED_TO / NEEDS_DECISION and restores seat states', () => {
  const svc = freshService();
  svc.setScenarios(['FX-S1', 'FX-S2', 'FX-S3']);
  const before = svc.stateHash();
  svc.plan();
  assert.notEqual(svc.stateHash(), before);
  svc.clearPlan();
  assert.equal(svc.stateHash(), before);
  const left = svc.rows('MATCH ()-[r:MOVED_TO|NEEDS_DECISION|IN_PLAN]->() RETURN count(r) AS n')[0].n;
  assert.equal(left, 0);
});

test('AC-24 the Why query + params re-run after the plan return the same candidate list', () => {
  const { svc, plan } = planFor('S1+S2+S3');
  for (const o of plan.orders) {
    const why = svc.why(o.order);
    const again = svc.rows(why.query, why.params);
    if (o.status === 'MOVED') assert.deepEqual(again, o.candidates, o.order);
    else assert.deepEqual(again, [], o.order);
  }
});

test('AC-23 Why returns the three paths for the S1 wheelchair party', () => {
  const { svc } = planFor('S1');
  const why = svc.why(planted['S1-wheelchair']);
  const labels = why.killChain.filter((x) => x.kind === 'node').map((n) => n.labels[0]);
  assert.deepEqual(labels, ['Fixture', 'Seat', 'Ticket', 'Order', 'Customer']);
  const run = why.run.filter((x) => x.kind === 'node').map((n) => n.properties.id);
  assert.deepEqual(run, ['105-U-1', '105-U-2']);
  assert.deepEqual(why.hopPath, ['104', '105']);
});

test('AC-25 NEEDS_DECISION shows rejected candidate runs per rule', () => {
  const { plan } = planFor('S1+S2+S3');
  for (const o of plan.orders.filter((x) => x.status === 'NEEDS_DECISION')) {
    assert.ok(o.census, o.order);
    for (const k of Object.keys(o.census)) assert.ok(['killed', 'taken', 'hold', 'tier', 'accessibility', 'fits'].includes(k), k);
    assert.equal(o.census.fits ?? 0, 0, `${o.order}: nothing fits`);
    assert.ok((o.census.taken ?? 0) > 0 && (o.census.hold ?? 0) > 0);
  }
  const p6 = plan.orders.find((x) => x.order === planted['S1-party6']);
  assert.ok(p6.census.tier > 0, 'some runs fail only on tier');
});

test('R1 keep rule: a partly killed party keeps its unaffected seats when the whole party fits around them', () => {
  const { plan } = planFor('S1');
  const o = plan.orders.find((x) => x.order === planted['S1-partial']);
  assert.equal(o.status, 'MOVED');
  assert.equal(o.kept, 2);
  assert.deepEqual(o.newSeats, ['104-S-9', '104-S-10', '104-S-11', '104-S-12']);
  assert.deepEqual(o.moves.map((m) => m.from).sort(), ['104-S-7', '104-S-8']);
});

test('S1 story: wheelchair party moves one section over to an accessible + companion pair', () => {
  const { plan } = planFor('S1');
  const o = plan.orders.find((x) => x.order === planted['S1-wheelchair']);
  assert.equal(o.rank, 1);
  assert.equal(o.status, 'MOVED');
  assert.deepEqual(o.newSeats, ['105-U-1', '105-U-2']);
  assert.equal(o.sectionHops, 1);
});

test('M-13 run length k is the only text-built value and is whitelisted 1-8', async () => {
  const { candidateQuery, censusQuery } = await import('../docs/js/core/queries.js');
  for (const bad of [0, 9, 2.5, '4}) DETACH DELETE (n) //', null, -1]) {
    assert.throws(() => candidateQuery(bad));
    assert.throws(() => censusQuery(bad));
  }
  assert.match(candidateQuery(4), /\{3\}/);
});

// ---- Draft 2 (rules r2) ----

test('AC-07b the impact list is unchanged after Propose reseats (same rows, same order)', () => {
  const svc = freshService();
  svc.setScenarios(SCENARIOS['S1+S2+S3']);
  const before = JSON.stringify(svc.impact().rows);
  svc.plan();
  assert.equal(JSON.stringify(svc.impact().rows), before);
});

for (const name of PLANS) {
  test(`AC-18b R7 r2: no upgrade while a same-tier run exists; every upgrade is the smallest (${name})`, async () => {
    const { betterRunExists } = await import('../docs/js/core/queries.js');
    const { svc, plan } = planFor(name);
    const rank = Object.fromEntries(svc.rows('MATCH (t:PriceTier) RETURN t.code AS c, t.rank AS r').map((x) => [x.c, x.r]));
    for (const o of plan.orders.filter((x) => x.status === 'MOVED' && x.newTier !== x.oldTier)) {
      // independent query (variable-length NEXT_TO, not the planner's QPP): any run in a
      // tier between the new tier (exclusive) and the original tier (inclusive)?
      const p = { orderId: o.order, own: o.params.own, reserved: o.params.reserved, minRank: rank[o.newTier], maxRank: rank[o.oldTier] };
      const r = svc.rows(betterRunExists(o.party), p)[0];
      assert.equal(r.exists, false, `${o.order} upgraded to ${o.newTier} although a closer-tier run exists`);
    }
  });
}

test('AC-18b S3: the four Silver parties from 109 stay Silver in 101-103; no upgrades', () => {
  const { plan } = planFor('S3');
  assert.equal(plan.summary.upgraded, 0);
  for (const id of ['O-10007', 'O-10008', 'O-10009', 'O-10010']) {
    const o = plan.orders.find((x) => x.order === id);
    assert.equal(o.status, 'MOVED', id);
    assert.equal(o.newTier, 'SILVER', id);
    assert.ok(['101', '102', '103'].includes(o.newSection), `${id} in ${o.newSection}`);
  }
});

test('AC-18b control: the independent check does see a same-tier run when one exists', async () => {
  const { betterRunExists } = await import('../docs/js/core/queries.js');
  const svc = freshService();
  svc.setScenarios(['FX-S3']);
  // before planning, 101-103 hold free Silver runs of 4 for O-10007 (home 109, Silver = rank 3)
  const r = svc.rows(betterRunExists(4), { orderId: 'O-10007', own: [], reserved: [], minRank: 2, maxRank: 3 })[0];
  assert.equal(r.exists, true);
});

for (const name of PLANS) {
  test(`AC-18c R3b: no order without needsAccessible gets an accessible or companion seat (${name})`, () => {
    const { svc } = planFor(name);
    const bad = svc.rows(`MATCH (o:Order {needsAccessible: false})-[:HAS]->(:Ticket)-[:MOVED_TO]->(s:Seat)
      WHERE s.accessible OR s.companion RETURN o.id AS order, s.id AS seat`);
    assert.deepEqual(bad, []);
  });
}

for (const name of PLANS) {
  test(`AC-18 / R9 suggestions never overlap each other or moved seats, use the smallest tier drop, and replay (${name})`, async () => {
    const { betterRunExists } = await import('../docs/js/core/queries.js');
    const { svc, plan } = planFor(name);
    const moved = new Set(plan.orders.flatMap((o) => (o.moves ?? []).map((m) => m.seat)));
    const seen = new Map();
    const rank = Object.fromEntries(svc.rows('MATCH (t:PriceTier) RETURN t.code AS c, t.rank AS r').map((x) => [x.c, x.r]));
    for (const o of plan.orders.filter((x) => x.suggestion)) {
      for (const s of o.suggestion.seats) {
        assert.ok(!moved.has(s), `${o.order} suggestion ${s} is a moved seat`);
        assert.ok(!seen.has(s), `${o.order} and ${seen.get(s)} share ${s}`);
        seen.set(s, o.order);
      }
      // smallest available tier drop: no run in a tier between the original (exclusive)
      // and the suggestion (exclusive), checked by the independent query
      assert.ok(rank[o.suggestion.tier] > rank[o.oldTier], `${o.order} suggestion is lower tier`);
      const sp = o.suggestionParams;
      const between = svc.rows(betterRunExists(o.party), { orderId: o.order, own: sp.own, reserved: sp.reserved, minRank: rank[o.oldTier], maxRank: rank[o.suggestion.tier] - 1 })[0];
      assert.equal(between.exists, false, `${o.order}: a smaller tier drop was available`);
      // replay: the stored suggestion query + params give the same first row
      const again = svc.rows(o.query, o.suggestionParams)[0];
      assert.deepEqual(again.seats, o.suggestion.seats, o.order);
      // advisory only: no MOVED_TO for a needs-decision order
      const n = svc.rows('MATCH (:Order {id: $id})-[:HAS]->(:Ticket)-[m:MOVED_TO]->() RETURN count(m) AS n', { id: o.order })[0].n;
      assert.equal(n, 0);
    }
  });
}

test('R9 S2: the two Platinum parties of 6 get different suggestions', () => {
  const { plan } = planFor('S2');
  const a = plan.orders.find((x) => x.order === 'O-10250').suggestion.seats;
  const b = plan.orders.find((x) => x.order === 'O-10242').suggestion.seats;
  assert.equal(a.filter((s) => b.includes(s)).length, 0);
});

// ---- QA rule points (rules r3) ----

for (const name of PLANS) {
  test(`R7 r3 (QA R-a): ties in the same row are broken by seat NUMBER, not string order (${name})`, () => {
    const { plan } = planFor(name);
    const keys = ['sameTier', 'tierDistance', 'sectionHops', 'kept', 'rowOrder', 'section'];
    for (const o of plan.orders.filter((x) => x.status === 'MOVED')) {
      const c = o.candidates;
      for (let i = 1; i < c.length; i++) {
        if (keys.every((k) => c[i][k] === c[i - 1][k])) assert.ok(c[i - 1].firstNum <= c[i].firstNum, `${o.order}: ${c[i - 1].seats[0]} before ${c[i].seats[0]}`);
      }
    }
  });
}

test('R7 r3 (QA R-a): S2 O-10056 gets FL-A·H·4–5 (4 before 13)', () => {
  const { plan } = planFor('S2');
  assert.deepEqual(plan.orders.find((x) => x.order === 'O-10056').newSeats, ['FL-A-H-4', 'FL-A-H-5']);
});

test('R3 (QA R-d): a wheelchair party of 1 gets one accessible seat, no companion seat needed', () => {
  const svc = freshService();
  // a synthetic single wheelchair user on the free 104 platform seat 104-U-3 (killed by S1)
  svc.run(`MATCH (s:Seat {id: '104-U-3'})
    CREATE (:Customer {id: 'C-TEST', name: 'Test Single', lang: 'en'})-[:PLACED]->(o:Order {id: 'O-TEST1', placedAt: '2026-08-01T00:00:00Z', partySize: 1, notes: '', vip: false, needsAccessible: true})-[:HAS]->(:Ticket {id: 'T-TEST1'})-[:FOR]->(s)`);
  svc.setScenarios(['FX-S1']);
  const o = svc.plan().orders.find((x) => x.order === 'O-TEST1');
  assert.equal(o.status, 'MOVED');
  assert.equal(o.newSeats.length, 1);
  const seat = svc.rows('MATCH (s:Seat {id: $id}) RETURN s.accessible AS a', { id: o.newSeats[0] })[0];
  assert.equal(seat.a, true);
});

test('CSV (QA m10): Needs-decision rows carry the suggested block and tier', () => {
  const { svc, plan } = planFor('S1');
  const csv = svc.planCsv();
  const lines = csv.slice(1).trimEnd().split('\r\n');
  const head = lines[0].split(',');
  assert.deepEqual(head.slice(-3), ['suggested_seats', 'suggested_tier', 'notice']);
  const nd = plan.orders.find((x) => x.status === 'NEEDS_DECISION');
  assert.ok(lines.some((l) => l.startsWith(nd.order) && l.includes(`${nd.suggestion.seats.join(' ')},SILVER,`)));
  assert.ok(csv.includes('(Gold)') && !csv.includes('(GOLD)'), 'notice uses the tier name');
});

// ---- Draft 3 wording: say why a Needs-decision party has no suggestion ----

test('Draft 3: a Needs-decision party in the lowest tier says "No lower tier exists" (O-10035, S3)', async () => {
  const { noSuggestionText } = await import('../docs/js/app/format.js');
  const { svc, plan } = planFor('S3');
  const o = plan.orders.find((x) => x.order === planted['S3-wheelchair5']);
  assert.equal(o.status, 'NEEDS_DECISION');
  assert.equal(o.oldTier, 'SILVER');
  assert.equal(o.suggestion, null);
  assert.equal(o.noSuggestion, 'NO_LOWER_TIER');
  assert.equal(noSuggestionText(o), 'No lower tier exists');
  const detail = svc.rows('MATCH (:Order {id: $id})-[d:NEEDS_DECISION]->(:Plan) RETURN d.detail AS detail', { id: o.order })[0].detail;
  assert.match(detail, /no lower tier exists$/);
});

test('Draft 3: orders with a suggestion, or that moved, show no such text', async () => {
  const { noSuggestionText } = await import('../docs/js/app/format.js');
  const { plan } = planFor('S1');
  const p6 = plan.orders.find((x) => x.order === planted['S1-party6']);
  assert.ok(p6.suggestion);
  assert.equal(p6.noSuggestion, null);
  assert.equal(noSuggestionText(p6), null);
  for (const o of plan.orders.filter((x) => x.status === 'MOVED')) assert.equal(noSuggestionText(o), null);
  // lower tiers exist but nothing is free there: the other wording
  assert.equal(noSuggestionText({ status: 'NEEDS_DECISION', suggestion: null, noSuggestion: 'NO_FREE_LOWER_RUN' }), 'No lower-tier option either');
});

test('QA r2-m4: a wheelchair party of 1 is never told it needs a companion seat', async () => {
  const { reasonText } = await import('../docs/js/app/format.js');
  assert.doesNotMatch(reasonText({ reason: 'NO_ACCESSIBLE_RUN', party: 1 }), /companion/i);
  assert.match(reasonText({ reason: 'NO_ACCESSIBLE_RUN', party: 2 }), /companion/);
  // decision detail in the graph: a single wheelchair user whose only Gold+ accessible seats are all taken
  const svc = freshService();
  svc.run(`MATCH (s:Seat {id: '104-U-3'})
    CREATE (:Customer {id: 'C-TEST2', name: 'Test Single', lang: 'en'})-[:PLACED]->(o:Order {id: 'O-TEST2', placedAt: '2026-08-01T00:00:00Z', partySize: 1, notes: '', vip: false, needsAccessible: true})-[:HAS]->(:Ticket {id: 'T-TEST2'})-[:FOR]->(s)`);
  // kill every free accessible seat in Gold and Platinum sections, plus S1
  const free = svc.rows(`MATCH (s:Seat {accessible: true})-[:IN]->(:Row)-[:IN]->(:Section)-[:PRICED_AS]->(t:PriceTier)
    WHERE t.rank <= 2 AND s.state = 'free' AND NOT s.id STARTS WITH '104-U-' RETURN collect(s.id) AS ids`)[0].ids;
  svc.setScenarios(['FX-S1']);
  assert.ok(svc.customKill(free.join(' ')).ok);
  const o = svc.plan().orders.find((x) => x.order === 'O-TEST2');
  assert.equal(o.reason, 'NO_ACCESSIBLE_RUN');
  assert.doesNotMatch(o.detail, /companion/);
  assert.match(o.detail, /on an accessible seat/);
});
