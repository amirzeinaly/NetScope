// Compares two requests. Pure functions, shared by the Compare page, reports, MCP and the tests.
import { childPath, pathPattern } from './redact.js';

export const OPTIONS = { onlyChanges: true, ignoreCase: false, ignoreSpace: false, keyOrder: true, arrayOrder: false, arrayKey: '', headers: ['date', 'age', 'x-request-id'], paths: [], times: false, ids: false, dynamic: false };
const TIME_KEY = /(^|_|-)(time|timestamp|date|at|ts)$|[a-z](At|Time|Date|Timestamp)$|^(date|age|expires|last-modified)$/, ID_KEY = /^(x[-_])?(request|trace|correlation|span|transaction)[-_]?id$|^traceparent$|^cf-ray$/i, NONCE_KEY = /^(nonce|etag|random|salt|signature|_)$/i;
const TIME_VALUE = /^\d{4}-\d\d-\d\d|^\d{10}(\.\d+)?$|^\d{13}$|^\w{3}, \d\d \w{3} \d{4}/, UUID = /^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i;

const keep = (_, v, { source }) => typeof v === 'number' ? JSON.rawJSON(source) : v;
export function parseExact(text) { try { return { value: JSON.parse(text, keep) }; } catch { return undefined; } }
export const typeOf = (v) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? JSON.isRawJSON(v) ? 'number' : 'object' : typeof v;
export const show = (v) => v === undefined ? '' : JSON.stringify(v);
const canonical = (v) => { const t = typeOf(v); return t === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join()}}` : t === 'array' ? `[${v.map(canonical).join()}]` : JSON.stringify(v); };

function comparer(options) {
  const o = { ...OPTIONS, ...options }, ignored = o.paths.filter(Boolean).map(pathPattern);
  const clean = (v) => { let s = String(v); if (o.ignoreSpace) s = s.replace(/\s+/g, ''); return o.ignoreCase ? s.toLowerCase() : s; };
  const changing = (key, a, b) => {
    const both = (test) => [a, b].every((v) => v === undefined || test(String(v)));
    return ((o.times || o.dynamic) && TIME_KEY.test(key) && both((v) => TIME_VALUE.test(v))) || ((o.ids || o.dynamic) && ID_KEY.test(key)) || (o.dynamic && (NONCE_KEY.test(key) || (a !== undefined && b !== undefined && both((v) => UUID.test(v)))));
  };
  return { o, same: (a, b) => clean(a) === clean(b), skipPath: (p) => ignored.some((t) => t(p)), changing };
}
const plainOf = (v) => v === undefined ? undefined : JSON.isRawJSON(v) ? v.rawJSON : typeof v === 'string' ? v : JSON.stringify(v);
function kindOf(a, b) { return typeOf(a) === typeOf(b) ? 'changed' : a === null || b === null ? 'null' : 'type'; }

// Rows for two JSON values side by side. Each row: { depth, a, b, kind, path }; `kind` is undefined where nothing differs. Changes are the rows with `top`.
export function diffJson(left, right, options) {
  const { o, same, skipPath, changing } = comparer(options), rows = [];
  const whole = (side, v, depth, name, path, kind, top, comma) => {
    const label = name === undefined ? '' : `${JSON.stringify(name)}: `, t = typeOf(v), open = (text, first) => rows.push({ depth, [side]: label + text, kind, path, ...(first ? { top: true, old: side === 'a' ? v : undefined, now: side === 'b' ? v : undefined } : {}) });
    if ((t !== 'object' && t !== 'array') || !Object.keys(v).length) return open(show(v) + comma, top);
    open(t === 'array' ? '[' : '{', top);
    const all = Object.entries(v);
    all.forEach(([k, c], i) => whole(side, c, depth + 1, t === 'array' ? undefined : k, childPath(path, t === 'array' ? i : k), kind, false, i < all.length - 1 ? ',' : ''));
    rows.push({ depth, [side]: (t === 'array' ? ']' : '}') + comma, kind, path });
  };
  function pairItems(a, b) {
    const key = o.arrayKey.trim(), idOf = (v) => typeOf(v) === 'object' && v[key] !== undefined ? plainOf(v[key]) : undefined;
    if (key && [...a, ...b].length && [...a, ...b].every((v) => idOf(v) !== undefined)) {
      const later = new Map(b.map((v, i) => [idOf(v), i])), out = a.map((v, i) => { const j = later.get(idOf(v)); later.delete(idOf(v)); return [i, j]; });
      return [...out, ...[...later.values()].map((j) => [undefined, j])];
    }
    if (o.arrayOrder) {
      const left = new Map();
      b.forEach((v, j) => { const c = canonical(v); left.set(c, [...(left.get(c) ?? []), j]); });
      const out = a.map((v, i) => [i, left.get(canonical(v))?.shift()]), rest = [...left.values()].flat().sort((x, y) => x - y);
      // What has no equal is compared in order, so one changed item is not shown as removed and added.
      for (const pair of out) if (pair[1] === undefined && rest.length) pair[1] = rest.shift();
      return [...out, ...rest.map((j) => [undefined, j])];
    }
    return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [i < a.length ? i : undefined, i < b.length ? i : undefined]);
  }
  (function walk(a, b, depth, name, path, comma) {
    const label = name === undefined ? '' : `${JSON.stringify(name)}: `, t = typeOf(a);
    if (skipPath(path)) return rows.push({ depth, a: a === undefined ? undefined : label + brief(a) + comma, b: b === undefined ? undefined : label + brief(b) + comma, path, ignored: true });
    if (name !== undefined && changing(String(name), plainOf(a), plainOf(b)) && t !== 'object' && t !== 'array') return rows.push({ depth, a: a === undefined ? undefined : label + show(a) + comma, b: b === undefined ? undefined : label + show(b) + comma, path, ignored: true });
    if (b === undefined) return whole('a', a, depth, name, path, 'removed', true, comma);
    if (a === undefined) return whole('b', b, depth, name, path, 'added', true, comma);
    if (t === typeOf(b) && (t === 'object' || t === 'array')) {
      const [s, e] = t === 'array' ? '[]' : '{}', keysA = Object.keys(a), keysB = Object.keys(b);
      const moved = t === 'object' && !o.keyOrder && keysA.filter((k) => k in b).join('\0') !== keysB.filter((k) => k in a).join('\0');
      rows.push({ depth, a: label + s, b: label + s, path, ...(moved ? { kind: 'changed', top: true, order: true, old: keysA.join(', '), now: keysB.join(', ') } : {}) });
      const items = t === 'array' ? pairItems(a, b).map(([i, j]) => [a[i], b[j], undefined, childPath(path, i ?? j)]) : [...new Set([...keysA, ...keysB])].map((k) => [Object.hasOwn(a, k) ? a[k] : undefined, Object.hasOwn(b, k) ? b[k] : undefined, k, childPath(path, k)]);
      items.forEach(([x, y, k, p], i) => walk(x, y, depth + 1, k, p, i < items.length - 1 ? ',' : ''));
      return rows.push({ depth, a: e + comma, b: e + comma, path });
    }
    const equal = t === typeOf(b) && (t === 'string' ? same(a, b) : plainOf(a) === plainOf(b));
    if (equal) return rows.push({ depth, a: label + show(a) + comma, b: label + show(b) + comma, path });
    const kind = kindOf(a, b), big = [a, b].some((v) => ['object', 'array'].includes(typeOf(v)) && Object.keys(v).length);
    if (!big) return rows.push({ depth, a: label + show(a) + comma, b: label + show(b) + comma, kind, path, top: true, old: a, now: b });
    whole('a', a, depth, name, path, kind, true, comma);
    Object.assign(rows.findLast((r) => r.top), { now: b });
    whole('b', b, depth, name, path, kind, false, comma);
  })(left, right, 0, undefined, '$', '');
  return rows;
}
const brief = (v) => { const s = show(v); return s.length > 80 ? `${s.slice(0, 80)}…` : s; };

const MAX_EDIT = 2000;
// Line by line, by Myers. Texts that differ too much to line up are shown as one block removed and one added.
export function diffLines(left, right, options) {
  const { same } = comparer(options), a = left.split('\n'), b = right.split('\n'), rows = [], n = a.length, m = b.length;
  let start = 0, end = 0;
  while (start < n && start < m && same(a[start], b[start])) start++;
  while (end < n - start && end < m - start && same(a[n - 1 - end], b[m - 1 - end])) end++;
  const x = a.slice(start, n - end), y = b.slice(start, m - end), steps = [], trace = [], v = new Map([[1, 0]]);
  let found = !x.length && !y.length;
  for (let d = 0; !found && d <= Math.min(MAX_EDIT, x.length + y.length); d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v.get(k - 1) < v.get(k + 1)) ? v.get(k + 1) : v.get(k - 1) + 1;
      while (i < x.length && i - k < y.length && same(x[i], y[i - k])) i++;
      v.set(k, i);
      if (i >= x.length && i - k >= y.length) { found = true; break; }
    }
  }
  if (found) {
    let i = x.length, j = y.length;
    for (let d = trace.length - 1; d >= 0; d--) {
      const t = trace[d], k = i - j, down = k === -d || (k !== d && t.get(k - 1) < t.get(k + 1)), pi = d === 0 ? 0 : down ? t.get(k + 1) : t.get(k - 1), pj = d === 0 ? 0 : pi - (down ? k + 1 : k - 1);
      while (i > pi && j > pj && (d === 0 || i > (down ? pi : pi + 1))) steps.push([--i, --j]);
      if (d > 0) { if (down) steps.push([undefined, j = pj]); else steps.push([i = pi, undefined]); }
    }
    steps.reverse();
  } else steps.push(...x.map((_, i) => [i, undefined]), ...y.map((_, j) => [undefined, j]));
  for (let i = 0; i < start; i++) rows.push({ a: a[i], b: b[i] });
  for (let s = 0; s < steps.length;) {
    if (steps[s][0] !== undefined && steps[s][1] !== undefined) { rows.push({ a: x[steps[s][0]], b: y[steps[s][1]] }); s++; continue; }
    const gone = [], come = [];
    while (s < steps.length && (steps[s][0] === undefined || steps[s][1] === undefined)) { const [i, j] = steps[s++]; if (i === undefined) come.push(y[j]); else gone.push(x[i]); }
    for (let i = 0; i < Math.max(gone.length, come.length); i++) rows.push({ a: gone[i], b: come[i], kind: gone[i] === undefined ? 'added' : come[i] === undefined ? 'removed' : 'changed', top: true, old: gone[i], now: come[i] });
  }
  for (let i = end; i > 0; i--) rows.push({ a: a[n - i], b: b[m - i] });
  return rows.map((r) => ({ depth: 0, path: '', ...r }));
}
export function diffBody(a = '', b = '', options) {
  const x = a.trim() && parseExact(a), y = b.trim() && parseExact(b);
  return x && y ? { json: true, rows: diffJson(x.value, y.value, options) } : { json: false, rows: diffLines(a, b, options) };
}

/* Whole requests */
const cookiesOf = (headers) => Object.fromEntries([headers.cookie ?? []].flat().join('; ').split(/;\s*/).filter(Boolean).map((c) => { const at = c.indexOf('='); return at < 0 ? [c, ''] : [c.slice(0, at), c.slice(at + 1)]; }));
const setCookiesOf = (headers) => Object.fromEntries([headers['set-cookie'] ?? []].flat().map((c) => { const at = c.indexOf('='); return [c.slice(0, at), c.slice(at + 1)]; }));
const listed = (pairs) => { const out = {}; for (const [k, v] of pairs) out[k] = k in out ? `${out[k]}\n${v}` : v; return out; };
const lower = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), [v].flat().join('\n')]));
const MEASURED = ['Duration', 'Started', 'Request size', 'Response size', 'Sending', 'Waiting', 'Receiving'];

export function compareRequests(a, b, options = {}) {
  const { o, same, changing } = comparer(options), ignoredHeaders = o.headers.map((h) => h.toLowerCase());
  const table = (name, x, y, { header = false } = {}) => ({ name, rows: [...new Set([...Object.keys(x), ...Object.keys(y)])].map((label) => {
    const va = x[label], vb = y[label];
    if ((header && ignoredHeaders.includes(label)) || (!MEASURED.includes(label) && changing(label, va, vb))) return { label, a: va, b: vb, ignored: true };
    return { label, a: va, b: vb, kind: va === undefined ? vb === undefined ? undefined : 'added' : vb === undefined ? 'removed' : same(va, vb) ? undefined : 'changed' };
  }).filter((r) => r.a !== undefined || r.b !== undefined) });
  const ms = (v) => v === undefined ? undefined : `${Math.round(v * 10) / 10} ms`, bytes = (v) => v === undefined ? undefined : `${v} B`;
  const facts = (e) => { const u = URL.parse(e.url); return { Method: e.method, Status: e.status === undefined ? e.error : `${e.status} ${e.statusText ?? ''}`.trim(), URL: e.url, Scheme: u?.protocol.slice(0, -1), Host: u?.host, Path: u?.pathname, Protocol: e.protocol, 'Content type': e.type || undefined, Duration: ms(e.duration), 'Request size': bytes(e.requestSize), 'Response size': bytes(e.size) }; };
  const timing = (e) => ({ Sending: ms(e.phases?.send), Waiting: ms(e.phases?.wait), Receiving: ms(e.phases?.receive) });
  const text = (m) => !m ? '' : m.binary ? `[binary, ${m.size} bytes]` : m.unavailable ? '[not kept]' : m.text ?? '';
  const body = (name, x, y) => ({ name, body: true, ...diffBody(text(x), text(y), options) });
  const query = (e) => listed([...URL.parse(e.url)?.searchParams ?? []]), reqA = lower(a.request?.headers), reqB = lower(b.request?.headers), resA = lower(a.response?.headers), resB = lower(b.response?.headers);
  const { cookie: _a, ...headA } = reqA, { cookie: _b, ...headB } = reqB, { 'set-cookie': _c, ...outA } = resA, { 'set-cookie': _d, ...outB } = resB;
  return [
    table('Overview', facts(a), facts(b)), table('Query parameters', query(a), query(b)), table('Request headers', headA, headB, { header: true }), table('Request cookies', cookiesOf(a.request?.headers ?? {}), cookiesOf(b.request?.headers ?? {})), body('Request body', a.request, b.request),
    table('Response headers', outA, outB, { header: true }), table('Response cookies', setCookiesOf(a.response?.headers ?? {}), setCookiesOf(b.response?.headers ?? {})), body('Response body', a.response, b.response), table('Timing', timing(a), timing(b)),
  ].map((s) => ({ ...s, changes: s.rows.filter((r) => s.body ? r.top : r.kind).length }));
}

const valueText = (v) => v === undefined ? '' : typeof v === 'string' ? v : show(v);
export const changesOf = (sections) => sections.flatMap((s) => s.rows.filter((r) => s.body ? r.top : r.kind).map((r) => ({ section: s.name, field: s.body ? r.path || 'line' : r.label, kind: r.kind, before: valueText(s.body ? r.old : r.a) || undefined, after: valueText(s.body ? r.now : r.b) || undefined })));
export function diffMarkdown(a, b, sections) {
  const cell = (v) => v === undefined ? '' : `\`${(v.length > 300 ? `${v.slice(0, 300)}…` : v).replaceAll('`', "'").replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')}\``, changes = changesOf(sections);
  const line = (n, e) => `- **${n}:** ${e.method} ${e.url} (${e.status ?? e.error ?? 'no answer'}, ${new Date(e.startedAt).toISOString()})`;
  return [`# Request comparison`, '', line('A', a), line('B', b), '', changes.length ? `${changes.length} differences` : 'No differences', ...sections.filter((s) => s.changes).flatMap((s) => ['', `## ${s.name}`, '', '| Field | Change | A | B |', '|---|---|---|---|', ...changes.filter((c) => c.section === s.name).map((c) => `| ${cell(c.field)} | ${c.kind} | ${cell(c.before)} | ${cell(c.after)} |`)]), ''].join('\n');
}
