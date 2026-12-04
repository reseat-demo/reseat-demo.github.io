// Free runs of 4 adjacent seats in Section 104 (quantified path pattern)
MATCH (:Section {id: $section})<-[:IN]-(r:Row)<-[:IN]-(a:Seat {state: 'free'})
MATCH run = (a)((:Seat)-[:NEXT_TO]->(:Seat {state: 'free'})){3}
RETURN r.id AS row, [s IN nodes(run) | s.id] AS seats
ORDER BY r.order, seats[0]
// params: {"section": "104"}
