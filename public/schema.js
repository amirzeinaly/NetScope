// Learns the shape of JSON from real samples, and compares shapes. What a handful of samples cannot prove is reported as such.
import { childPath, pathPattern } from './redact.js';
import { parseExact, typeOf } from './diff.js';

const ID_PART = /^\d+$|^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$|^[\da-f]{16,}$|^[0-7][\dA-HJKMNP-TV-Z]{25}$/i;
const template = (path) => { let n = 0; return path.split('/').map((p) => ID_PART.test(p) ? `{id${++n > 1 ? n : ''}}` : p).join('/'); };
const matches = (pattern, path) => { const a = pattern.split('/'), b = path.split('/'); return a.length === b.length && a.every((p, i) => /^\{.+\}$/.test(p) ? b[i] !== '' : p === b[i]); };
// Numbers, UUIDs and long hex parts are surely IDs. Anything else needs a template written by the user.
export const templateOf = (path, own = []) => own?.find((t) => matches(t, path)) ?? template(path);
export function checkTemplate(text) {
  const t = String(text).trim();
  if (!/^\/[^?#\s]*$/.test(t) || /\{[^}/]*$|\{\}|\{[^}]*\//.test(t)) throw new Error('Write the path like /users/{id}/orders');
  return t;
}
// A rule pattern for every request of an endpoint, whatever its IDs are.
export const patternOf = (host, path) => `/^https?:\\/\\/${[host, ...path.split('/').slice(1).map((p) => /^\{.+\}$/.test(p) ? undefined : p)].map((p) => p === undefined ? '[^\\/?#]+' : p.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\/')}(?:[?#]|$)/`;
export function pathParameters(pattern, path) { const b = path.split('/'); return Object.fromEntries(pattern.split('/').flatMap((p, i) => /^\{.+\}$/.test(p) ? [[p.slice(1, -1), b[i]]] : [])); }

const MAX_EXAMPLES = 3, MAX_VALUES = 12, MAX_ITEMS = 2000;
const FORMATS = [['date-time', /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?$/], ['date', /^\d{4}-\d\d-\d\d$/], ['uuid', /^[\da-f]{8}-([\da-f]{4}-){3}[\da-f]{12}$/i], ['email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/], ['uri', /^https?:\/\/\S+$/], ['decimal', /^-?\d+(\.\d+)?$/]];
const formatOf = (s) => FORMATS.find(([, r]) => r.test(s))?.[0] ?? 'text';
export const emptyShape = () => ({ count: 0, types: {} });
const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };

export function observe(shape, value, at = Date.now()) {
  const t = typeOf(value), type = t === 'number' ? (/^-?\d+$/.test(JSON.isRawJSON(value) ? value.rawJSON : String(value)) ? 'integer' : 'number') : t;
  shape.count++;
  bump(shape.types, type);
  shape.first = Math.min(shape.first ?? at, at);
  shape.last = Math.max(shape.last ?? at, at);
  if (t === 'object') { shape.props ??= {}; for (const [k, v] of Object.entries(value)) { if (!Object.hasOwn(shape.props, k)) Object.defineProperty(shape.props, k, { value: emptyShape(), enumerable: true, writable: true, configurable: true }); observe(shape.props[k], v, at); } } else if (t === 'array') { shape.items ??= emptyShape(); for (const v of value.slice(0, MAX_ITEMS)) observe(shape.items, v, at); } else if (t !== 'null') {
    const text = JSON.isRawJSON(value) ? value.rawJSON : String(value).slice(0, 200);
    shape.examples ??= [];
    if (shape.examples.length < MAX_EXAMPLES && !shape.examples.includes(text)) shape.examples.push(text);
    if (t === 'string') { bump(shape.formats ??= {}, formatOf(value)); if (shape.values !== null) { shape.values ??= []; if (!shape.values.includes(text)) { shape.values.push(text); if (shape.values.length > MAX_VALUES) shape.values = null; } } }
  }
  return shape;
}
export function learn(texts) { const shape = emptyShape(); for (const t of texts) { const [text, at] = [t].flat(), parsed = parseExact(text); if (parsed) observe(shape, parsed.value, at); } return shape; }
export const typesOf = (s) => { const t = Object.keys(s.types).filter((x) => x !== 'null'); return t.includes('number') ? t.filter((x) => x !== 'integer') : t; };
export const nullable = (s) => !!s.types.null;
const describeType = (s) => { const t = typesOf(s); return `${t.map((x) => x[0].toUpperCase() + x.slice(1)).join(' or ') || 'Null'}${nullable(s) && t.length ? ', nullable' : ''}`; };
// An enum is only claimed when few short values keep coming back.
const enumOf = (s) => s.values && s.values.length > 1 && s.values.length <= 8 && s.count >= s.values.length * 3 && s.values.every((v) => /^[\w -]{1,40}$/.test(v)) && !s.formats?.decimal ? s.values.toSorted() : undefined;
const formatFor = (s) => { const f = Object.keys(s.formats ?? {}); return f.length === 1 && f[0] !== 'text' ? f[0] : undefined; };
const required = (parent, child) => child.count === (parent.types.object ?? 0);

const ENOUGH = 3;
// `contract` means the previous shape is an agreed one, not just what was seen: only then a break is certain.
export function diffShapes(before, after, { contract = false, ignore = [] } = {}) {
  const out = [], skip = ignore.filter(Boolean).map(pathPattern), example = (s) => s?.examples?.[0] ?? (s?.types.object ? '{…}' : s?.types.array ? '[…]' : s ? 'null' : undefined);
  const add = (kind, path, a, b, level, note) => { if (!skip.some((t) => t(path.replaceAll('[*]', '[0]')))) out.push({ kind, path, level: level === 'breaking' ? contract ? 'Confirmed breaking' : 'Potentially breaking' : level, before: a && describeType(a), after: b && describeType(b), beforeExample: example(a), afterExample: example(b), first: b?.first ?? a?.first, last: b?.last ?? a?.last, count: b?.count ?? 0, note }); };
  (function walk(a, b, path) {
    const ta = typesOf(a), tb = typesOf(b), same = ta.length === tb.length && ta.every((t) => tb.includes(t)), numbers = [...ta, ...tb].every((t) => t === 'integer' || t === 'number');
    if (ta.length && tb.length && !same) add('Changed type', path, a, b, numbers ? 'Warning' : 'breaking');
    if (!nullable(a) && nullable(b)) add('Now nullable', path, a, b, b.count >= ENOUGH && a.count >= ENOUGH ? 'breaking' : 'Warning', a.count < ENOUGH ? `Only ${a.count} earlier samples` : undefined); else if (nullable(a) && !nullable(b) && b.count >= ENOUGH) add('No longer null', path, a, b, 'Informational', 'No null seen, which is not proof');
    if (a.props && b.props) for (const k of new Set([...Object.keys(a.props), ...Object.keys(b.props)])) {
      const x = Object.hasOwn(a.props, k) ? a.props[k] : undefined, y = Object.hasOwn(b.props, k) ? b.props[k] : undefined, p = childPath(path, k), seen = b.types.object ?? 0;
      if (!x) add('Added field', p, undefined, y, 'Informational');
      else if (!y) { const certain = required(a, x); add('Removed field', p, x, undefined, certain && seen >= ENOUGH ? 'breaking' : certain ? 'Warning' : 'Informational', certain ? seen < ENOUGH ? `Missing in ${seen} ${seen === 1 ? 'response' : 'responses'}, too few to be sure` : undefined : 'It was already missing at times'); } else {
        if (required(a, x) && !required(b, y)) add('Sometimes missing', p, x, y, 'Warning', `In ${y.count} of ${seen}`);
        walk(x, y, p);
      }
    }
    if (a.items && b.items && a.items.count && b.items.count) walk(a.items, b.items, `${path}[*]`);
    const fa = formatFor(a), fb = formatFor(b);
    if (same && fa && fb && fa !== fb) add('Changed format', path, a, b, 'Warning', `${fa} to ${fb}`);
    const ea = enumOf(a), news = ea && b.values?.filter((v) => !ea.includes(v));
    if (news?.length) add('New enum value', path, a, b, 'Warning', news.join(', '));
  })(before, after, '$');
  return out;
}

export const LEVELS = ['Informational', 'Warning', 'Potentially breaking', 'Confirmed breaking'];
// Request and answers of an endpoint at once. Only answers with the same status are compared.
export function diffEndpoint(before, after, options) {
  return [['Request', before.request, after.request], ...Object.keys({ ...before.responses, ...after.responses }).map((s) => [`Response ${s}`, before.responses[s], after.responses[s]])]
    .flatMap(([where, a, b]) => a?.count && b?.count ? diffShapes(a, b, options).map((c) => ({ ...c, where })) : []);
}

export function toJsonSchema(shape, { title, draft = true } = {}) {
  const make = (s) => {
    const types = typesOf(s), out = {}, all = [...types, ...(nullable(s) ? ['null'] : [])];
    if (all.length) out.type = all.length === 1 ? all[0] : all;
    if (s.props) { out.properties = Object.fromEntries(Object.entries(s.props).map(([k, v]) => [k, make(v)])); const need = Object.entries(s.props).filter(([, v]) => required(s, v)).map(([k]) => k); if (need.length) out.required = need; }
    if (s.items) out.items = s.items.count ? make(s.items) : {};
    const format = formatFor(s), values = enumOf(s);
    if (format && format !== 'decimal' && types.length === 1) out.format = format;
    if (values && types.length === 1) out.enum = nullable(s) ? [...values, null] : values;
    return out;
  };
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...(title ? { title } : {}), ...(draft ? { $comment: `Inferred from ${shape.count} ${shape.count === 1 ? 'sample' : 'samples'}. Required, null and enum rules are observations, not a contract.` } : {}), ...make(shape) };
}
