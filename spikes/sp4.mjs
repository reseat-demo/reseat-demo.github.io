import { fresh } from './lib.mjs';
const { db, q } = fresh();
q("MATCH (f:Fixture) WHERE f.id IN ['FX-S1','FX-S3'] SET f.active = true");
const FT = `MATCH (o:Order)
SEARCH o IN (FULLTEXT INDEX order_notes FOR $q LIMIT 50) SCORE AS score
RETURN o.id AS id, o.notes AS notes, score ORDER BY score DESC, id LIMIT 5`;
for (const s of ['wheelchair', 'Wheelchair', 'birthday', 'عيد', 'عيد ميلاد', 'wheel*', '"', "'", '*', '~', ':', 'a:b', 'zzzz', '']) {
  const r = q(FT, { q: s }); console.log(JSON.stringify(s), r._ms, r.error, r.rows?.length, JSON.stringify(r.rows?.slice(0,2)));
}
const HY = `MATCH (o:Order)
SEARCH o IN (FULLTEXT INDEX order_notes FOR $q LIMIT 50) SCORE AS score
MATCH (o)-[:HAS]->(:Ticket)-[:FOR]->(s:Seat)<-[:KILLS]-(:Fixture {active: true})
RETURN DISTINCT o.id AS id, o.notes AS notes, score ORDER BY score DESC, id`;
let r = q(HY, { q: 'wheelchair' }); console.log('hybrid', r._ms, r.error, r.rows);
r = q(HY, { q: 'عيد' }); console.log('hybrid ar', r._ms, r.error, r.rows);
// #880: ORDER BY over all seats
r = q('MATCH (s:Seat) RETURN s.id ORDER BY s.id SKIP 5900 LIMIT 5'); console.log('#880 order+skip', r._ms, r.error);
// #1163: 2-hop from indexed node: Row has 24 in-edges, Section 20-25 in-edges.
r = q("MATCH (sec:Section {id:'104'})<-[:IN]-(r:Row)<-[:IN]-(s:Seat) RETURN count(s)"); console.log('#1163 2-hop section', r._ms, r.rows);
r = q("MATCH (t:PriceTier {code:'SILVER'})<-[:PRICED_AS]-(sec)<-[:IN]-(r:Row) RETURN count(r)"); console.log('#1163 2-hop tier', r._ms, r.rows);
r = q("MATCH (n) WITH n, COUNT { (n)--() } AS d RETURN max(d) AS maxDegree"); console.log('max degree', r._ms, r.rows);
r = q("MATCH (n) WITH n, COUNT { (n)-->() } AS d RETURN max(d) AS maxOut"); console.log('max out', r._ms, r.rows);
// #1271 ft cost is proportional to index size: 1884 docs
