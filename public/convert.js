// Conversions behind Data tools and the viewer. Pure functions. Numbers are handled as text, so nothing is rounded.
import { parseExact, typeOf } from './diff.js';
import { childPath } from './redact.js';

const utf8 = (s) => new TextEncoder().encode(s), text = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const binary = (bytes) => { let out = ''; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };
export const base64Encode = (s) => btoa(binary(utf8(s)));
export function base64Decode(s) { let raw; try { raw = Uint8Array.from(atob(s.replace(/\s/g, '').replace(/^data:[^,]*,/, '').replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)); } catch { throw new Error('This is not Base64'); } try { return text(raw); } catch { throw new Error(`These are ${raw.length} bytes of binary data, not text`); } }
export function urlDecode(s) { try { return decodeURIComponent(s.replaceAll('+', ' ')); } catch { throw new Error('This is not valid URL encoding'); } }
export const unicodeEscape = (s) => s.replace(/[^\x20-\x7e\n\t]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const unicodeUnescape = (s) => s.replace(/\\u\{([\da-f]{1,6})\}|\\u([\da-f]{4})/gi, (m, a, b) => { const n = parseInt(a ?? b, 16); return n > 0x10ffff ? m : a ? String.fromCodePoint(n) : String.fromCharCode(n); });
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', times: '×', euro: '€' };
export const htmlDecode = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => { if (n) return ENTITIES[n] ?? m; const c = h ? parseInt(h, 16) : Number(d); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; });
export function formatNumber(source) { const plain = toDecimal(source), [, sign, whole, rest = ''] = /^([-+]?)(\d+)(\.\d+)?$/.exec(plain); return sign + whole.replace(/\B(?=(\d{3})+$)/g, ',') + rest; }
// Scientific notation written out in full, digit by digit.
export function toDecimal(source) {
  const m = /^\s*([-+]?)(\d+)(?:\.(\d*))?(?:e([-+]?\d+))?\s*$/i.exec(String(source).replaceAll(',', ''));
  if (!m) throw new Error('This is not a number');
  const [, sign, whole, part = '', exp = '0'] = m, shift = Number(exp);
  if (Math.abs(shift) > 5000) throw new Error('The exponent is too large to write out');
  const digits = whole + part, point = whole.length + shift, padded = point <= 0 ? '0'.repeat(1 - point) + digits : digits.padEnd(point, '0'), at = Math.max(1, point);
  const head = padded.slice(0, at).replace(/^0+(?=\d)/, ''), tail = padded.slice(at);
  return `${sign === '-' ? '-' : ''}${head}${tail ? `.${tail}` : ''}`;
}
export const decimals = (source) => (toDecimal(source).split('.')[1] ?? '').length;
export function byteSize(source) { const n = Number(String(source).replaceAll(',', '')); if (!(n >= 0)) throw new Error('This is not a number of bytes'); const units = ['B', 'KB', 'MB', 'GB', 'TB'], i = n ? Math.min(4, Math.floor(Math.log(n) / Math.log(1024))) : 0; return `${n.toLocaleString('en')} bytes = ${(n / 1024 ** i).toFixed(i ? 2 : 0)} ${units[i]}`; }

// 2001 to 2099, in seconds, milliseconds or microseconds, or an ISO date. Anything else is not taken for a time.
export function momentOf(value) {
  const s = String(value).trim();
  if (/^\d{10}(\.\d+)?$/.test(s)) return new Date(Number(s) * 1000);
  if (/^\d{13}$/.test(s)) return new Date(Number(s));
  if (/^\d{16}$/.test(s)) return new Date(Number(s) / 1000);
  if (/^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(s)) { const d = new Date(s.replace(' ', 'T')); return Number.isNaN(d.getTime()) ? undefined : d; }
  return undefined;
}
const jalali = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' });
export const jalaliDate = (d) => { const p = Object.fromEntries(jalali.formatToParts(d).map((x) => [x.type, x.value])); return `${p.year}/${p.month}/${p.day}`; };
const two = (n) => String(n).padStart(2, '0');
export function describeMoment(d) { const clock = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; return { iso: d.toISOString(), local: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock}`, jalali: `${jalaliDate(d)} ${clock}`, seconds: String(Math.floor(d.getTime() / 1000)), milliseconds: String(d.getTime()) }; }
export function hint(value, isNumber) {
  const at = momentOf(value);
  if (at) { const m = describeMoment(at); return `${m.local} · ${m.jalali} (Jalali)`; }
  if (!/^[-+]?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(value) || (!isNumber && value.length < 5)) return undefined;
  const n = decimals(value), full = formatNumber(value);
  return full === value && !n ? undefined : `${full}${n ? ` · ${n} decimal ${n === 1 ? 'place' : 'places'}` : ''}`;
}

/* JSONPath: $.a.b, ['key'], [0], [-1], [1:3], [*], ..key and filters such as [?(@.price > 10)] */
export function jsonPath(root, path) {
  const steps = [], p = path.trim();
  if (p[0] !== '$') throw new Error('Start with $');
  let at = 1;
  const fail = () => { throw new Error(`Cannot read the path at “${p.slice(at, at + 20)}”`); };
  while (at < p.length) {
    let m;
    const rest = p.slice(at);
    if ((m = /^\.\.(?:([\p{L}_$][\p{L}\p{N}_$-]*)|(\*))/u.exec(rest))) steps.push({ deep: true, key: m[1], all: !!m[2] });
    else if ((m = /^\.\.(?=\[)/.exec(rest))) steps.push({ deep: true, self: true });
    else if ((m = /^\.([\p{L}_$][\p{L}\p{N}_$-]*)/u.exec(rest))) steps.push({ key: m[1] });
    else if ((m = /^(?:\.\*|\[\*\])/.exec(rest))) steps.push({ all: true });
    else if ((m = /^\[(-?\d+)\]/.exec(rest))) steps.push({ index: Number(m[1]) });
    else if ((m = /^\[(-?\d*):(-?\d*)\]/.exec(rest))) steps.push({ slice: [m[1] === '' ? undefined : Number(m[1]), m[2] === '' ? undefined : Number(m[2])] });
    else if ((m = /^\[(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\]/.exec(rest))) steps.push({ key: (m[1] ?? m[2]).replace(/\\(.)/g, '$1') });
    else if ((m = /^\[\?\(?\s*@((?:\.[\p{L}_$][\p{L}\p{N}_$-]*)*)\s*(?:(==|!=|>=|<=|>|<|=~)\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?[\d.]+|true|false|null|\/(?:[^/\\]|\\.)+\/i?))?\s*\)?\]/u.exec(rest))) steps.push({ filter: { keys: m[1].split('.').filter(Boolean), op: m[2], value: m[3] } });
    else fail();
    at += m[0].length;
  }
  const kids = (v) => Array.isArray(v) ? v.map((x, i) => [i, x]) : typeOf(v) === 'object' ? Object.entries(v) : [], plain = (v) => JSON.isRawJSON(v) ? Number(v.rawJSON) : v;
  const passes = ({ keys, op, value }, v) => {
    const x = keys.reduce((o, k) => typeOf(o) === 'object' && Object.hasOwn(o, k) ? o[k] : undefined, v);
    if (!op) return x !== undefined;
    if (op === '=~') { const m = /^\/(.+)\/(i?)$/.exec(value); return !!m && typeof x === 'string' && new RegExp(m[1], m[2]).test(x); }
    const w = value[0] === "'" ? value.slice(1, -1) : JSON.parse(value), y = plain(x);
    return op === '==' ? y === w : op === '!=' ? y !== w : y === undefined || y === null ? false : op === '>' ? y > w : op === '<' ? y < w : op === '>=' ? y >= w : y <= w;
  };
  let found = [['$', root]];
  for (const s of steps) {
    if (s.deep) { const all = [], visit = (path, v) => { all.push([path, v]); for (const [k, x] of kids(v)) visit(childPath(path, k), x); }; for (const [q, v] of found) visit(q, v); found = all; if (s.self) continue; }
    found = found.flatMap(([q, v]) => {
      if (s.all) return kids(v).map(([k, x]) => [childPath(q, k), x]);
      if (s.key !== undefined) return typeOf(v) === 'object' && Object.hasOwn(v, s.key) ? [[childPath(q, s.key), v[s.key]]] : [];
      if (s.filter) return kids(v).filter(([, x]) => passes(s.filter, x)).map(([k, x]) => [childPath(q, k), x]);
      if (!Array.isArray(v)) return [];
      if (s.slice) { const list = v.map((x, i) => [childPath(q, i), x]); return list.slice(...s.slice); }
      const i = s.index < 0 ? v.length + s.index : s.index;
      return i in v ? [[childPath(q, i), v[i]]] : [];
    });
  }
  return found.map(([where, value]) => ({ path: where, value }));
}
// The first list of objects in a value: what a table can show.
export function findRows(value, path = '$', depth = 0) {
  if (Array.isArray(value)) return value.length && value.every((v) => typeOf(v) === 'object') ? { path, rows: value } : undefined;
  if (typeOf(value) !== 'object' || depth > 4) return undefined;
  for (const [k, v] of Object.entries(value)) { const found = findRows(v, childPath(path, k), depth + 1); if (found) return found; }
  return undefined;
}
export const cellText = (v) => v === undefined ? '' : v === null ? 'null' : typeof v === 'string' ? v : JSON.isRawJSON(v) ? v.rawJSON : JSON.stringify(v);
// Spreadsheets run cells that start like a formula, so those are marked as text.
export const csvCell = (v) => { const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : cellText(v); return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const toCsv = (columns, rows) => [columns, ...rows.map((r) => columns.map((c) => r[c]))].map((r) => r.map(csvCell).join(',')).join('\r\n');
export function tidyJson(source, { sort, dropNull, dropEmpty, minify } = {}) {
  const parsed = parseExact(source);
  if (!parsed) { try { JSON.parse(source); } catch (e) { throw new Error(e.message); } }
  const blank = (v) => v === '' || (['object', 'array'].includes(typeOf(v)) && !Object.keys(v).length), walk = (v) => Array.isArray(v) ? v.map(walk) : typeOf(v) === 'object' ? Object.fromEntries((sort ? Object.keys(v).sort() : Object.keys(v)).map((k) => [k, walk(v[k])]).filter(([, x]) => !(dropNull && x === null) && !(dropEmpty && blank(x)))) : v;
  return JSON.stringify(walk(parsed.value), null, minify ? undefined : 2);
}
