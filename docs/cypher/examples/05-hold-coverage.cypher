// Sold seats under an active exclusive hold (coverage via section, row or seat)
MATCH p = (h:Hold {active: true, exclusive: true})-[:COVERS]->()<-[:IN*0..2]-(s:Seat)<-[:FOR]-(:Ticket)
RETURN p
ORDER BY s.id
