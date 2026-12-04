// NF-06 / QA M-2: after a timeout the client restarts the worker; calls made
// meanwhile must wait for the new worker to finish booting (no race, no lost
// scenario). Uses the real EngineClient with a fake Worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const workers = [];
class FakeWorker {
  constructor() {
    this.log = [];
    this.booted = false;
    this.terminated = false;
    workers.push(this);
  }
  postMessage({ id, op }) {
    this.log.push({ op, booted: this.booted });
    const reply = (msg, ms) => setTimeout(() => { if (!this.terminated) this.onmessage({ data: { id, ...msg } }); }, ms);
    if (op === 'boot') {
      setTimeout(() => { this.booted = true; }, 40);
      return reply({ ok: true, result: { version: '1.5.0', nodes: 1, relationships: 1 } }, 40);
    }
    if (op === 'slow') return; // never answers
    // like the old worker: an op that arrives before boot has no service
    if (!this.booted) return reply({ ok: false, error: { name: 'TypeError', message: "Cannot read properties of null (reading 'setScenarios')" } }, 1);
    return reply({ ok: true, result: { op } }, 2);
  }
  terminate() { this.terminated = true; }
}
globalThis.Worker = FakeWorker;

const { EngineClient, StoppedError } = await import('../docs/js/engine/client.js');

test('M-2 a call made right after a timeout waits for the restarted engine', async () => {
  workers.length = 0;
  const restarts = [];
  const c = new EngineClient({ base: new URL('http://localhost/'), onRestart: async (reason) => { restarts.push(reason); } });
  await c.start();
  const slow = c.call('slow', {}, { timeoutMs: 20 });
  await assert.rejects(slow, (e) => e instanceof StoppedError && e.timeout === true);
  // the restart is in flight now; this call must not reach the booting worker early
  const r = await c.call('setScenarios', { ids: ['FX-S1'] });
  assert.deepEqual(r, { op: 'setScenarios' });
  assert.equal(workers.length, 2);
  assert.deepEqual(workers[1].log, [{ op: 'boot', booted: false }, { op: 'setScenarios', booted: true }]);
  assert.deepEqual(restarts, ['timeout']);
});

test('M-2 two restarts at once share one boot', async () => {
  workers.length = 0;
  const c = new EngineClient({ base: new URL('http://localhost/') });
  await c.start();
  const [a, b] = await Promise.all([c.restart('stop'), c.restart('stop')]);
  assert.equal(a, b);
  assert.equal(workers.length, 2);
  assert.deepEqual(await c.call('info'), { op: 'info' });
});
