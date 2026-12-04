// Kill chains as paths (switch to the Path tab)
MATCH p = (:Fixture {active: true})-[:KILLS]->(s:Seat)<-[:FOR]-(:Ticket)<-[:HAS]-(:Order)<-[:PLACED]-(:Customer)
RETURN p
ORDER BY s.id
LIMIT 12
