// Full-text search on order notes, then walk to killed seats (affected only)
MATCH (o:Order)
SEARCH o IN (FULLTEXT INDEX order_notes FOR $q LIMIT 500) SCORE AS score
MATCH (o)-[:HAS]->(:Ticket)-[:FOR]->(s:Seat)<-[:KILLS]-(:Fixture {active: true})
RETURN DISTINCT o.id AS order, o.notes AS notes, score
ORDER BY score DESC, order
// params: {"q": "wheelchair"}
