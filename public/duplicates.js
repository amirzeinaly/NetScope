// Finds repeated requests as they arrive. Each request only ever meets those with the same key, never the whole list.
export const DUPLICATES = { window: 3000, query: ['_', 't', 'ts', 'timestamp', 'time', 'nonce', 'request_id', 'requestId'], headers: [], perSource: true };
export const WINDOWS = [500, 1000, 3000, 5000, 10_000];
export const DUPLICATE_KINDS = {
  exact: ['Exact duplicate', 'The same request, sent again within the time window'], concurrent: ['Concurrent duplicate', 'Sent again before the first was answered'], similar: ['Similar request', 'The same endpoint with other parameters or another body'],
  polling: ['Repeated polling', 'Sent at regular intervals. This is usually intended.'], retry: ['Retry pattern', 'Sent again after a failure'], failing: ['Repeated failure', 'Every attempt failed'], cancelled: ['Cancelled and repeated', 'The app gave up on the first and sent it again'],
};
const POLL_MIN = 4, POLL_SPREAD = 0.25, POLL_GAP = 1000;

export function checkDuplicates(input = {}) {
  const names = (v, d) => Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : d, window = Number(input.window ?? DUPLICATES.window);
  if (!(window >= 50 && window <= 600_000)) throw new Error('The time window must be between 50 and 600000 ms');
  return { window, query: names(input.query, DUPLICATES.query), headers: names(input.headers, DUPLICATES.headers).map((h) => h.toLowerCase()), perSource: input.perSource !== false };
}
export function normalizeUrl(url, ignored = []) {
  const u = URL.parse(url);
  if (!u) return url;
  const skip = ignored.map((q) => q.toLowerCase()), query = [...u.searchParams].filter(([k]) => !skip.includes(k.toLowerCase())).sort(([a, x], [b, y]) => a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0);
  return `${u.protocol}//${u.host}${u.pathname.replace(/(.)\/$/, '$1')}${query.length ? `?${new URLSearchParams(query)}` : ''}`;
}
const cancelled = (e) => e.aborted, failed = (e) => !e.aborted && (!!e.error || e.status >= 400), endOf = (e) => e.duration === undefined ? Infinity : e.startedAt + e.duration;

export class DuplicateIndex {
  constructor(settings) { this.settings = checkDuplicates(settings); this.clear(); }
  clear() { this.chains = new Map(); this.keyOf = new Map(); this.found = new Map(); this.dirty = new Set(); this.byId = new Map(); }
  configure(settings, entries) { this.settings = checkDuplicates(settings); this.clear(); for (const e of entries) this.update(e); }
  // `fp` stands for the request body and chosen headers. It is made while capturing, as bodies may be gone later.
  keys(e) {
    const who = this.settings.perSource ? `${e.source?.device ?? ''} ${e.source?.app ?? ''} ${e.session ?? ''}` : '', url = normalizeUrl(e.url, this.settings.query);
    return { loose: `${who} ${e.method} ${url.split('?')[0]}`, exact: `${e.method} ${url} ${e.fp ?? ''}` };
  }
  update(e) {
    if (e.kind !== 'http') return;
    let key = this.keyOf.get(e.id);
    if (!key) { const { loose, exact } = this.keys(e); key = { loose, exact }; this.keyOf.set(e.id, key); }
    let chain = this.chains.get(key.loose);
    if (!chain) this.chains.set(key.loose, chain = []);
    const at = chain.findLastIndex((c) => c.id === e.id);
    if (at >= 0) chain[at] = e; else { let i = chain.length; while (i > 0 && chain[i - 1].startedAt > e.startedAt) i--; chain.splice(i, 0, e); }
    if (chain.length > 1) this.dirty.add(key.loose);
  }
  remove(id) {
    const key = this.keyOf.get(id);
    if (!key) return;
    this.keyOf.delete(id);
    const chain = this.chains.get(key.loose), at = chain.findIndex((c) => c.id === id);
    if (at >= 0) chain.splice(at, 1);
    if (chain.length) this.dirty.add(key.loose); else this.chains.delete(key.loose);
    if (!chain.length) this.forget(key.loose);
  }
  forget(loose) { for (const g of this.found.get(loose) ?? []) for (const id of g.ids) if (this.byId.get(id) === g) this.byId.delete(id); this.found.delete(loose); this.dirty.delete(loose); }
  settle() {
    for (const loose of this.dirty) {
      this.forget(loose);
      const groups = this.analyse(loose, this.chains.get(loose) ?? []);
      if (groups.length) this.found.set(loose, groups);
      for (const g of groups) for (const id of g.ids) if (this.byId.get(id)?.kind === undefined || g.kind !== 'similar') this.byId.set(id, g);
    }
    this.dirty.clear();
  }
  analyse(loose, chain) {
    const groups = [], exact = Map.groupBy(chain, (e) => this.keyOf.get(e.id).exact), grouped = new Set();
    for (const items of exact.values()) {
      if (items.length < 2) continue;
      const steady = pollingRun(items);
      if (steady) { groups.push(summary('polling', loose, steady)); steady.forEach((e) => grouped.add(e.id)); }
      for (const run of runs(items.filter((e) => !grouped.has(e.id)), this.settings.window)) { groups.push(summary(classify(run), loose, run)); run.forEach((e) => grouped.add(e.id)); }
    }
    for (const run of runs(chain.filter((e) => !grouped.has(e.id)), this.settings.window)) groups.push(summary('similar', loose, run));
    return groups;
  }
  of(id) { this.settle(); return this.byId.get(id); }
  groups() { this.settle(); return [...this.found.values()].flat().sort((a, b) => a.first - b.first); }
}
// A gap counts from the end of the previous attempt, so a slow failure followed by a retry still belongs together.
function runs(items, window) {
  const out = [];
  let run = [];
  for (const e of items) {
    const last = run.at(-1);
    if (last && e.startedAt - last.startedAt > window && e.startedAt - endOf(last) > window) { if (run.length > 1) out.push(run); run = []; }
    run.push(e);
  }
  if (run.length > 1) out.push(run);
  return out;
}
function pollingRun(items) {
  if (items.length < POLL_MIN) return undefined;
  const gaps = items.slice(1).map((e, i) => e.startedAt - items[i].startedAt), sorted = gaps.toSorted((a, b) => a - b), middle = sorted[sorted.length >> 1];
  if (middle < POLL_GAP) return undefined;
  const steady = gaps.filter((g) => Math.abs(g - middle) <= middle * POLL_SPREAD).length;
  return steady >= Math.max(POLL_MIN - 1, gaps.length * 0.75) ? items : undefined;
}
function classify(run) {
  if (run.every(failed)) return run.length > 2 ? 'failing' : 'retry';
  if (run.slice(1).some((e, i) => failed(run[i]) && e.startedAt >= endOf(run[i]))) return 'retry';
  if (run.slice(1).some((e, i) => cancelled(run[i]))) return 'cancelled';
  if (run.slice(1).some((e, i) => e.startedAt < endOf(run[i]))) return 'concurrent';
  return 'exact';
}
function summary(kind, key, items) {
  const done = items.filter((e) => e.duration !== undefined), traffic = (e) => (e.size ?? 0) + (e.requestSize ?? 0), bytes = items.reduce((n, e) => n + traffic(e), 0), first = items.find((e) => !failed(e) && !cancelled(e)) ?? items[0];
  return { id: `${kind} ${items[0].id}`, kind, method: items[0].method, url: items[0].url, ids: items.map((e) => e.id), count: items.length, bytes, average: done.length ? done.reduce((n, e) => n + e.duration, 0) / done.length : undefined, first: items[0].startedAt, last: items.at(-1).startedAt, avoidable: kind === 'exact' || kind === 'concurrent' ? bytes - traffic(first) : 0 };
}
