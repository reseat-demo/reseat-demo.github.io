// Page-side handle on the engine worker: request/response with timeouts,
// Stop (terminate + restart), trap detection.

export class EngineError extends Error {
  constructor(info) {
    super(info.message);
    this.name = info.name || 'EngineError';
    this.trap = !!info.trap;
    this.query = info.query;
  }
}

export class StoppedError extends Error {
  constructor(message = 'Query stopped; the engine was restarted') {
    super(message);
    this.name = 'StoppedError';
  }
}

export const APP_TIMEOUT_MS = 10_000;
export const BOOT_TIMEOUT_MS = 30_000;

export class EngineClient {
  constructor({ base = new URL('../../', import.meta.url), hooks = false, onProgress = () => {}, onRestart = () => {} } = {}) {
    this.base = base;
    this.hooks = hooks;
    this.onProgress = onProgress;
    this.onRestart = onRestart;
    this.worker = null;
    this.pending = new Map();
    this.seq = 0;
    this.info = null;
    this.ready = null; // resolves when the current worker has booted
    this.restarting = null;
  }

  // Boot a worker. Every call made meanwhile waits for this (M-2).
  start() {
    this.ready = this.#boot();
    return this.ready;
  }

  async #boot() {
    if (typeof WebAssembly !== 'object') throw new EngineError({ name: 'NoWasm', message: 'WebAssembly is not available in this browser' });
    if (typeof Worker !== 'function') throw new EngineError({ name: 'NoWorker', message: 'Web Workers are not available in this browser' });
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.#onMessage(e.data);
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      this.#failAll(new EngineError({ name: 'WorkerError', message: e.message || 'the engine worker failed to start (module workers unsupported?)' }));
    };
    const u = (p) => new URL(p, this.base).href;
    this.info = await this.#send('boot', {
      wasmUrl: u('vendor/relate-wasm-1.5.0/relate_bg.wasm'),
      dataUrl: u('data/venue.json'),
      loadUrl: u('cypher/load.cypher'),
      hooks: this.hooks,
    }, { timeoutMs: BOOT_TIMEOUT_MS, onTimeout: 'fail' });
    return this.info;
  }

  async call(op, args, opts = {}) {
    if (this.ready) await this.ready;
    return this.#send(op, args, opts);
  }

  #send(op, args, { timeoutMs = APP_TIMEOUT_MS, onTimeout = 'restart' } = {}) {
    if (!this.worker) return Promise.reject(new StoppedError('engine not running'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null };
      if (timeoutMs && Number.isFinite(timeoutMs)) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          const err = new StoppedError(`No answer after ${Math.round(timeoutMs / 1000)} s; the engine was stopped`);
          err.timeout = true;
          reject(err);
          if (onTimeout === 'restart') this.restart('timeout').catch(() => {});
          else this.terminate();
        }, timeoutMs);
      }
      this.pending.set(id, entry);
      this.worker.postMessage({ id, op, args });
    });
  }

  terminate() {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.#failAll(new StoppedError());
  }

  // Stop = terminate the worker (the only way to stop a running statement in
  // Relate WASM 1.5.0), then boot a fresh one from the seed.
  restart(reason = 'stop') {
    if (this.restarting) return this.restarting;
    this.terminate();
    this.restarting = (async () => {
      try {
        const info = await this.start();
        await this.onRestart(reason, info);
        return info;
      } finally {
        this.restarting = null;
      }
    })();
    return this.restarting;
  }

  #failAll(err) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  #onMessage(msg) {
    if (msg.type === 'progress') return this.onProgress(msg);
    if (msg.type === 'ready') return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new EngineError(msg.error));
  }
}
