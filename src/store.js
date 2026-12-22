// The proxy's side of the disk store: collects changes, writes them in batches and asks for what is no longer in memory.
import { Worker } from 'node:worker_threads';

const FLUSH_MS = 400, FLUSH_BYTES = 16 * 1024 * 1024;

export async function createStore(path, { onError = () => {} } = {}) {
  const worker = new Worker(new URL('./store-worker.js', import.meta.url)), waiting = new Map();
  let last = 0, timer, session, pending = new Map(), bytes = 0, saving = true;
  worker.on('message', ({ id, result, error }) => { const p = waiting.get(id); waiting.delete(id); if (error === undefined) p.resolve(result); else p.reject(new Error(error)); });
  worker.on('error', (e) => { for (const p of waiting.values()) p.reject(e); waiting.clear(); onError(e); });
  const call = (op, args, stop) => new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); worker.postMessage({ id: last, op, args, stop }); });
  const { recovered } = await call('open', path).catch(async (e) => { await worker.terminate(); throw e; });

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending.size || !session) return Promise.resolve();
    const entries = [...pending.values()].map(({ entry, describe }) => describe(entry));
    pending = new Map();
    bytes = 0;
    return call('save', { session, entries }).catch(onError);
  }
  // `describe` runs only once per batch, so a request that changes ten times in a row is written once.
  function save(entry, describe, size = 0) {
    if (!saving || !session) return;
    pending.set(entry.id, { entry, describe });
    bytes += size;
    if (bytes > FLUSH_BYTES) flush(); else timer ??= setTimeout(flush, FLUSH_MS);
  }
  let finding;
  return {
    recovered, call, flush, save,
    get session() { return session; },
    async use(id) { await flush(); session = id; },
    setSaving(on) { saving = on; },
    get saving() { return saving; },
    async remove(ids) { for (const id of ids) pending.delete(id); await flush(); if (session) await call('remove', { session, ids }); },
    async body(id, part) { await flush(); const data = session && await call('body', { session, id, part }); return data && Buffer.from(data); },
    async find(query) {
      if (finding) Atomics.store(finding, 0, 1);
      const stop = new SharedArrayBuffer(4), mine = finding = new Int32Array(stop);
      await flush();
      try { return await call('find', query, stop); } finally { if (finding === mine) finding = undefined; }
    },
    async open(next) { await flush(); session = undefined; return call('open', next); },
    async close() { await flush(); await call('close'); await worker.terminate(); },
  };
}
