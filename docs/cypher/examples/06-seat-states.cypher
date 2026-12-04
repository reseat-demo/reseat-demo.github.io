// Seat states by section
MATCH (s:Seat)-[:IN]->(:Row)-[:IN]->(sec:Section)
RETURN sec.id AS section, s.state AS state, count(*) AS seats
ORDER BY section, state
