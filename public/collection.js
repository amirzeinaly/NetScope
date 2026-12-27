// Reads a Postman collection, and tells how captured calls differ from it. Keeps names and types only: collections often hold tokens.
import { diffShapes, emptyShape, learn, templateOf } from './schema.js';

const MAX_ITEMS = 5000, FORMS = ['urlencoded', 'formdata'], KINDS = ['none', 'json', ...FORMS, 'unreadable', 'other'];
const list = (v) => Array.isArray(v) ? v : [], word = (v, max = 300) => String(v ?? '').slice(0, max);
const isPart = (s) => /^\{.*\}$/.test(s), parts = (path) => path.split('/').filter(Boolean);
// Shapes learn examples too. Those are values, so they are left out.
const bare = (s) => ({ count: Number(s?.count) || 0, types: Object.fromEntries(Object.entries(s?.types ?? {}).map(([k, n]) => [k, Number(n) || 0])), ...(s?.props ? { props: Object.fromEntries(Object.entries(s.props).map(([k, v]) => [k, bare(v)])) } : {}), ...(s?.items ? { items: bare(s.items) } : {}) });
// Postman allows comments and bare {{variables}} in JSON. A variable may hold anything, so it claims no type.
const plain = (text) => String(text ?? '').replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\{\{[^{}]*\}\}/g, (m) => m[0] === '"' ? m : m[0] === '{' ? 'null' : '');
const isJson = (text) => { try { JSON.parse(text); return true; } catch { return false; } };

function address(url, variables) {
  const raw = typeof url === 'string' ? url : url?.raw ?? `${[url?.host].flat().filter(Boolean).join('.')}/${[url?.path].flat().map((p) => p?.value ?? p ?? '').join('/')}`;
  const [, start, rest = ''] = /^((?:[^/]*:\/\/)?[^/]*)(.*)$/s.exec(raw.trim().split(/[?#]/)[0]);
  // Only the start is filled in: further on, a variable is a path parameter.
  let base = start;
  for (let i = 0; i < 5 && base.includes('{{'); i++) base = base.replace(/\{\{([^{}]*)\}\}/g, (all, name) => variables.get(name.trim()) || all);
  let host, path;
  const open = /^(.*\{\{[^{}]*\}\})([^{}]*)$/s.exec(base);
  if (open) path = (/^[.:]/.test(open[2]) ? '' : open[2]) + rest; else { const full = `${base}${rest}`, u = URL.parse(/^[^/]*:\/\//.test(full) ? full : `http://${full}`); host = u?.host; path = full.replace(/^(?:[^/]*:\/\/)?[^/]*/, ''); }
  const query = Array.isArray(url?.query) ? url.query.map((q) => ({ name: q?.key, disabled: !!q?.disabled })) : [...new URLSearchParams(raw.split('#')[0].split('?')[1] ?? '').keys()].map((name) => ({ name, disabled: false }));
  return { host, base: open ? word(start) : undefined, path: templateOf(`/${parts(path).map((p) => p[0] === ':' ? `{${p.slice(1)}}` : p.includes('{{') ? `{${p.replace(/[{}]/g, '')}}` : p).join('/')}`), query: query.filter((q) => q.name) };
}
function bodyOf(body) {
  if (!body || body.disabled) return { kind: 'none' };
  if (FORMS.includes(body.mode)) return { kind: body.mode, fields: list(body[body.mode]).filter((f) => f?.key).map((f) => ({ name: f.key, disabled: !!f.disabled })) };
  if (body.mode !== 'raw') return { kind: body.mode ? 'other' : 'none' };
  const text = plain(body.raw);
  return !text.trim() ? { kind: 'none' } : isJson(text) ? { kind: 'json', text } : { kind: [undefined, 'json'].includes(body.options?.raw?.language) ? 'unreadable' : 'other' };
}
// The same request saved more than once: what is not in all of them, or is switched off, is optional.
function names(groups) {
  const all = new Map();
  for (const g of groups) for (const name of new Set(g.map((x) => x.name))) { const at = all.get(name) ?? { name: word(name), on: 0 }; if (g.some((x) => x.name === name && !x.disabled)) at.on++; all.set(name, at); }
  return [...all.values()].map(({ name, on }) => ({ name, optional: on < groups.length }));
}
export function readCollection(input) {
  const source = input?.collection ?? input;
  if (Array.isArray(source?.requests)) throw new Error('This is an old collection. Export it from Postman as Collection v2.1.');
  if (!Array.isArray(source?.item)) throw new Error('This is not a Postman collection. Export it from Postman as Collection v2.1.');
  const variables = new Map(list(source.variable).filter((v) => !v?.disabled && v?.value).map((v) => [v.key ?? v.id, String(v.value)])), found = [];
  (function walk(items, folder) {
    for (const it of items) {
      if (Array.isArray(it?.item)) walk(it.item, [...folder, word(it.name)]);
      else if (it?.request) { const r = typeof it.request === 'string' ? { url: it.request } : it.request; found.push({ name: [...folder, word(it.name)].join(' / '), method: word(r.method || 'GET', 20).toUpperCase(), ...address(r.url, variables), body: bodyOf(r.body), answers: list(it.response).filter((x) => x?.code && x.body).map((x) => [x.code, plain(x.body)]) }); }
    }
  })(source.item, []);
  if (!found.length) throw new Error('This collection has no requests');
  const items = [...Map.groupBy(found, (f) => `${f.method} ${f.host ?? f.base}${f.path}`).values()].map((same) => {
    const { name, method, host, base, path } = same[0], bodies = same.map((f) => f.body), kind = bodies.find((b) => b.kind !== 'none')?.kind ?? 'none', own = bodies.filter((b) => b.kind === kind), answers = Map.groupBy(same.flatMap((f) => f.answers), ([code]) => code);
    return { name, method, host, base, path, query: names(same.map((f) => f.query)), body: { kind, ...(FORMS.includes(kind) ? { fields: names(own.map((b) => b.fields)) } : kind === 'json' ? { shape: learn(own.map((b) => b.text)) } : {}) }, responses: Object.fromEntries([...answers].map(([code, texts]) => [code, learn(texts.map(([, t]) => t))]).filter(([, s]) => s.count)) };
  });
  return checkCollection({ name: source.info?.name, at: Date.now(), items });
}
// Rebuilt from known parts, so nothing else in a file is ever stored.
export function checkCollection(v) {
  if (!Array.isArray(v?.items) || v.items.length > MAX_ITEMS) throw new Error('Invalid collection');
  const named = (l) => list(l).map((x) => ({ name: word(x?.name), optional: !!x?.optional }));
  return { name: word(v.name || 'Collection', 200), at: Number(v.at) || 0, items: v.items.map((i) => ({ name: word(i?.name), method: word(i?.method, 20), ...(i?.host ? { host: word(i.host) } : { base: word(i?.base) }), path: word(i?.path, 2000), query: named(i?.query), body: { kind: KINDS.includes(i?.body?.kind) ? i.body.kind : 'none', ...(i?.body?.fields ? { fields: named(i.body.fields) } : {}), ...(i?.body?.shape ? { shape: bare(i.body.shape) } : {}) }, responses: Object.fromEntries(Object.entries(i?.responses ?? {}).filter(([k]) => /^\d{3}$/.test(k)).map(([k, s]) => [k, bare(s)])) })) };
}

// How well a saved request fits an endpoint. Without a known host its path may lack the start, such as /api/v3.
function fit(item, e, templates) {
  if (item.method !== e.method.toUpperCase()) return 0;
  const a = parts(item.host ? templateOf(item.path, templates?.[e.host]) : item.path), b = parts(e.path), tail = b.slice(b.length - a.length);
  if (!a.length || a.length > b.length || (item.host && a.length !== b.length)) return 0;
  let score = 0, literal = false;
  for (const [i, p] of a.entries()) { if (p === tail[i] && !isPart(p)) { score += 3; literal = true; } else if (isPart(p)) score += isPart(tail[i]) ? 2 : 1; else return 0; }
  return literal ? score + (item.host === e.host ? 0.5 : 0) : 0;
}
// The saved requests that fit an endpoint best. More than one means it cannot be told which is meant.
export function itemsFor(collection, e, templates) {
  const scored = collection.items.map((item) => [item, fit(item, e, templates)]).filter(([, n]) => n), top = Math.max(...scored.map(([, n]) => n));
  return scored.filter(([, n]) => n === top).map(([item]) => item);
}
export function matchCollection(collection, all, templates) {
  const by = new Map(collection.items.map((i) => [i, []]));
  for (const e of all) { const fits = itemsFor(collection, e, templates); for (const i of fits) by.get(i).push({ endpoint: e, ambiguous: fits.length > 1 }); }
  return [...by].map(([item, matches]) => ({ item, matches }));
}

const KIND = { 'Removed field': 'Not sent', 'Added field': 'Not in the collection', 'Changed type': 'Different type', 'Sometimes missing': 'Sometimes sent' };
// `seen` comes from shapesOf. Senders are kept apart: what a website sends must not hide what the app leaves out.
export function differences(item, seen) {
  const out = [], add = (from, where, path, kind, level, note) => out.push({ from, where, path, kind, level, ...(note ? { note } : {}) });
  const compareNames = (from, where, expected, sent, calls) => {
    for (const { name, optional } of expected) { const n = sent[name] ?? 0; if (!n) add(from, where, name, 'Not sent', optional ? 'Informational' : 'Warning', optional ? 'Optional in the collection' : `In none of ${calls}`); else if (n < calls && !optional) add(from, where, name, 'Sometimes sent', 'Informational', `In ${n} of ${calls}`); }
    for (const name of Object.keys(sent)) if (!expected.some((x) => x.name === name)) add(from, where, name, 'Not in the collection', 'Informational');
  };
  const compareShapes = (from, where, a, b, answer) => { for (const c of diffShapes(a, b)) if (KIND[c.kind]) { const optional = c.kind === 'Removed field' && c.level === 'Informational', kind = answer ? KIND[c.kind].replace('sent', 'answered') : KIND[c.kind]; add(from, where, c.path, kind, ['Removed field', 'Changed type'].includes(c.kind) && !optional ? 'Warning' : 'Informational', c.kind === 'Changed type' ? `${c.before} in the collection, ${c.after} in calls` : optional ? 'Optional in the collection' : undefined); } };
  for (const [from, s] of Object.entries(seen.senders)) {
    compareNames(from, 'Query', item.query, s.query, s.calls);
    const { kind, fields, shape } = item.body, form = FORMS.includes(kind), same = form ? s.bodies.form : s.bodies.json;
    if (kind === 'unreadable') add(from, 'Body', '$', 'Not compared', 'Informational', 'The JSON in the collection could not be read');
    else if (form || kind === 'json') {
      if (same) form ? compareNames(from, 'Form', fields, s.form, same) : compareShapes(from, 'Body', shape, s.shape);
      else if (s.bodies.unread) add(from, 'Body', '$', 'Not compared', 'Informational', 'The captured body could not be read');
      else add(from, 'Body', '$', s.bodies.none === s.calls ? 'Not sent' : 'Different kind of body', 'Warning', `${form ? 'A form' : 'JSON'} in the collection`);
    } else if (kind === 'none' && s.bodies.json + s.bodies.form) add(from, 'Body', '$', 'Not in the collection', 'Informational');
  }
  for (const [status, shape] of Object.entries(item.responses)) if (seen.responses[status]?.count) compareShapes('Server', `Response ${status}`, shape, seen.responses[status] ?? emptyShape(), true);
  return out;
}
