// QA R2-M1 regression: cancelling the reseat animation must settle the wait
// that propose() is blocked on, so "Propose reseats" works again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SweepClock } from '../docs/js/app/sweep.js';

test('R2-M1 cancel() settles a pending wait at once with false', async () => {
  const clock = new SweepClock();
  const t0 = Date.now();
  const w = clock.wait(5000);
  setTimeout(() => clock.cancel(), 20);
  assert.equal(await w, false);
  assert.ok(Date.now() - t0 < 1000, 'did not wait for the full animation');
  assert.equal(clock.active, false);
});

test('R2-M1 the propose pattern (await sweep, then finally) always reaches finally after an interrupt', async () => {
  const clock = new SweepClock();
  const state = { planning: false };
  let steps = 0;
  async function sweep() {
    for (let i = 0; i < 10; i++) clock.later(() => { steps++; }, i * 50);
    return clock.wait(1600);
  }
  async function propose() {
    if (state.planning) return 'ignored';
    state.planning = true;
    try { return await sweep(); } finally { state.planning = false; }
  }
  const first = propose();
  setTimeout(() => clock.cancel(), 60); // user toggles a scenario mid-sweep
  assert.equal(await first, false);
  assert.equal(state.planning, false, 'planning flag reset');
  const stepsAtCancel = steps;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(steps, stepsAtCancel, 'no step runs after cancel');
  // and a second Propose works and finishes
  const second = propose();
  assert.notEqual(await Promise.race([second, new Promise((r) => setTimeout(() => r('hung'), 3000))]), 'hung');
});

test('R2-M1 a wait that is not cancelled resolves true', async () => {
  const clock = new SweepClock();
  assert.equal(await clock.wait(10), true);
});
