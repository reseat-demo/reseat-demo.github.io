import { readFileSync } from 'node:fs';
import { initSync, RelateDb } from '@relate/relate-wasm';
initSync({ module: readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url)) });
const venue = JSON.parse(readFileSync(new URL('../docs/data/venue.json', import.meta.url)));
const script = readFileSync(new URL('../docs/cypher/load.cypher', import.meta.url), 'utf8');
const db = new RelateDb();
const t0 = performance.now();
const envs = db.executeScript(script, JSON.stringify({ venue }));
const t1 = performance.now();
let i = 0;
for (const e of envs) { const j = JSON.parse(e); if (j.error) console.log('ERR', i, j.error); i++; }
console.log('statements', envs.length, 'load ms', (t1 - t0).toFixed(0));
console.log(envs.map(e => JSON.parse(e).elapsed_ms?.toFixed(0)).join(' '));
const q = (s, p) => { const t = performance.now(); const r = JSON.parse(db.execute(s, p ? JSON.stringify(p) : null)); r._ms = (performance.now() - t).toFixed(1); return r; };
const c = q('MATCH (n) WITH count(n) AS n MATCH ()-[r]->() RETURN n, count(r) AS r'); console.log(c.rows, c._ms, c.error);
console.log(q('MATCH (n) RETURN labels(n)[0] AS l, count(*) AS c ORDER BY l').rows);
console.log(process.memoryUsage());
