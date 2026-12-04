// How far is every section from Section 104? (shortest path, walking connections)
MATCH hop = ANY SHORTEST (:Section {id: $from})-[:ADJACENT_TO]-{0,8}(sec:Section)
MATCH (sec)-[:PRICED_AS]->(t:PriceTier)
RETURN sec.id AS section, t.code AS tier, length(hop) AS hops, [n IN nodes(hop) | n.id] AS path
ORDER BY hops, section
// params: {"from": "104"}
