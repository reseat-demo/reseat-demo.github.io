// All Cypher used by Reseat. User input only ever reaches these as
// parameters; the one text-built part is the run length k in candidateQuery,
// a whitelisted integer 1..8 (M-13).

export const RULES_VERSION = 'r3';
export const MAX_PARTY = 8;

export const COUNTS = `MATCH (n) WITH count(n) AS nodes
MATCH ()-[r]->() RETURN nodes, count(r) AS relationships`;

export const VERSION = `CALL dbms.components() YIELD name, versions
WHERE name = 'Relate' RETURN versions[0] AS version`;

// Seat state, materialized in stages (lowest priority first, each anchored).
// killed > proposed > sold > held > free. One statement per stage keeps the
// whole recompute around 100-200 ms on 6,000 seats (SPIKES.md, SP-7).
export const RECOMPUTE_STATE = [
  "MATCH (s:Seat) WHERE s.state <> 'free' SET s.state = 'free'",
  "MATCH (:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat) SET s.state = 'held'",
  "MATCH (s:Seat)<-[:FOR]-(:Ticket) SET s.state = 'sold'",
  "MATCH (s:Seat)<-[:MOVED_TO]-(:Ticket) SET s.state = 'proposed'",
  "MATCH (:Fixture {active: true})-[:KILLS]->(s:Seat) SET s.state = 'killed'",
];

export const SET_FIXTURES = `MATCH (f:Fixture)
SET f.active = f.id IN $active`;

export const UNKNOWN_SEATS = `UNWIND $ids AS id
OPTIONAL MATCH (s:Seat {id: id})
WITH id, s WHERE s IS NULL
RETURN collect(id) AS unknown`;

export const DROP_CUSTOM = `MATCH (f:Fixture {id: 'FX-CUSTOM'}) DETACH DELETE f`;

export const CREATE_CUSTOM = `CREATE (f:Fixture {id: 'FX-CUSTOM', name: 'Custom kill', kind: 'custom', scenario: 'CUSTOM', active: true})
WITH f
UNWIND $ids AS id
MATCH (s:Seat {id: id})
CREATE (f)-[:KILLS]->(s)`;

export const FIXTURES = `MATCH (f:Fixture)
RETURN f.id AS id, f.name AS name, f.kind AS kind, f.scenario AS scenario, f.active AS active,
       f.x AS x, f.y AS y, f.w AS w, f.h AS h,
       COUNT { (f)-[:KILLS]->() } AS seats,
       COUNT { (f)-[:KILLS]->(s:Seat) WHERE EXISTS { (s)<-[:FOR]-(:Ticket) } } AS sold
ORDER BY id`;

export const SEAT_STATES = `MATCH (s:Seat) RETURN s.id AS id, s.state AS state ORDER BY id`;

export const SEAT_GEOMETRY = `MATCH (s:Seat)-[:IN]->(r:Row)-[:IN]->(sec:Section)-[:PRICED_AS]->(t:PriceTier)
RETURN s.id AS id, s.x AS x, s.y AS y, s.accessible AS accessible, s.companion AS companion,
       r.id AS row, sec.id AS section, t.code AS tier
ORDER BY id`;

export const SECTIONS = `MATCH (sec:Section)-[:PRICED_AS]->(t:PriceTier)
RETURN sec.id AS id, sec.name AS name, sec.level AS level, t.code AS tier, t.rank AS rank
ORDER BY id`;

// Who is affected (chain: Fixture -> Seat <- Ticket <- Order <- Customer).
// Sorted by processing order R6.
export const IMPACT = `MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(t:Ticket)<-[:HAS]-(o:Order)<-[:PLACED]-(c:Customer)
MATCH (s)-[:IN]->(:Row)-[:IN]->(sec:Section)-[:PRICED_AS]->(tier:PriceTier)
WITH o, c, sec, tier, collect(DISTINCT s.id) AS killedSeats, collect(DISTINCT f.name) AS fixtures
RETURN o.id AS order, c.id AS customerId, c.name AS customer, c.lang AS lang,
       o.partySize AS party, o.needsAccessible AS accessible, o.vip AS vip,
       o.placedAt AS placedAt, o.notes AS notes, sec.id AS section, tier.code AS tier,
       killedSeats, fixtures
ORDER BY accessible DESC, party DESC, placedAt, order`;

export const KILL_SUMMARY = `MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)
WITH DISTINCT s
RETURN count(s) AS killed,
       count(CASE WHEN EXISTS { (s)<-[:FOR]-(:Ticket) } THEN 1 END) AS killedSold,
       count(CASE WHEN NOT EXISTS { (s)<-[:FOR]-(:Ticket) } THEN 1 END) AS killedUnsold`;

// Kill sheet: every killed seat, with the order holding it (if any).
export const KILL_SHEET = `MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)
OPTIONAL MATCH (s)<-[:FOR]-(:Ticket)<-[:HAS]-(o:Order)
RETURN f.id AS fixture, s.id AS seat,
       CASE WHEN o IS NULL THEN CASE WHEN EXISTS { (:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s) } THEN 'held' ELSE 'free' END ELSE 'sold' END AS stateBefore,
       o.id AS order
ORDER BY fixture, seat`;

// Seats of one order with their state and tier.
export const ORDER_SEATS = `MATCH (o:Order {id: $orderId})-[:HAS]->(t:Ticket)-[:FOR]->(s:Seat)
RETURN t.id AS ticket, s.id AS seat, s.state AS state
ORDER BY ticket`;

// Candidate runs of k seats for one order (R1-R4, R7, R9). k is the only
// text-built value. $own = the order's own seats that are not killed
// (it may keep them); $reserved = seats already given to orders earlier in
// this plan; $tierMode = 'same-or-better' (R2) or 'lower' (suggestion only).
// Re-running it after the plan returns the same list: seats proposed for
// later orders are 'proposed' and not in $reserved, so they still count.
export function candidateQuery(k) {
  const n = Number(k);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PARTY) throw new Error(`run length must be an integer 1-${MAX_PARTY}`);
  const run = n === 1
    ? 'MATCH run = (a)'
    : `MATCH run = (a)((x:Seat)-[:NEXT_TO]->(y:Seat WHERE y.id IN $own OR (y.state IN ['free', 'proposed'] AND NOT y.id IN $reserved))){${n - 1}}`;
  return `// Candidate runs of ${n} seats for one order (rules ${RULES_VERSION})
MATCH (o:Order {id: $orderId})-[:HAS]->(:Ticket)-[:FOR]->(:Seat)-[:IN]->(:Row)-[:IN]->(home:Section)-[:PRICED_AS]->(ht:PriceTier)
WITH DISTINCT o, home, ht LIMIT 1
MATCH hop = ANY SHORTEST (home)-[:ADJACENT_TO]-{0,8}(sec:Section)
MATCH (sec)-[:PRICED_AS]->(tier:PriceTier)
WHERE CASE $tierMode WHEN 'lower' THEN tier.rank > ht.rank ELSE tier.rank <= ht.rank END
MATCH (sec)<-[:IN]-(r:Row)<-[:IN]-(a:Seat)
WHERE a.id IN $own OR (a.state IN ['free', 'proposed'] AND NOT a.id IN $reserved)
${run}
WITH o, ht, sec, tier, r, hop, nodes(run) AS seats
WHERE CASE WHEN o.needsAccessible
        THEN seats[0].accessible AND (size(seats) = 1 OR any(s IN seats WHERE s.companion))
        ELSE none(s IN seats WHERE s.accessible OR s.companion) END
RETURN [s IN seats | s.id] AS seats, sec.id AS section, tier.code AS tier,
       length(hop) AS sectionHops, size([s IN seats WHERE s.id IN $own]) AS kept,
       tier.rank = ht.rank AS sameTier, abs(tier.rank - ht.rank) AS tierDistance, r.order AS rowOrder,
       seats[0].num AS firstNum, [n IN nodes(hop) | n.id] AS hopPath
// R7 (r2): same tier first, then the smallest tier change (smallest upgrade,
// or for a lower-tier suggestion the smallest drop), then section hops, then
// seats kept, then closer to the stage, then section id, then lowest seat
// NUMBER (r3: 4 before 13, not string order).
// (For 'same-or-better' tierDistance equals ordering by tier.rank DESC.)
ORDER BY sameTier DESC, tierDistance, sectionHops, kept DESC, rowOrder, section, firstNum
LIMIT 5`;
}

// For "Needs decision": every k-run reachable from home, counted under the
// first rule it fails (state first, then tier, then accessibility).
export function censusQuery(k) {
  const n = Number(k);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PARTY) throw new Error(`run length must be an integer 1-${MAX_PARTY}`);
  const run = n === 1 ? 'MATCH run = (a)' : `MATCH run = (a)((:Seat)-[:NEXT_TO]->(:Seat)){${n - 1}}`;
  return `// Why no run fits: k-runs by first failing rule (rules ${RULES_VERSION})
MATCH (o:Order {id: $orderId})-[:HAS]->(:Ticket)-[:FOR]->(:Seat)-[:IN]->(:Row)-[:IN]->(home:Section)-[:PRICED_AS]->(ht:PriceTier)
WITH DISTINCT o, home, ht LIMIT 1
MATCH ANY SHORTEST (home)-[:ADJACENT_TO]-{0,8}(sec:Section)
MATCH (sec)-[:PRICED_AS]->(tier:PriceTier)
MATCH (sec)<-[:IN]-(:Row)<-[:IN]-(a:Seat)
${run}
WITH o, ht, tier, nodes(run) AS seats
WITH CASE
  WHEN any(s IN seats WHERE s.state = 'killed') THEN 'killed'
  WHEN any(s IN seats WHERE NOT s.id IN $own AND (s.state = 'sold' OR s.id IN $reserved)) THEN 'taken'
  WHEN any(s IN seats WHERE s.state = 'held') THEN 'hold'
  WHEN tier.rank > ht.rank THEN 'tier'
  WHEN CASE WHEN o.needsAccessible
         THEN NOT (seats[0].accessible AND (size(seats) = 1 OR any(s IN seats WHERE s.companion)))
         ELSE any(s IN seats WHERE s.accessible OR s.companion) END THEN 'accessibility'
  ELSE 'fits' END AS verdict
RETURN verdict, count(*) AS runs
ORDER BY verdict`;
}

export const CREATE_PLAN = `CREATE (p:Plan {id: $planId, scenario: $scenario, rulesVersion: $rulesVersion})`;

export const WRITE_MOVE = `MATCH (p:Plan {id: $planId}), (o:Order {id: $orderId})
CREATE (o)-[:IN_PLAN {rank: $rank}]->(p)
WITH p
UNWIND $moves AS m
MATCH (t:Ticket {id: m.ticket}), (s:Seat {id: m.seat})
CREATE (t)-[:MOVED_TO {plan: $planId}]->(s)
SET s.state = 'proposed'`;

export const WRITE_IN_PLAN = `MATCH (p:Plan {id: $planId}), (o:Order {id: $orderId})
CREATE (o)-[:IN_PLAN {rank: $rank}]->(p)`;

export const WRITE_DECISION = `MATCH (p:Plan {id: $planId}), (o:Order {id: $orderId})
CREATE (o)-[:IN_PLAN {rank: $rank}]->(p)
CREATE (o)-[:NEEDS_DECISION {reason: $reason, detail: $detail}]->(p)`;

export const CLEAR_PLAN = [
  'MATCH ()-[m:MOVED_TO]->() DELETE m',
  'MATCH (p:Plan) DETACH DELETE p',
];

// ---- Why panel paths ----
export const WHY_KILL_CHAIN = `MATCH p = (f:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(:Ticket)<-[:HAS]-(o:Order {id: $orderId})<-[:PLACED]-(:Customer)
RETURN p ORDER BY s.id LIMIT 1`;

export const WHY_RUN = `MATCH (a:Seat {id: $first}), (b:Seat {id: $last})
MATCH p = (a)-[:NEXT_TO]->{0,7}(b)
RETURN p LIMIT 1`;

// ---- Invariant checks (independent of the planner's own output) ----
// Final seat of each ticket of a MOVED order = MOVED_TO target, else its FOR seat.
export const CHECK_R1 = `MATCH (p:Plan)<-[:IN_PLAN]-(o:Order)
WHERE NOT EXISTS { (o)-[:NEEDS_DECISION]->(p) }
MATCH (o)-[:HAS]->(t:Ticket)-[:FOR]->(f:Seat)
OPTIONAL MATCH (t)-[:MOVED_TO]->(m:Seat)
WITH o, collect(coalesce(m, f)) AS seats
UNWIND seats AS s
MATCH (s)-[:IN]->(r:Row)
WITH o, seats, collect(DISTINCT r.id) AS rows
RETURN o.id AS order, size(seats) AS n, size(rows) AS rowCount,
       COUNT { MATCH (a:Seat)-[:NEXT_TO]->(b:Seat) WHERE a IN seats AND b IN seats } AS links
ORDER BY order`;

export const CHECK_FINAL_SEATS = `MATCH (p:Plan)<-[ip:IN_PLAN]-(o:Order)
WHERE NOT EXISTS { (o)-[:NEEDS_DECISION]->(p) }
MATCH (o)-[:HAS]->(t:Ticket)-[:FOR]->(f:Seat)-[:IN]->(:Row)-[:IN]->(:Section)-[:PRICED_AS]->(ot:PriceTier)
OPTIONAL MATCH (t)-[:MOVED_TO]->(m:Seat)
WITH o, ip.rank AS rank, t, f, ot, coalesce(m, f) AS s, m IS NOT NULL AS moved
MATCH (s)-[:IN]->(:Row)-[:IN]->(:Section)-[:PRICED_AS]->(nt:PriceTier)
RETURN o.id AS order, rank, o.needsAccessible AS needsAccessible, t.id AS ticket, f.id AS oldSeat, s.id AS seat, moved,
       ot.rank AS oldRank, nt.rank AS newRank, s.accessible AS accessible, s.companion AS companion,
       EXISTS { (:Fixture {active: true})-[:KILLS]->(s) } AS killed,
       EXISTS { (:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s) } AS held,
       [(s)<-[:FOR]-(:Ticket)<-[:HAS]-(other:Order) WHERE other <> o | other.id] AS soldToOthers
ORDER BY order, ticket`;

// AC-18b (independent of the planner's query): does a run of k exist whose tier
// rank is in ($minRank, $maxRank], within 8 section hops of the order's home,
// with every seat free for this order (free, or proposed later than this order,
// or its own) and obeying R3/R3b?
export function betterRunExists(k) {
  const n = Number(k);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PARTY) throw new Error('bad k');
  const ok = (v) => `(${v}.id IN $own OR (${v}.state IN ['free', 'proposed'] AND NOT ${v}.id IN $reserved))`;
  return `MATCH (o:Order {id: $orderId})-[:HAS]->(:Ticket)-[:FOR]->(:Seat)-[:IN]->(:Row)-[:IN]->(home:Section)
WITH DISTINCT o, home LIMIT 1
MATCH (home)-[:ADJACENT_TO*0..8]-(sec:Section)-[:PRICED_AS]->(t:PriceTier)
WHERE t.rank > $minRank AND t.rank <= $maxRank
WITH DISTINCT o, sec
MATCH (sec)<-[:IN]-(:Row)<-[:IN]-(a:Seat)
MATCH p = (a)${n > 1 ? `-[:NEXT_TO*${n - 1}]->(:Seat)` : ''}
WITH o, nodes(p) AS seats
WHERE all(s IN seats WHERE ${ok('s')})
  AND CASE WHEN o.needsAccessible THEN seats[0].accessible AND (size(seats) = 1 OR any(s IN seats WHERE s.companion))
      ELSE none(s IN seats WHERE s.accessible OR s.companion) END
RETURN count(*) > 0 AS exists`;
}

// ---- Hold pre-flight (S-01) ----
export const PREFLIGHT_SOLD_UNDER_HOLD = `MATCH p = (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat)<-[:FOR]-(:Ticket)<-[:HAS]-(o:Order)
RETURN h.id AS hold, h.kind AS kind, h.holder AS holder, s.id AS seat, o.id AS order,
       [n IN nodes(p) | coalesce(n.id, labels(n)[0])] AS path, p AS chain
ORDER BY seat, hold`;

export const PREFLIGHT_DOUBLE_HOLD = `MATCH (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat)
WITH s, collect(DISTINCT h.id) AS holds
WHERE size(holds) > 1
RETURN s.id AS seat, holds
ORDER BY seat`;

// ---- Search (S-02): full-text + graph traversal in one statement ----
export const SEARCH_ALL = `MATCH (o:Order)
SEARCH o IN (FULLTEXT INDEX order_notes FOR $q LIMIT 500) SCORE AS score
MATCH (c:Customer)-[:PLACED]->(o)
RETURN o.id AS order, c.name AS customer, o.notes AS notes, o.partySize AS party, score,
       EXISTS { (o)-[:HAS]->(:Ticket)-[:FOR]->(:Seat)<-[:KILLS]-(:Fixture {active: true}) } AS affected
ORDER BY score DESC, order LIMIT 50`;

export const SEARCH_AFFECTED = `MATCH (o:Order)
SEARCH o IN (FULLTEXT INDEX order_notes FOR $q LIMIT 500) SCORE AS score
MATCH (c:Customer)-[:PLACED]->(o)-[:HAS]->(:Ticket)-[:FOR]->(:Seat)<-[:KILLS]-(:Fixture {active: true})
RETURN DISTINCT o.id AS order, c.name AS customer, o.notes AS notes, o.partySize AS party, score, true AS affected
ORDER BY score DESC, order LIMIT 50`;
