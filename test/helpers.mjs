// Shared test setup: the real vendored Relate WASM 1.5.0 bundle, headless.
import { readFileSync } from 'node:fs';
import { initSync, RelateDb } from '../docs/vendor/relate-wasm-1.5.0/relate.js';
import { ReseatService } from '../docs/js/core/service.js';

const url = (p) => new URL(p, import.meta.url);
initSync({ module: readFileSync(url('../docs/vendor/relate-wasm-1.5.0/relate_bg.wasm')) });

export const VENUE_TEXT = readFileSync(url('../docs/data/venue.json'), 'utf8');
export const venue = JSON.parse(VENUE_TEXT);
export const LOAD = readFileSync(url('../docs/cypher/load.cypher'), 'utf8');
export const planted = venue.meta.planted;

export const SCENARIOS = {
  S1: ['FX-S1'],
  S2: ['FX-S2'],
  S3: ['FX-S3'],
  'S1+S2': ['FX-S1', 'FX-S2'],
  'S1+S2+S3': ['FX-S1', 'FX-S2', 'FX-S3'],
};

export function freshService() {
  const svc = new ReseatService(new RelateDb());
  svc.load(venue, LOAD);
  return svc;
}

export function golden(name) {
  return JSON.parse(readFileSync(url(`./golden/${name}`), 'utf8'));
}
export function goldenText(name) {
  return readFileSync(url(`./golden/${name}`), 'utf8');
}

// Comparable impact rows (no timings).
export function impactRows(svc) {
  return svc.impact().rows.map((r) => ({
    order: r.order, customer: r.customer, party: r.party, accessible: r.accessible, vip: r.vip,
    section: r.section, tier: r.tier, killedSeats: [...r.killedSeats].sort(), fixtures: [...r.fixtures].sort(),
  }));
}
export function impactSummary(svc) {
  const i = svc.impact();
  return { orders: i.orders, people: i.people, accessibleOrders: i.accessibleOrders, killed: i.killed, killedSold: i.killedSold, killedUnsold: i.killedUnsold };
}
