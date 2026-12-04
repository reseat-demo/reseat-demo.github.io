import { fresh } from './lib.mjs';
const { q } = fresh();
const RECOMPUTE = `MATCH (s:Seat)
SET s.state = CASE
  WHEN EXISTS { (:Fixture {active: true})-[:KILLS]->(s) } THEN 'killed'
  WHEN EXISTS { (s)<-[:MOVED_TO]-(:Ticket) } THEN 'proposed'
  WHEN EXISTS { (s)<-[:FOR]-(:Ticket) } THEN 'sold'
  WHEN EXISTS { (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s) } THEN 'held'
  ELSE 'free' END`;
let r = q(RECOMPUTE); console.log('recompute', r._ms, r.elapsed_ms, r.error, r.stats.properties_set);
r = q(RECOMPUTE); console.log('recompute2', r._ms, r.error);
console.log(q('MATCH (s:Seat) RETURN s.state AS st, count(*) AS c ORDER BY st').rows);
r = q("MATCH (f:Fixture {id:'FX-S1'}) SET f.active = true"); console.log(r.error);
r = q(RECOMPUTE); console.log('recompute S1', r._ms, r.error);
console.log(q('MATCH (s:Seat) RETURN s.state AS st, count(*) AS c ORDER BY st').rows);
const IMPACT = `MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(t:Ticket)<-[:HAS]-(o:Order)<-[:PLACED]-(c:Customer)
RETURN o.id AS order, c.name AS customer, o.partySize AS party,
       o.needsAccessible AS accessible, o.vip AS vip,
       collect(DISTINCT s.id) AS killedSeats, collect(DISTINCT f.name) AS fixtures
ORDER BY accessible DESC, party DESC, o.placedAt, order`;
r = q(IMPACT); console.log('impact', r._ms, r.error); console.log(r.rows);
// QPP candidate run with inline predicate
for (const k of [2, 4, 6]) {
  const hops = k - 1;
  const CAND = `MATCH (o:Order {id: $orderId})-[:HAS]->(:Ticket)-[:FOR]->(:Seat)-[:IN]->(:Row)-[:IN]->(home:Section)-[:PRICED_AS]->(ht:PriceTier)
WITH DISTINCT o, home, ht LIMIT 1
MATCH hop = ANY SHORTEST (home)-[:ADJACENT_TO]-{0,8}(sec:Section)
MATCH (sec)-[:PRICED_AS]->(tier:PriceTier)
WHERE tier.rank <= ht.rank
MATCH (sec)<-[:IN]-(r:Row)<-[:IN]-(a:Seat)
WHERE a.id IN $own OR (a.state IN ['free', 'proposed'] AND NOT a.id IN $reserved)
MATCH run = (a)((x:Seat)-[:NEXT_TO]->(y:Seat WHERE y.id IN $own OR (y.state IN ['free', 'proposed'] AND NOT y.id IN $reserved))){${hops}}
WITH o, ht, sec, tier, r, hop, nodes(run) AS seats
WHERE CASE WHEN o.needsAccessible THEN seats[0].accessible AND any(s IN seats WHERE s.companion)
      ELSE none(s IN seats WHERE s.accessible OR s.companion) END
RETURN [s IN seats | s.id] AS seats, sec.id AS section, tier.code AS tier,
       length(hop) AS sectionHops, size([s IN seats WHERE s.id IN $own]) AS kept,
       tier.rank = ht.rank AS sameTier, r.order AS rowOrder, [n IN nodes(hop) | n.id] AS hopPath
ORDER BY sectionHops, kept DESC, sameTier DESC, rowOrder, seats[0]
LIMIT 5`;
  for (const [oid, own] of [['O-10004', []], ['O-10006', ['104-S-9', '104-S-10']], ['O-10025', []], ['O-10003', []]]) {
    r = q(CAND, { orderId: oid, own, reserved: [] });
    console.log('k', k, oid, r._ms, r.error, JSON.stringify(r.rows?.slice(0, 2)));
  }
}
