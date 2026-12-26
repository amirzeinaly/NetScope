// Extensions. NetScope cannot run other people's code safely next to captured traffic, so an extension describes what to do and NetScope does it.
import { docs } from './docs-state.js';
import { formatJson } from './json.js';

export const POINTS = ['formatter', 'exporter', 'codeGenerator', 'analysis', 'contextAction', 'decoder'], PERMISSIONS = ['request.headers', 'request.body', 'response.headers', 'response.body', 'sensitive'];
export const APP = [1, 13, 1];
const ID = /^[a-z\d][a-z\d.-]{2,60}$/, HELPERS = ['json', 'upper', 'lower', 'url', 'base64', 'csv', 'kebab'];
const newer = (v) => { const p = String(v).split('.').map(Number); for (let i = 0; i < 3; i++) if ((p[i] ?? 0) !== APP[i]) return (p[i] ?? 0) > APP[i]; return false; };

// The two that come with NetScope, written the same way as anyone else's.
export const EXAMPLES = [
  { id: 'netscope.json-formatter', name: 'Compact JSON', version: '1.0.0', description: 'Shows JSON with sorted keys, without empty values.', author: 'NetScope', minAppVersion: '1.3.0', permissions: ['response.body'], entry: { type: 'formatter', sortKeys: true, dropNull: true, dropEmpty: true, indent: 2 } },
  { id: 'netscope.csv-exporter', name: 'Requests as CSV', version: '1.0.0', description: 'Saves the selected requests as a table for a spreadsheet.', author: 'NetScope', minAppVersion: '1.3.0', permissions: [], entry: { type: 'exporter', file: 'requests.csv', header: 'time,method,status,url,duration_ms,size', row: '{{startedAt}},{{method}},{{status}},{{url|csv}},{{duration}},{{size}}' } },
];
export function checkManifest(input) {
  const m = input ?? {}, fail = (t) => { throw new Error(`This is not a valid extension: ${t}`); }, text = (k, max = 200) => typeof m[k] === 'string' && m[k].trim() ? m[k].trim().slice(0, max) : fail(`"${k}" is missing`);
  if (!ID.test(m.id)) fail('"id" must look like author.name');
  if (!/^\d+\.\d+\.\d+$/.test(m.version)) fail('"version" must look like 1.0.0');
  if (!/^\d+\.\d+\.\d+$/.test(m.minAppVersion)) fail('"minAppVersion" must look like 1.3.0');
  if (newer(m.minAppVersion)) throw new Error(`This extension needs NetScope ${m.minAppVersion}`);
  if (!Array.isArray(m.permissions) || m.permissions.some((p) => !PERMISSIONS.includes(p))) fail(`"permissions" may hold ${PERMISSIONS.join(', ')}`);
  const e = m.entry;
  if (!e || !POINTS.includes(e.type)) fail(`"entry.type" must be one of ${POINTS.join(', ')}`);
  const strings = Object.values(e).filter((v) => typeof v === 'string');
  for (const s of strings) for (const [, name] of s.matchAll(/\{\{\s*[^}|]+\|\s*(\w+)\s*\}\}/g)) if (!HELPERS.includes(name)) fail(`unknown helper "${name}"`);
  if (['exporter', 'codeGenerator', 'contextAction'].includes(e.type) && !(e.row ?? e.template)) fail('"entry.template" or "entry.row" is missing');
  if (e.type === 'decoder' && !['base64', 'hex', 'url', 'jwt'].includes(e.encoding)) fail('"entry.encoding" must be base64, hex, url or jwt');
  if (e.type === 'analysis' && (!e.when || typeof e.message !== 'string')) fail('"entry.when" and "entry.message" are missing');
  return { id: m.id, name: text('name', 60), version: m.version, description: String(m.description ?? '').slice(0, 500), author: text('author', 100), minAppVersion: m.minAppVersion, permissions: m.permissions, entry: JSON.parse(JSON.stringify(e)), enabled: m.enabled !== false, settings: m.settings && typeof m.settings === 'object' ? m.settings : {} };
}
export const installed = () => [...EXAMPLES.map((x) => ({ ...x, builtIn: true, enabled: docs.extensions?.off?.includes(x.id) !== true })), ...(docs.extensions?.list ?? [])];
const active = (type) => installed().filter((x) => x.enabled && x.entry.type === type);
export const codeExtensions = () => active('codeGenerator'), exporters = () => active('exporter'), formatters = () => active('formatter'), decoders = () => active('decoder'), contextActions = () => active('contextAction'), analyses = () => active('analysis');
let saveDoc = () => { throw new Error('Extensions cannot be saved here'); };
export const connectExtensions = (save) => { saveDoc = save; };
const save = (change) => saveDoc('extensions', { list: docs.extensions?.list ?? [], off: docs.extensions?.off ?? [], ...change });
export async function install(manifest) { const m = checkManifest(manifest); if (EXAMPLES.some((x) => x.id === m.id)) throw new Error('This ID belongs to a built-in extension'); await save({ list: [...(docs.extensions?.list ?? []).filter((x) => x.id !== m.id), m] }); return m; }
export const setEnabled = (x, on) => x.builtIn ? save({ off: on ? (docs.extensions?.off ?? []).filter((id) => id !== x.id) : [...(docs.extensions?.off ?? []), x.id] }) : save({ list: docs.extensions.list.map((y) => y.id === x.id ? { ...y, enabled: on } : y) });
export const uninstall = (x) => save({ list: docs.extensions.list.filter((y) => y.id !== x.id) });
export const configure = (x, settings) => save({ list: docs.extensions.list.map((y) => y.id === x.id ? { ...y, settings } : y) });

export const errors = [];
const guard = (x, work) => { try { return work(); } catch (e) { errors.unshift({ at: Date.now(), id: x.id, message: e.message }); errors.length = Math.min(errors.length, 100); throw new Error(`${x.name}: ${e.message}`); } };
// Only what the extension asked for is there to read; the rest is absent, not empty.
export function visibleTo(x, entry) {
  const may = (p) => x.permissions.includes(p), out = { id: entry.id, method: entry.method, url: may('sensitive') ? entry.url : entry.url.split('?')[0], status: entry.status, statusText: entry.statusText, startedAt: new Date(entry.startedAt).toISOString(), duration: entry.duration, size: entry.size, host: URL.parse(entry.url)?.host, path: URL.parse(entry.url)?.pathname, settings: x.settings ?? {} };
  const hidden = /authorization|cookie|token|secret|api-?key/i;
  for (const part of ['request', 'response']) { out[part] = {}; if (may(`${part}.headers`)) out[part].headers = Object.fromEntries(Object.entries(entry[part]?.headers ?? {}).filter(([k]) => may('sensitive') || !hidden.test(k))); if (may(`${part}.body`)) out[part].body = entry[part]?.text; }
  return out;
}
const helper = { json: (v) => JSON.stringify(v), upper: (v) => String(v).toUpperCase(), lower: (v) => String(v).toLowerCase(), url: (v) => encodeURIComponent(v), base64: (v) => btoa(String.fromCharCode(...new TextEncoder().encode(String(v)))), csv: (v) => { const s = String(v), safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; }, kebab: (v) => String(v).replace(/[^\w]+/g, '-') };
export const fill = (template, data) => template.replace(/\{\{\s*([\w.\-[\]]+)\s*(?:\|\s*(\w+)\s*)?\}\}/g, (_, path, name) => { const v = path.split('.').reduce((o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined, data) ?? '', text = typeof v === 'object' ? JSON.stringify(v) : v; return name ? helper[name](text) : String(text); });
export function runFormatter(x, text) {
  return guard(x, () => {
    const o = x.entry, blank = (v) => v === '' || (v && typeof v === 'object' && !JSON.isRawJSON(v) && !Object.keys(v).length), tidy = (v) => Array.isArray(v) ? v.map(tidy) : v && typeof v === 'object' && !JSON.isRawJSON(v) ? Object.fromEntries((o.sortKeys ? Object.keys(v).sort() : Object.keys(v)).map((k) => [k, tidy(v[k])]).filter(([, y]) => !(o.dropNull && y === null) && !(o.dropEmpty && blank(y)))) : v;
    if (formatJson(text) === undefined) throw new Error('The content is not JSON');
    return JSON.stringify(tidy(JSON.parse(text, (_, v, { source }) => typeof v === 'number' ? JSON.rawJSON(source) : v)), null, Math.min(8, Number(o.indent ?? 2)));
  });
}
export function runExporter(x, entries) { return guard(x, () => ({ file: String(x.entry.file ?? 'export.txt').replace(/[^\w.-]/g, '_'), text: [...(x.entry.header ? [x.entry.header] : []), ...entries.map((e) => fill(x.entry.row ?? x.entry.template, visibleTo(x, e))), ''].join('\n') })); }
export function runExtension(id, entry) { const x = installed().find((y) => y.id === id); return guard(x, () => ({ code: fill(x.entry.template, visibleTo(x, entry)), file: String(x.entry.file ?? 'code.txt').replace(/[^\w.-]/g, '_') })); }
export function runDecoder(x, text) {
  return guard(x, () => { const bin = (s) => new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))), t = text.trim(); return { base64: () => bin(t), url: () => decodeURIComponent(t), jwt: () => t.split('.').slice(0, 2).map((p) => formatJson(bin(p)) ?? '').join('\n'), hex: () => new TextDecoder().decode(Uint8Array.from(t.replace(/\s/g, '').match(/../g) ?? [], (h) => parseInt(h, 16))) }[x.entry.encoding](); });
}
// when: { field: "duration", above: 1000 }, or below, equals, contains
export function runAnalysis(x, entries) {
  return guard(x, () => { const { field, above, below, equals, contains } = x.entry.when; return entries.filter((e) => { const v = String(field).split('.').reduce((o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined, visibleTo(x, e)); return v !== undefined && (above === undefined || v > above) && (below === undefined || v < below) && (equals === undefined || String(v) === String(equals)) && (contains === undefined || String(v).includes(contains)); }).map((e) => ({ id: e.id, text: fill(x.entry.message, visibleTo(x, e)) })); });
}
