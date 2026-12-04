import { readFileSync } from 'node:fs';
import { initSync, RelateDb } from '@relate/relate-wasm';
import { ReseatService } from '../docs/js/core/service.js';
initSync({ module: readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url)) });
const venue = JSON.parse(readFileSync(new URL('../docs/data/venue.json', import.meta.url)));
const load = readFileSync(new URL('../docs/cypher/load.cypher', import.meta.url), 'utf8');
const svc = new ReseatService(new RelateDb());
console.log(svc.load(venue, load), svc.info());
for (const sc of [['FX-S1'], ['FX-S2'], ['FX-S3'], ['FX-S1', 'FX-S2', 'FX-S3']]) {
  const t = performance.now(); svc.setScenarios(sc); const ts = performance.now() - t;
  const imp = svc.impact();
  const p = svc.plan();
  console.log(sc.join('+'), 'toggle ms', ts.toFixed(0), 'impact', imp.orders, imp.people, imp.killed, imp.killedSold, imp.killedUnsold, 'impact ms', imp.elapsed_ms.toFixed(1), 'plan ms', p.ms.toFixed(0));
  console.log(JSON.stringify(p.summary));
  for (const o of p.orders) console.log(' ', o.rank, o.order, o.party, o.accessible ? 'ACC' : '', o.oldSeats.join(' '), '->', o.status, o.reason ?? '', (o.newSeats||[]).join(' '), o.newTier ?? '', o.sectionHops ?? '', o.kept ? 'kept' + o.kept : '', o.suggestion ? 'sugg ' + o.suggestion.seats.join(' ') + ' ' + o.suggestion.tier : '', o.census ? JSON.stringify(o.census) : '');
}
