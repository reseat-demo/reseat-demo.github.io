// Reseat: load the synthetic Corniche Arena graph from one parameter, $venue
// (docs/data/venue.json). Same file for the browser, the tests and the CLI:
//   relate -d reseat.rl --fetch-params venue=docs/data/venue.json < docs/cypher/load.cypher
CREATE INDEX seat_id IF NOT EXISTS FOR (s:Seat) ON (s.id);
CREATE INDEX row_id IF NOT EXISTS FOR (r:Row) ON (r.id);
CREATE INDEX section_id IF NOT EXISTS FOR (s:Section) ON (s.id);
CREATE INDEX order_id IF NOT EXISTS FOR (o:Order) ON (o.id);
CREATE INDEX ticket_id IF NOT EXISTS FOR (t:Ticket) ON (t.id);
CREATE INDEX customer_id IF NOT EXISTS FOR (c:Customer) ON (c.id);
CREATE INDEX fixture_id IF NOT EXISTS FOR (f:Fixture) ON (f.id);
CREATE INDEX hold_id IF NOT EXISTS FOR (h:Hold) ON (h.id);
CREATE INDEX tier_code IF NOT EXISTS FOR (t:PriceTier) ON (t.code);
CREATE INDEX seat_state IF NOT EXISTS FOR (s:Seat) ON (s.state);
CREATE FULLTEXT INDEX order_notes IF NOT EXISTS FOR (o:Order) ON EACH [o.notes];
CREATE (:Venue {id: $venue.venue.id, name: $venue.venue.name});
UNWIND $venue.tiers AS t CREATE (:PriceTier {code: t.code, name: t.name, rank: t.rank, price: t.price});
UNWIND $venue.sections AS s
  MATCH (v:Venue {id: $venue.venue.id}), (t:PriceTier {code: s.tier})
  CREATE (v)<-[:IN]-(:Section {id: s.id, level: s.level, name: s.name})-[:PRICED_AS]->(t);
UNWIND $venue.adjacency AS a
  MATCH (x:Section {id: a[0]}), (y:Section {id: a[1]})
  CREATE (x)-[:ADJACENT_TO]->(y);
UNWIND $venue.rows AS r
  MATCH (sec:Section {id: r.section})
  CREATE (:Row {id: r.id, letter: r.letter, order: r.order})-[:IN]->(sec);
UNWIND $venue.seats AS s
  MATCH (r:Row {id: s.row})
  CREATE (:Seat {id: s.id, num: s.num, accessible: s.accessible, companion: s.companion, x: s.x, y: s.y, state: 'free'})-[:IN]->(r);
UNWIND $venue.nextTo AS p
  MATCH (a:Seat {id: p[0]}), (b:Seat {id: p[1]})
  CREATE (a)-[:NEXT_TO]->(b);
UNWIND $venue.fixtures AS f
  CREATE (:Fixture {id: f.id, name: f.name, kind: f.kind, scenario: f.scenario, active: f.active, x: f.x, y: f.y, w: f.w, h: f.h});
UNWIND $venue.kills AS k
  MATCH (f:Fixture {id: k[0]}), (s:Seat {id: k[1]})
  CREATE (f)-[:KILLS]->(s);
UNWIND $venue.holds AS h
  CREATE (:Hold {id: h.id, kind: h.kind, exclusive: h.exclusive, active: h.active, holder: h.holder});
UNWIND $venue.coversSection AS c
  MATCH (h:Hold {id: c[0]}), (x:Section {id: c[1]})
  CREATE (h)-[:COVERS]->(x);
UNWIND $venue.coversRow AS c
  MATCH (h:Hold {id: c[0]}), (x:Row {id: c[1]})
  CREATE (h)-[:COVERS]->(x);
UNWIND $venue.coversSeat AS c
  MATCH (h:Hold {id: c[0]}), (x:Seat {id: c[1]})
  CREATE (h)-[:COVERS]->(x);
UNWIND $venue.customers AS c
  CREATE (:Customer {id: c.id, name: c.name, lang: c.lang});
UNWIND $venue.orders AS o
  MATCH (c:Customer {id: o.customer})
  CREATE (c)-[:PLACED]->(:Order {id: o.id, placedAt: o.placedAt, partySize: o.partySize, notes: o.notes, vip: o.vip, needsAccessible: o.needsAccessible});
UNWIND $venue.tickets AS t
  MATCH (o:Order {id: t.order}), (s:Seat {id: t.seat})
  CREATE (o)-[:HAS]->(:Ticket {id: t.id})-[:FOR]->(s);
