import { readFileSync } from 'node:fs';
import { initSync, RelateDb, renderResult } from '@relate/relate-wasm';
const t0 = performance.now();
const bytes = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
initSync({ module: bytes });
console.log('init ms', (performance.now() - t0).toFixed(0));
const db = new RelateDb();
const q = (s, p) => JSON.parse(db.execute(s, p ? JSON.stringify(p) : null));
console.log(q('RETURN 1 AS n'));
for (const s of ['CALL dbms.components()', 'RETURN relate.version() AS v', 'CALL db.info()', 'SHOW PROCEDURES', 'SHOW FUNCTIONS YIELD name RETURN count(*) AS n','CALL db.labels()','RETURN $x AS x']) {
  const r = q(s, {x: 1}); console.log(s, '=>', JSON.stringify(r).slice(0, 400));
}
const env = db.executeScript("CREATE (a:A {id:'a'})-[:R]->(b:B {id:'b'}); MATCH p=(a:A)-[:R]->(b) RETURN p;", null);
console.log(env);
console.log(renderResult(env).slice(0, 1500));
