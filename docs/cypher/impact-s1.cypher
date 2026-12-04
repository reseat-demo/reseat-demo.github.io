// CLI check (S-03): switch on S1, recompute seat state, list the impact.
// relate -d reseat.rl --json < docs/cypher/impact-s1.cypher
MATCH (f:Fixture) SET f.active = (f.id = 'FX-S1');
MATCH (s:Seat) WHERE s.state <> 'free' SET s.state = 'free';
MATCH (:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat) SET s.state = 'held';
MATCH (s:Seat)<-[:FOR]-(:Ticket) SET s.state = 'sold';
MATCH (s:Seat)<-[:MOVED_TO]-(:Ticket) SET s.state = 'proposed';
MATCH (:Fixture {active: true})-[:KILLS]->(s:Seat) SET s.state = 'killed';
MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(t:Ticket)<-[:HAS]-(o:Order)<-[:PLACED]-(c:Customer)
WITH o, c, collect(DISTINCT s.id) AS killedSeats
RETURN o.id AS order, c.name AS customer, o.partySize AS party, o.needsAccessible AS accessible, killedSeats
ORDER BY accessible DESC, party DESC, o.placedAt, order;
