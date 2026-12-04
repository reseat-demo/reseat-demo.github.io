#!/usr/bin/env node
// Writes test/golden/*. Run only when the generator or rules change on
// purpose; the goldens are reviewed and then frozen (REQUIREMENTS §4).
import { writeFileSync } from 'node:fs';
import { freshService, SCENARIOS, impactRows, impactSummary } from '../test/helpers.mjs';
import { ReseatService } from '../docs/js/core/service.js';

const out = (name, data) => {
  const p = new URL(`../test/golden/${name}`, import.meta.url);
  writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data, null, 1) + '\n');
  console.log('wrote', name);
};

const svc = freshService();
const info = svc.info();
out('counts.json', { version: info.version, nodes: info.nodes, relationships: info.relationships, stateHash: svc.stateHash() });
for (const [name, ids] of Object.entries(SCENARIOS)) {
  svc.setScenarios(ids);
  out(`impact-${name}.json`, { scenario: name, summary: impactSummary(svc), rows: impactRows(svc) });
  if (name !== 'S1+S2') {
    const plan = svc.plan();
    out(`plan-${name}.json`, ReseatService.planJson(plan) + '\n');
    if (name === 'S1') {
      out('plan-S1.csv', svc.planCsv());
      out('killsheet-S1.csv', svc.killSheetCsv());
      out('search-wheelchair-affected-S1.json', svc.search('wheelchair', true).rows.map(({ score, ...r }) => r));
    }
    svc.clearPlan();
  }
}
svc.setScenarios([]);
const pf = svc.preflight();
out('preflight.json', { soldUnderHold: pf.soldUnderHold.map(({ chain, ...r }) => r), doubleHold: pf.doubleHold });
