// Dedicated module worker that owns the Relate WASM engine (M-02).
// The page can terminate it at any time (Stop button, timeouts): the
// browser build of Relate 1.5.0 has no statement timeout of its own.

import init, { RelateDb, renderResult } from '../../vendor/relate-wasm-1.5.0/relate.js';
import { isWasmTrap } from '../../vendor/relate-wasm-1.5.0/trap.js';
import { ReseatService } from '../core/service.js';

let svc = null;
let db = null;
let dead = false;
let testHooks = false;
let seed = null;
let booting = null;

const OPS = {
  async boot({ dataUrl, loadUrl, wasmUrl, hooks }) {
    testHooks = !!hooks;
    const t0 = performance.now();
    post({ type: 'progress', stage: 'wasm', loaded: 0, total: WASM_BYTES });
    const bytes = await fetchWithProgress(new URL(wasmUrl, self.location.href), (loaded) => post({ type: 'progress', stage: 'wasm', loaded, total: WASM_BYTES }));
    await init({ module_or_path: bytes });
    const tWasm = performance.now();
    post({ type: 'progress', stage: 'data' });
    const [venue, load] = await Promise.all([
      fetchOk(dataUrl).then((r) => r.json()),
      fetchOk(loadUrl).then((r) => r.text()),
    ]);
    const tData = performance.now();
    post({ type: 'progress', stage: 'graph', nodes: venue.meta.counts });
    db = new RelateDb();
    svc = new ReseatService(db);
    seed = { venue, load };
    const l = svc.load(venue, load);
    return { ...svc.info(), wasmMs: tWasm - t0, fetchMs: tData - tWasm, loadMs: l.ms, totalMs: performance.now() - t0 };
  },
  info: () => svc.info(),
  resetData: () => { const r = svc.reset(seed.venue, seed.load); return { ...svc.info(), loadMs: r.ms }; },
  fixtures: () => svc.fixtures(),
  setScenarios: ({ ids }) => svc.setScenarios(ids),
  customKill: ({ text }) => svc.customKill(text),
  clearCustom: () => svc.clearCustom(),
  seatStates: () => svc.seatStates(),
  geometry: () => svc.geometry(),
  stateHash: () => svc.stateHash(),
  impact: () => svc.impact(),
  plan: () => svc.plan(),
  clearPlan: () => svc.clearPlan(),
  why: ({ orderId }) => svc.why(orderId),
  preflight: () => svc.preflight(),
  search: ({ q, affectedOnly }) => svc.search(q, affectedOnly),
  planCsv: () => svc.planCsv(),
  killSheetCsv: () => svc.killSheetCsv(),
  // Cypher console: raw envelope; graph-shaped results also rendered.
  console: ({ query, params }) => {
    const p = params && Object.keys(params).length ? JSON.stringify(params) : null;
    const json = db.execute(query, p);
    const env = JSON.parse(json);
    let render = null;
    if (!env.error) {
      try { render = JSON.parse(renderResult([json])); } catch { render = null; }
    }
    return { env, render };
  },
  // Test hook (only with ?testhooks=1): simulate an engine trap (AC-04).
  crash: () => {
    if (!testHooks) throw new Error('test hooks are off');
    throw new WebAssembly.RuntimeError('unreachable (simulated trap from test hook)');
  },
};

// Size of relate_bg.wasm 1.5.0 (uncompressed), for the progress line.
const WASM_BYTES = 7337548;

async function fetchWithProgress(url, onProgress) {
  const r = await fetchOk(url);
  if (!r.body || !r.body.getReader) return new Uint8Array(await r.arrayBuffer());
  const reader = r.body.getReader();
  const chunks = [];
  let loaded = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded - last > 256 * 1024) { last = loaded; onProgress(loaded); }
  }
  onProgress(loaded);
  const out = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

async function fetchOk(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${url}`);
  return r;
}

function post(msg) {
  self.postMessage(msg);
}

self.onmessage = async (e) => {
  const { id, op, args } = e.data || {};
  if (dead) return post({ id, ok: false, error: { name: 'EngineTrap', message: 'engine stopped after a trap; restart it', trap: true } });
  const fn = OPS[op];
  if (!fn) return post({ id, ok: false, error: { name: 'Error', message: `unknown op ${op}` } });
  try {
    if (op === 'boot') booting = fn(args || {});
    else if (booting) await booting.catch(() => {});
    if (op !== 'boot' && !svc) throw new Error('engine not ready');
    const result = op === 'boot' ? await booting : await fn(args || {});
    post({ id, ok: true, result });
  } catch (err) {
    const trap = isWasmTrap(err);
    if (trap) dead = true;
    post({ id, ok: false, error: { name: err?.name || 'Error', message: String(err?.message || err), trap, query: err?.query } });
  }
};

post({ type: 'ready' });
