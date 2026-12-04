import { readFileSync } from 'node:fs';
import { initSync, RelateDb } from '@relate/relate-wasm';
initSync({ module: readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url)) });
export const venue = JSON.parse(readFileSync(new URL('../docs/data/venue.json', import.meta.url)));
export function fresh() {
  const db = new RelateDb();
  db.executeScript(readFileSync(new URL('../docs/cypher/load.cypher', import.meta.url), 'utf8'), JSON.stringify({ venue }));
  const q = (s, p) => { const t = performance.now(); const r = JSON.parse(db.execute(s, p ? JSON.stringify(p) : null)); r._ms = +(performance.now() - t).toFixed(1); return r; };
  return { db, q };
}
