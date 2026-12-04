// Generator determinism, planted cases, Relate limits (M-03, M-14, NF-04).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { generate } from '../scripts/gen-venue.mjs';
import { VENUE_TEXT, venue, freshService } from './helpers.mjs';

test('M-03 generator is deterministic and matches the committed venue.json', () => {
  const a = JSON.stringify(generate()) + '\n';
  const b = JSON.stringify(generate()) + '\n';
  assert.equal(a, b);
  assert.equal(a, VENUE_TEXT);
});

test('M-14 data is labelled synthetic', () => {
  assert.equal(venue.meta.synthetic, true);
  assert.match(venue.venue.name, /fictional/);
  assert.match(venue.meta.note, /Fictional/);
});

test('planted cases exist (S1 wheelchair, S1 party of 6, S3 wheelchair party of 5, hold conflicts)', () => {
  const p = venue.meta.planted;
  const order = (id) => venue.orders.find((o) => o.id === id);
  assert.equal(order(p['S1-wheelchair']).needsAccessible, true);
  assert.equal(order(p['S1-party6']).partySize, 6);
  assert.equal(order(p['S3-wheelchair5']).partySize, 5);
  assert.equal(order(p['S3-wheelchair5']).needsAccessible, true);
  assert.ok(p['HOLD-section-conflict'] && p['HOLD-row-conflict']);
});

test('NF-04 fan-out per node stays far below 200 (issue #1163)', () => {
  const svc = freshService();
  const max = svc.rows('MATCH (n) RETURN max(COUNT { (n)--() }) AS d')[0].d;
  assert.ok(max <= 200, `max degree ${max}`);
});

test('NF-07 vendored bundle is the pinned npm 1.5.0 file', () => {
  const vendored = readFileSync(new URL('../docs/vendor/relate-wasm-1.5.0/relate_bg.wasm', import.meta.url));
  const sha = createHash('sha256').update(vendored).digest('hex');
  assert.equal(sha, '2d09fe9dc67edec690f84bd8feb097b25ffeb94eb9fd92074f7df4e7a551e5ac');
  const pkg = JSON.parse(readFileSync(new URL('../docs/vendor/relate-wasm-1.5.0/package.json', import.meta.url)));
  assert.equal(pkg.version, '1.5.0');
  // the npm dev dependency (if installed) is the same file (QA m16)
  const npmCopy = new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url);
  if (existsSync(npmCopy)) assert.equal(createHash('sha256').update(readFileSync(npmCopy)).digest('hex'), sha);
});
