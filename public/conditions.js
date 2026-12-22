// Conditions of a rule: a tree of all / any / not around single tests. Used by the proxy, by "Test rule" and by the tests.
import { jsonPath } from './convert.js';
import { parseExact } from './diff.js';

export const FIELDS = {
  method: ['Method'], scheme: ['Scheme'], host: ['Host'], port: ['Port'], url: ['URL'], path: ['Path'], query: ['Query parameter', 'name'], reqHeader: ['Request header', 'name'], reqBody: ['Request body'], reqJson: ['Request JSONPath', 'path'], source: ['Source'],
  status: ['Response status'], resHeader: ['Response header', 'name'], resBody: ['Response body'], resType: ['Response content type'], resJson: ['Response JSONPath', 'path'],
};
export const OPERATORS = { equals: 'equals', notEquals: 'does not equal', contains: 'contains', notContains: 'does not contain', starts: 'starts with', ends: 'ends with', regex: 'matches regex', exists: 'exists', missing: 'does not exist', greater: 'is greater than', less: 'is less than' };
const LATE = ['status', 'resHeader', 'resBody', 'resType', 'resJson'], MAX_DEPTH = 6;
export const readsResponse = (c) => !!c && (c.all ?? c.any ?? (c.not ? [c.not] : undefined))?.some(readsResponse) || LATE.includes(c?.field);
export const readsBody = (c, fields = ['reqBody', 'reqJson']) => !!c && ((c.all ?? c.any ?? (c.not ? [c.not] : undefined))?.some((x) => readsBody(x, fields)) || fields.includes(c.field));

export function checkCondition(c, depth = 0) {
  if (!c || typeof c !== 'object') throw new Error('A condition is missing');
  if (depth > MAX_DEPTH) throw new Error('Conditions are nested too deeply');
  for (const key of ['all', 'any']) if (c[key]) { if (!Array.isArray(c[key]) || !c[key].length) throw new Error('A condition group is empty'); return { [key]: c[key].map((x) => checkCondition(x, depth + 1)) }; }
  if (c.not) return { not: checkCondition(c.not, depth + 1) };
  if (!Object.hasOwn(FIELDS, c.field)) throw new Error('Unknown condition field');
  if (!Object.hasOwn(OPERATORS, c.op)) throw new Error('Unknown condition operator');
  const out = { field: c.field, op: c.op, value: String(c.value ?? '') };
  if (FIELDS[c.field][1]) { out.name = String(c.name ?? '').trim(); if (!out.name) throw new Error(`Enter a ${FIELDS[c.field][1]} for “${FIELDS[c.field][0]}”`); if (FIELDS[c.field][1] === 'path') jsonPath({}, out.name); }
  if (c.op === 'regex') try { new RegExp(out.value); } catch { throw new Error(`Invalid regex: ${out.value}`); }
  if (['greater', 'less'].includes(c.op) && !Number.isFinite(Number(out.value))) throw new Error('Greater and less than need a number');
  return out;
}
const header = (headers = {}, name) => { const k = Object.keys(headers).find((x) => x.toLowerCase() === name.toLowerCase()); return k === undefined ? undefined : [headers[k]].flat().join(', '); };
const fromJson = (text, path) => { const parsed = text && parseExact(text); if (!parsed) return undefined; const [hit] = jsonPath(parsed.value, path); return hit && (typeof hit.value === 'string' ? hit.value : JSON.stringify(hit.value)); };
function read(c, m) {
  const u = m.parsed ??= URL.parse(m.url);
  switch (c.field) {
    case 'method': return m.method; case 'url': return m.url; case 'scheme': return u?.protocol.slice(0, -1); case 'host': return u?.hostname; case 'port': return u && (u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? '443' : '80')); case 'path': return u?.pathname;
    case 'query': return u?.searchParams.get(c.name) ?? undefined; case 'reqHeader': return header(m.headers, c.name); case 'reqBody': return m.body; case 'reqJson': return fromJson(m.body, c.name); case 'source': return m.source;
    case 'status': return m.status === undefined ? undefined : String(m.status); case 'resHeader': return header(m.resHeaders, c.name); case 'resType': return header(m.resHeaders, 'content-type'); case 'resBody': return m.resBody; default: return fromJson(m.resBody, c.name);
  }
}
function test(c, m) {
  const v = read(c, m), w = c.value;
  if (c.op === 'exists') return v !== undefined;
  if (c.op === 'missing') return v === undefined;
  if (c.op === 'notEquals') return v !== w;
  if (c.op === 'notContains') return !v?.includes(w);
  if (v === undefined) return false;
  switch (c.op) { case 'equals': return ['method', 'host', 'scheme'].includes(c.field) ? v.toLowerCase() === w.toLowerCase() : v === w; case 'contains': return v.includes(w); case 'starts': return v.startsWith(w); case 'ends': return v.endsWith(w); case 'regex': return new RegExp(w).test(v); case 'greater': return Number(v) > Number(w); default: return Number(v) < Number(w); }
}
// True, false, or undefined while the answer is not there yet and could still decide it.
export function evaluate(c, m, { answered = false } = {}) {
  if (!c) return true;
  if (c.all) { const r = c.all.map((x) => evaluate(x, m, { answered })); return r.includes(false) ? false : r.includes(undefined) ? undefined : true; }
  if (c.any) { const r = c.any.map((x) => evaluate(x, m, { answered })); return r.includes(true) ? true : r.includes(undefined) ? undefined : false; }
  if (c.not) { const r = evaluate(c.not, m, { answered }); return r === undefined ? undefined : !r; }
  return !answered && LATE.includes(c.field) ? undefined : test(c, m);
}
export const explain = (c) => !c ? 'every request' : c.all ? c.all.map(wrap).join(' and ') : c.any ? c.any.map(wrap).join(' or ') : c.not ? `not ${wrap(c.not)}` : `${FIELDS[c.field][0].toLowerCase()}${c.name ? ` ${c.name}` : ''} ${OPERATORS[c.op]}${['exists', 'missing'].includes(c.op) ? '' : ` “${c.value}”`}`;
const wrap = (c) => (c.all ?? c.any)?.length > 1 ? `(${explain(c)})` : explain(c);
