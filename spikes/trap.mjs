import { readFileSync } from 'node:fs';
import { initSync, RelateDb } from '@relate/relate-wasm';
import { isWasmTrap } from '@relate/relate-wasm/trap.js';
initSync({ module: readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url)) });
const db = new RelateDb();
for (const n of [1000, 10000, 100000]) {
  try {
    const r = JSON.parse(db.execute('RETURN ' + '['.repeat(n) + ']'.repeat(n) + ' AS x', null));
    console.log(n, 'ok', r.error?.slice(0, 120));
  } catch (e) { console.log(n, 'threw', e.constructor.name, e.message.slice(0, 100), 'trap?', isWasmTrap(e)); 
    try { db.execute('RETURN 1', null); console.log('still alive'); } catch (e2) { console.log('next call', e2.message.slice(0,80), isWasmTrap(e2)); }
    break; }
}
