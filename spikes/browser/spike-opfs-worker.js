import init, { RelateDb } from './vendor/relate-wasm-1.5.0/relate.js';
self.onmessage = async (e) => {
  try {
    await init();
    const t = performance.now();
    const db = await RelateDb.open('opfs://reseat-spike');
    const openMs = performance.now() - t;
    if (e.data === 'write') {
      db.execute("MATCH (n:Spike) DETACH DELETE n", null);
      const r = JSON.parse(db.execute("CREATE (:Spike {at: $at}) RETURN 1 AS ok", JSON.stringify({ at: 'persisted' })));
      db.free();
      self.postMessage({ openMs, wrote: r.error ?? 'ok' });
    } else {
      const r = JSON.parse(db.execute("MATCH (n:Spike) RETURN n.at AS at, count(*) AS c", null));
      db.free();
      self.postMessage({ openMs, rows: r.rows, error: r.error });
    }
  } catch (err) { self.postMessage({ error: String(err) }); }
};
