// The current plan: where each moved ticket goes (run "Propose reseats" first)
MATCH p = (o:Order)-[:HAS]->(t:Ticket)-[:MOVED_TO]->(s:Seat)
RETURN p
ORDER BY o.id, t.id
LIMIT 20
