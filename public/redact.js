// Hides sensitive values wherever data leaves NetScope. Works on copies: what was captured never changes. Also used by the server and the tests.
import { formatJson } from './json.js';

export const KINDS = {
  auth: 'Authorization, tokens and API keys', cookies: 'Cookies and session IDs', passwords: 'Passwords and codes', email: 'Email addresses', phone: 'Phone numbers',
  nationalId: 'National IDs', card: 'Card numbers', iban: 'IBANs and bank accounts',
};
export const REDACTION = { kinds: Object.keys(KINDS), headers: [], paths: [], style: 'full' };
const FULL = '••••••';

const HEADER = { auth: /^(proxy-)?authorization$|^x-(api|auth|access|csrf|xsrf|goog|amz)[-_].*(key|token|signature)|^(x-)?api-?key$|token$|secret/i, cookies: /^(set-)?cookie$|session-?id/i };
const KEY = {
  auth: /^(authorization|bearer|jwt|(access|refresh|id|auth|api|csrf|fcm|push|device)?[-_]?token|api[-_]?key|(client[-_]?)?secret|private[-_]?key|signature)$/i,
  cookies: /^(session([-_]?id)?|sid|phpsessid|jsessionid|cookies?)$/i,
  passwords: /^(pass(word|code|phrase)?|(current|new|old|confirm|repeat)[-_]?password|password[-_]?confirmation|pin([-_]?code)?|otp([-_]?code)?|cvv2?|cvc|verification[-_]?code|two[-_]?factor([-_]?code)?|totp)$/i,
  email: /^(e[-_]?mail([-_]?address)?)$/i, phone: /^((mobile|phone|cell(phone)?|tel)([-_]?(number|no))?|msisdn)$/i,
  nationalId: /^(national[-_]?(id|code)([-_]?number)?|ssn|passport([-_]?(no|number))?)$/i, card: /^((credit|debit|bank)?[-_]?card([-_]?(number|no|pan))?|pan)$/i,
  iban: /^(iban|sheba([-_]?number)?|(bank[-_]?)?account[-_]?(number|no))$/i,
};
const luhn = (s) => { let sum = 0; for (let i = 0; i < s.length; i++) { let d = Number(s[s.length - 1 - i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; } return sum % 10 === 0; };
// Values that are recognisable on their own, wherever they appear.
const VALUE = [
  ['auth', /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, (m) => m.split(/\s+/)[0]], ['auth', /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g],
  ['email', /[\w.+-]+@[\w-]+(\.[\w-]+)+/g], ['iban', /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g],
  ['card', /(?<![\d.])\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?![\d.])/g, undefined, (m) => luhn(m.replace(/\D/g, ''))],
  ['phone', /(?<![\d.])(\+98|0098|0)9\d{9}(?!\d)/g],
];

export function checkRedaction(input = {}) {
  const list = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean);
  const paths = list(input.paths);
  paths.forEach(pathPattern);
  return { kinds: Array.isArray(input.kinds) ? input.kinds.filter((k) => Object.hasOwn(KINDS, k)) : REDACTION.kinds, headers: list(input.headers).map((h) => h.toLowerCase()), paths, style: input.style === 'partial' ? 'partial' : 'full' };
}

// JSONPath-like patterns: $.data.items[*].id, and ..name for a key at any depth.
export function pathPattern(pattern) {
  const p = pattern.trim();
  if (!/^(\$|\.\.)/.test(p)) throw new Error(`Start the path with $ or ..: ${p}`);
  const source = p.replace(/^\$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\\.\\.', '(?:.*[.\\]])?\\.?').replaceAll('\\[\\*\\]', '\\[\\d+\\]').replaceAll('\\.\\*', '\\.[^.[]+');
  const regex = new RegExp(`^\\$?${source}(?:$|[.[])`);
  return (path) => regex.test(path.replace(/^\$/, '')) || (p.startsWith('..') && new RegExp(`(^|[.\\]])${p.slice(2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[.[])`).test(path));
}
export const childPath = (path, key) => typeof key === 'number' ? `${path}[${key}]` : /^[\w$-]+$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

export function createRedactor(settings = REDACTION, secrets = []) {
  const { kinds, headers, paths, style } = checkRedaction(settings), on = new Set(kinds), byPath = paths.map(pathPattern);
  const known = secrets.filter((s) => s?.length >= 4).sort((a, b) => b.length - a.length);
  const mask = (value) => { const s = String(value); return style === 'partial' && s.length >= 8 ? `${s.slice(0, 2)}${FULL}${s.slice(-2)}` : FULL; };
  const plain = (text) => {
    let out = text;
    for (const s of known) out = out.replaceAll(s, FULL);
    for (const [kind, regex, prefix, test] of VALUE) if (on.has(kind)) out = out.replace(regex, (m) => test && !test(m) ? m : prefix ? `${prefix(m)} ${mask(m)}` : mask(m));
    return out;
  };
  const keyKind = (key) => Object.entries(KEY).find(([kind, regex]) => on.has(kind) && regex.test(key))?.[0];
  const hides = (name) => headers.includes(name.toLowerCase()) || (on.has('auth') && HEADER.auth.test(name)) || (on.has('cookies') && HEADER.cookies.test(name));
  const header = (name, value) => {
    if (!hides(name)) return plain(String(value));
    // Cookie names and the scheme say what is there without giving it away.
    if (/^cookie$/i.test(name)) return String(value).split(/;\s*/).map((c) => `${c.split('=')[0]}=${FULL}`).join('; ');
    if (/^set-cookie$/i.test(name)) return String(value).replace(/=([^;]*)/, `=${FULL}`);
    const scheme = /^(Bearer|Basic|Digest)\s/i.exec(value)?.[1];
    return scheme ? `${scheme} ${FULL}` : mask(value);
  };
  const walk = (value, path) => {
    if (JSON.isRawJSON(value)) { const next = plain(value.rawJSON); return next === value.rawJSON ? value : next; }
    if (typeof value === 'string') return plain(value);
    if (!value || typeof value !== 'object') return value;
    const child = (v, k) => {
      const at = childPath(path, k), secret = byPath.some((test) => test(at)) || (typeof k === 'string' && keyKind(k) && (typeof v !== 'object' || JSON.isRawJSON(v)));
      return secret && v !== null && v !== '' && typeof v !== 'boolean' ? mask(JSON.isRawJSON(v) ? v.rawJSON : typeof v === 'object' ? '' : v) : walk(v, at);
    };
    return Array.isArray(value) ? value.map(child) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, child(v, k)]));
  };
  const form = (text) => text.split('&').map((pair) => { const at = pair.indexOf('='); if (at < 0) return pair; const key = decode(pair.slice(0, at)); return keyKind(key) ? `${pair.slice(0, at)}=${FULL}` : `${pair.slice(0, at)}=${maskEncoded(pair.slice(at + 1))}`; }).join('&');
  const maskEncoded = (v) => { const clear = decode(v), next = plain(clear); return next === clear ? v : encodeURIComponent(next).replaceAll('%E2%80%A2', '•'); };
  function text(source) {
    if (!source) return source;
    const json = formatJson(source);
    if (json !== undefined && /^\s*[[{]/.test(source)) {
      const next = JSON.stringify(walk(JSON.parse(source, (_, v, { source: raw }) => typeof v === 'number' ? JSON.rawJSON(raw) : v), '$'), null, source.includes('\n') ? 2 : undefined);
      return next;
    }
    if (/^[\w.%[\]+-]+=[^\s]*$/.test(source)) return form(source);
    return plain(source.replace(/("?)([\w-]{2,40})\1(\s*[:=]\s*)("[^"\n]*"|[^\s,;&"]+)/g, (m, q, key, mid, value) => keyKind(key) ? `${q}${key}${q}${mid}${value[0] === '"' ? `"${FULL}"` : FULL}` : m));
  }
  const url = (value) => { const at = value.indexOf('?'), clean = value.replace(/\/\/[^/@?#]+@/, `//${FULL}@`); return at < 0 ? plain(clean) : `${plain(clean.slice(0, clean.indexOf('?')))}?${form(clean.slice(clean.indexOf('?') + 1))}`; };
  const headersOf = (all) => Object.fromEntries(Object.entries(all ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => header(k, x)) : header(k, v)]));
  const message = (m) => m && { ...m, headers: headersOf(m.headers), raw: m.raw?.map(([k, v]) => [k, header(k, v)]), ...(m.text === undefined ? {} : { text: text(m.text) }) };
  const entry = (e) => ({ ...e, url: url(e.url), ...(e.request ? { request: message(e.request) } : {}), ...(e.response ? { response: message(e.response) } : {}), ...(e.messages ? { messages: e.messages.map((m) => ({ ...m, text: text(m.text) })) } : {}) });
  return { text, url, header, headers: headersOf, message, entry, hides };
}
function decode(s) { try { return decodeURIComponent(s.replaceAll('+', ' ')); } catch { return s; } }
