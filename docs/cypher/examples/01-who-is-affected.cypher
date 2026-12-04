// Who is affected by any active fixture?
// One pattern walks the chain: fixture -> seat <- ticket <- order <- customer.
MATCH (f:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(:Ticket)<-[:HAS]-(o:Order)<-[:PLACED]-(c:Customer)
RETURN o.id AS order, c.name AS customer, o.partySize AS party,
       o.needsAccessible AS wheelchair, collect(s.id) AS killedSeats, collect(DISTINCT f.name) AS fixtures
ORDER BY wheelchair DESC, party DESC, order
