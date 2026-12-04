// US-01 (headless part): counts, version, trap handling, reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RelateDb } from '../docs/vendor/relate-wasm-1.5.0/relate.js';
import { isWasmTrap } from '../docs/vendor/relate-wasm-1.5.0/trap.js';
import { ReseatService } from '../docs/js/core/service.js';
import { freshService, golden, venue, LOAD } from './helpers.mjs';

test('AC-01 counts and engine version = golden', () => {
  const svc = freshService();
  const info = svc.info();
  const g = golden('counts.json');
  assert.equal(info.version, '1.5.0');
  assert.equal(info.nodes, g.nodes);
  assert.equal(info.relationships, g.relationships);
  assert.equal(svc.stateHash(), g.stateHash);
});

test('AC-04 a trapped engine is detected and a restarted one has the golden counts', () => {
  // Test hook: the same error a real trap raises (RuntimeError), thrown by the engine handle.
  const db = new RelateDb();
  const svc = new ReseatService(db);
  svc.load(venue, LOAD);
  db.execute = () => { throw new WebAssembly.RuntimeError('unreachable'); };
  let caught;
  try { svc.info(); } catch (e) { caught = e; }
  assert.ok(caught && isWasmTrap(caught), 'trap classified');
  // worker-side rule: a trap message crossing postMessage is a plain Error, still a trap
  assert.ok(isWasmTrap(new Error('RuntimeError: unreachable executed')));
  const restarted = freshService();
  const g = golden('counts.json');
  assert.equal(restarted.info().nodes, g.nodes);
  assert.equal(restarted.info().relationships, g.relationships);
});

test('AC-32 reset data restores the seed after a console write', () => {
  const svc = freshService();
  svc.run("CREATE (:Junk {x: 1}), (:Junk {x: 2})");
  svc.run("MATCH (s:Seat {id: '104-A-1'}) DETACH DELETE s");
  svc.setScenarios(['FX-S1']);
  assert.notEqual(svc.info().nodes, golden('counts.json').nodes);
  svc.reset(venue, LOAD);
  const g = golden('counts.json');
  assert.equal(svc.info().nodes, g.nodes);
  assert.equal(svc.info().relationships, g.relationships);
  assert.equal(svc.stateHash(), g.stateHash);
});

test('AC-30 a syntax error comes back as an engine message and the engine keeps working', () => {
  const svc = freshService();
  const env = JSON.parse(svc.db.execute('MATCH (n RETURN n', null));
  assert.ok(env.error && env.error.length > 0);
  assert.equal(svc.info().nodes, golden('counts.json').nodes);
});
