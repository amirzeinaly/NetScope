import { isAbsolute } from 'node:path';
import { checkCondition, evaluate, readsBody, readsResponse } from '../public/conditions.js';
import { parseExact } from '../public/diff.js';
import { jsonPath } from '../public/convert.js';
import { checkScenario } from './scenario.js';

const ACTIONS = ['mock', 'breakRequest', 'breakResponse', 'breakBoth', 'redirect', 'transformRequest', 'transformResponse', 'close', 'reset', 'timeout', 'scenario', 'wsRewrite', 'wsDrop', 'wsBreak'];
const DIRECTIONS = ['both', 'toServer', 'toClient'];
const MAX_DELAY = 120_000;
export const EDITS = ['setStatus', 'setQuery', 'removeQuery', 'jsonSet', 'jsonRemove'];
function checkEdit(e, action) {
  if (!EDITS.includes(e.type)) throw new Error('Unknown change');
  const out = { type: e.type, name: String(e.name ?? '').trim(), value: String(e.value ?? '') };
  if (e.type === 'setStatus') { if (action !== 'transformResponse') throw new Error('Only a response has a status'); if (!(Number(out.value) >= 200 && Number(out.value) <= 599)) throw new Error('Status code must be between 200 and 599'); } else if (!out.name) throw new Error('Enter what to change');
  if (/Query$/.test(e.type) && action !== 'transformRequest') throw new Error('Only a request has query parameters');
  if (/^json/.test(e.type)) { target(out.name); if (e.type === 'jsonSet' && !parseExact(out.value)) throw new Error(`Write the new value as JSON, with quotes around text: ${out.value}`); }
  return out;
}
// The last part of a path is what changes, everything before it says where.
function target(path) { const m = /^(.*?)(?:\.([\p{L}_$][\p{L}\p{N}_$-]*)|\[(\d+)\]|\["([^"]+)"\])$/u.exec(path); if (!m) throw new Error(`Write the path like $.data.name: ${path}`); jsonPath({}, m[1]); return [m[1], m[3] === undefined ? m[2] ?? m[4] : Number(m[3])]; }
export function applyEdits(edits, { url, body, status }) {
  const out = {};
  let root, touched = false;
  for (const e of edits) {
    if (e.type === 'setStatus') out.status = Number(e.value);
    else if (/Query$/.test(e.type)) { const u = new URL(out.url ?? url); if (e.type === 'setQuery') u.searchParams.set(e.name, e.value); else u.searchParams.delete(e.name); out.url = u.href; } else {
      root ??= parseExact(body ?? '');
      if (!root) continue;
      const [where, key] = target(e.name);
      for (const { value } of jsonPath(root.value, where)) {
        if (value === null || typeof value !== 'object' || JSON.isRawJSON(value) || key === '__proto__') continue;
        if (e.type === 'jsonSet') { value[key] = parseExact(e.value).value; touched = true; } else if (Object.hasOwn(value, key)) { if (Array.isArray(value)) value.splice(key, 1); else delete value[key]; touched = true; }
      }
    }
  }
  if (touched) out.body = JSON.stringify(root.value);
  return out;
}

const asRegex = (pattern, flags) => {
  const match = /^\/(.+)\/$/.exec(pattern);
  return match && new RegExp(match[1], flags);
};

// Matches a URL or a body: plain text anywhere in it, or /regex/.
export function compilePattern(pattern) {
  const regex = asRegex(pattern, 'i');
  return regex ? (text) => regex.test(text) : (text) => text.includes(pattern);
}

function compileHeader(header) {
  if (!header) return () => true;
  const [name, ...rest] = header.split(':');
  const key = name.trim().toLowerCase(), value = rest.join(':').trim();
  return (headers) => Object.entries(headers).some(([k, v]) => k.toLowerCase() === key && String(v ?? '').includes(value));
}

// Turns stored or submitted rules into a known shape, so files from older versions still load.
export function checkRules(input) {
  if (!Array.isArray(input)) throw new Error('Invalid rule list');
  return input.map((r) => {
    if (!r.pattern && !r.when) throw new Error('Enter a URL to match');
    if (r.pattern) compilePattern(r.pattern);
    const when = r.when ? checkCondition(r.when) : undefined;
    if (when && readsResponse(when) && !['transformResponse', 'breakResponse'].includes(r.action)) throw new Error('Conditions about the response only work with actions on the response');
    const responseDelay = Number(r.responseDelay || 0), limit = Number(r.limit || 0);
    if (!(responseDelay >= 0 && responseDelay <= MAX_DELAY)) throw new Error('Delay must be between 0 and 120000 ms');
    if (!(Number.isInteger(limit) && limit >= 0)) throw new Error('The limit must be a whole number, or 0 for none');
    if (!ACTIONS.includes(r.action)) throw new Error('Unknown rule action');
    const status = Number(r.status ?? 200), delay = Number(r.delay || 0);
    if (r.action === 'mock' && !(status >= 200 && status <= 599)) throw new Error('Status code must be between 200 and 599');
    if (!(delay >= 0 && delay <= MAX_DELAY)) throw new Error('Delay must be between 0 and 120000 ms');
    if (r.action === 'redirect' && !/^https?:$/.test(URL.parse(r.target)?.protocol)) throw new Error('Target must look like https://example.com');
    if (r.find) asRegex(r.find, 'g');
    if (r.bodyMatch) compilePattern(r.bodyMatch);
    if (r.file && !isAbsolute(r.file)) throw new Error('Enter the full path of the response file');
    return {
      id: String(r.id), name: String(r.name ?? ''), group: String(r.group ?? '').trim(), enabled: !!r.enabled, method: String(r.method ?? ''), pattern: String(r.pattern ?? ''),
      header: String(r.header ?? ''), bodyMatch: String(r.bodyMatch ?? ''), file: String(r.file ?? ''), action: r.action, delay, status, headers: r.headers ?? {}, body: String(r.body ?? ''),
      target: r.action === 'redirect' ? new URL(r.target).origin : '', setHeaders: r.setHeaders ?? {},
      removeHeaders: (r.removeHeaders ?? []).map(String), direction: DIRECTIONS.includes(r.direction) ? r.direction : 'both', find: String(r.find ?? ''), replace: String(r.replace ?? ''),
      ...(r.description ? { description: String(r.description).slice(0, 500) } : {}), ...(when ? { when } : {}), ...(limit ? { limit } : {}), ...(responseDelay ? { responseDelay } : {}), ...(r.edits?.length ? { edits: r.edits.map((e) => checkEdit(e, r.action)) } : {}), ...(r.action === 'scenario' ? { scenario: checkScenario(r.scenario) } : {}),
    };
  });
}

export function compileRule(rule) {
  const url = rule.pattern ? compilePattern(rule.pattern) : () => true, header = compileHeader(rule.header);
  return {
    ...rule,
    ws: rule.action.startsWith('ws'),
    matches: (req) => rule.enabled && (!rule.method || rule.method === req.method) && url(req.url) && header(req.headers) && (!rule.when || readsBody(rule.when) || evaluate(rule.when, { method: req.method, url: req.url, headers: req.headers, source: req.sourceName }) !== false),
    matchesBody: rule.bodyMatch || (rule.when && readsBody(rule.when)) ? (text, req) => (!rule.bodyMatch || compilePattern(rule.bodyMatch)(text)) && (!rule.when || evaluate(rule.when, { method: req.method, url: req.url, headers: req.headers, source: req.sourceName, body: text }) !== false) : undefined,
    late: !!rule.when && readsResponse(rule.when),
  };
}

// Returns only what the rule changes. Bodies are edited as text, never re-serialised, so numbers stay exact.
export function transform(rule, headers, text) {
  const change = {};
  const names = Object.keys(rule.setHeaders);
  if (names.length || rule.removeHeaders.length) {
    const drop = [...names, ...rule.removeHeaders].map((n) => n.toLowerCase());
    change.headers = { ...Object.fromEntries(Object.entries(headers).filter(([k]) => !drop.includes(k.toLowerCase()))), ...rule.setHeaders };
  }
  if (rule.find && text) {
    const regex = asRegex(rule.find, 'g');
    const next = regex ? text.replace(regex, rule.replace) : text.replaceAll(rule.find, () => rule.replace);
    if (next !== text) change.body = next;
  }
  return change;
}

export const fillHeaders = (headers, expand) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => expand(x)) : expand(v)]));
// All that a rewrite rule changes in a message, which earlier rules may have changed already.
export function rewrite(rule, { url, headers, body }, expand) {
  const change = transform({ ...rule, setHeaders: fillHeaders(rule.setHeaders, expand), replace: expand(rule.replace) }, headers, body);
  return Object.assign(change, rule.edits && applyEdits(rule.edits, { url, body: change.body ?? body }));
}
