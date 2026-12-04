import { fresh } from './lib.mjs';
const { db, q } = fresh();
q("MATCH (f:Fixture {id:'FX-S1'}) SET f.active = true");
const STEPS = [
  "MATCH (s:Seat) WHERE s.state <> 'free' SET s.state = 'free'",
  "MATCH (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat) SET s.state = 'held'",
  "MATCH (s:Seat)<-[:FOR]-(:Ticket) SET s.state = 'sold'",
  "MATCH (s:Seat)<-[:MOVED_TO]-(:Ticket) SET s.state = 'proposed'",
  "MATCH (:Fixture {active: true})-[:KILLS]->(s:Seat) SET s.state = 'killed'",
];
for (let i = 0; i < 3; i++) {
  const t = performance.now();
  for (const s of STEPS) { const r = q(s); if (r.error) console.log(r.error); if (i==0) console.log(r._ms, s.slice(0,60)); }
  console.log('total', (performance.now() - t).toFixed(0));
}
console.log(q('MATCH (s:Seat) RETURN s.state AS st, count(*) AS c ORDER BY st').rows);
// alternative: delta-only approach: only seats touched
const t = performance.now();
const r = q("MATCH (:Fixture {id:'FX-S1'})-[:KILLS]->(s:Seat) SET s.state = CASE WHEN EXISTS { (:Fixture {active: true})-[:KILLS]->(s) } THEN 'killed' WHEN EXISTS { (s)<-[:MOVED_TO]-(:Ticket) } THEN 'proposed' WHEN EXISTS { (s)<-[:FOR]-(:Ticket) } THEN 'sold' WHEN EXISTS { (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s) } THEN 'held' ELSE 'free' END");
console.log('delta', r._ms, r.error);
// script version
const t2 = performance.now(); const env = db.executeScript(STEPS.join(';\n') + ';', null); console.log('script', (performance.now()-t2).toFixed(0), env.length);
