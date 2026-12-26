// Numbers about captured traffic, always worked out from the requests themselves. What cannot be measured is undefined, shown as N/A.
import { templateOf } from './schema.js';

export function percentile(sorted, p) { return sorted.length ? sorted[Math.max(0, Math.ceil(p / 100 * sorted.length) - 1)] : undefined; }
const isCall = (e) => e.kind === 'http' || e.kind === 'ws', bad = (e) => !e.aborted && (!!e.error || e.status >= 400 || e.grpc?.code > 0), done = (e) => !!e.status && !bad(e) && !e.aborted, waiting = (e) => !e.status && !e.error && !e.blocked && !e.aborted;
const sum = (list, pick) => list.reduce((n, e) => n + (pick(e) ?? 0), 0);

export function summarize(list, duplicateIds = new Set()) {
  const calls = list.filter(isCall), times = calls.filter((e) => e.kind === 'http' && e.duration !== undefined && !e.aborted).map((e) => e.duration).sort((a, b) => a - b), errors = calls.filter(bad).length, ok = calls.filter(done).length, finished = errors + ok;
  let from = Infinity, to = -Infinity;
  for (const e of calls) { from = Math.min(from, e.startedAt); to = Math.max(to, e.startedAt + (e.duration ?? 0)); }
  const seconds = (to - from) / 1000;
  return {
    total: calls.length, ok, failed: errors, pending: calls.filter(waiting).length, cancelled: calls.filter((e) => e.aborted).length, errorRate: finished ? errors / finished : undefined, successRate: finished ? ok / finished : undefined,
    average: times.length ? sum(times, (t) => t) / times.length : undefined, median: percentile(times, 50), p50: percentile(times, 50), p90: percentile(times, 90), p95: percentile(times, 95), p99: percentile(times, 99),
    upload: sum(calls, (e) => e.requestSize), download: sum(calls, (e) => e.size), perSecond: calls.length > 1 && seconds > 0 ? calls.length / seconds : undefined, duplicates: calls.filter((e) => duplicateIds.has(e.id)).length, tlsFailures: list.filter((e) => e.kind === 'tls').length,
    from: calls.length ? from : undefined, to: calls.length ? to : undefined,
  };
}

const STEPS = [1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000, 7_200_000, 21_600_000, 86_400_000];
export function series(list, wanted = 60) {
  const calls = list.filter(isCall);
  if (!calls.length) return { step: 0, bins: [] };
  let from = Infinity, to = -Infinity;
  for (const e of calls) { from = Math.min(from, e.startedAt); to = Math.max(to, e.startedAt); }
  let step = STEPS.find((s) => (to - from) / s <= wanted) ?? Math.ceil((to - from) / wanted);
  const start = Math.floor(from / step) * step, bins = Array.from({ length: Math.floor((to - start) / step) + 1 }, (_, i) => ({ at: start + i * step, total: 0, failed: 0, finished: 0, up: 0, down: 0, times: [] }));
  for (const e of calls) {
    const b = bins[Math.floor((e.startedAt - start) / step)];
    b.total++;
    if (bad(e)) b.failed++;
    if (bad(e) || done(e)) b.finished++;
    b.up += e.requestSize ?? 0;
    b.down += e.size ?? 0;
    if (e.kind === 'http' && e.duration !== undefined && !e.aborted) b.times.push(e.duration);
  }
  return { step, bins: bins.map(({ times, ...b }) => { times.sort((x, y) => x - y); return { ...b, median: percentile(times, 50), p95: percentile(times, 95), errorRate: b.finished ? b.failed / b.finished : undefined }; }) };
}
export const tally = (list, pick) => [...Map.groupBy(list.filter((e) => pick(e) !== undefined && pick(e) !== ''), pick)].map(([name, items]) => ({ name: String(name), count: items.length, bytes: sum(items, (e) => (e.size ?? 0) + (e.requestSize ?? 0)) })).sort((a, b) => b.count - a.count);

export function endpoints(list, { duplicateIds = new Set(), retryIds = new Set(), templates = {}, now = Date.now() } = {}) {
  const paths = new Map(), key = (e) => {
    const base = e.url.split('?')[0], known = paths.get(base);
    if (known) return known;
    const u = URL.parse(base), path = u ? templateOf(u.pathname, templates[u.host]) : '', made = { host: u?.host ?? '', path };
    paths.set(base, made);
    return made;
  };
  return [...Map.groupBy(list.filter((e) => e.kind === 'http'), (e) => { const { host, path } = key(e); return `${e.method} ${host}${path}`; })].map(([id, items]) => {
    const { host, path } = key(items[0]), times = items.filter((e) => e.duration !== undefined && !e.aborted).map((e) => e.duration).sort((a, b) => a - b), sizes = items.filter((e) => e.size !== undefined), size = sum(sizes, (e) => e.size), open = items.filter(waiting);
    const statuses = tally(items, (e) => e.status);
    return {
      id, method: items[0].method, host, path, count: items.length, ok: items.filter(done).length, failed: items.filter(bad).length, average: times.length ? sum(times, (t) => t) / times.length : undefined, min: times[0], max: times.at(-1), p95: percentile(times, 95),
      size, averageSize: sizes.length ? size / sizes.length : undefined, largest: sizes.length ? sizes.reduce((n, e) => Math.max(n, e.size), 0) : undefined, bandwidth: size + sum(items, (e) => e.requestSize), duplicates: items.filter((e) => duplicateIds.has(e.id)).length, retries: items.filter((e) => retryIds.has(e.id)).length,
      pending: open.length ? open.reduce((n, e) => Math.max(n, now - e.startedAt), 0) : undefined, statuses, last: items.reduce((n, e) => Math.max(n, e.startedAt), 0), ids: items.map((e) => e.id),
    };
  });
}
// How two recordings differ, as absolute and relative change.
export function compareSummaries(a, b) {
  const fields = { total: 'Requests', average: 'Average duration', p95: 'P95 duration', download: 'Download', upload: 'Upload', failed: 'Errors', errorRate: 'Error rate', duplicates: 'Duplicate requests' };
  return Object.entries(fields).map(([key, label]) => ({ key, label, a: a[key], b: b[key], change: a[key] === undefined || b[key] === undefined ? undefined : b[key] - a[key], ratio: a[key] && b[key] !== undefined ? (b[key] - a[key]) / a[key] : undefined }));
}
