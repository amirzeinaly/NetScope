import { isAbsolute } from 'node:path';

const ACTIONS = ['mock', 'breakRequest', 'breakResponse', 'breakBoth', 'redirect', 'transformRequest', 'transformResponse', 'close', 'reset', 'timeout', 'wsRewrite', 'wsDrop', 'wsBreak'];
const DIRECTIONS = ['both', 'toServer', 'toClient'];
const MAX_DELAY = 120_000;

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
    if (!r.pattern) throw new Error('Enter a URL to match');
    compilePattern(r.pattern);
    if (!ACTIONS.includes(r.action)) throw new Error('Unknown rule action');
    const status = Number(r.status ?? 200), delay = Number(r.delay || 0);
    if (r.action === 'mock' && !(status >= 200 && status <= 599)) throw new Error('Status code must be between 200 and 599');
    if (!(delay >= 0 && delay <= MAX_DELAY)) throw new Error('Delay must be between 0 and 120000 ms');
    if (r.action === 'redirect' && !/^https?:$/.test(URL.parse(r.target)?.protocol)) throw new Error('Target must look like https://example.com');
    if (r.find) asRegex(r.find, 'g');
    if (r.bodyMatch) compilePattern(r.bodyMatch);
    if (r.file && !isAbsolute(r.file)) throw new Error('Enter the full path of the response file');
    return {
      id: String(r.id), name: String(r.name ?? ''), group: String(r.group ?? '').trim(), enabled: !!r.enabled, method: String(r.method ?? ''), pattern: String(r.pattern),
      header: String(r.header ?? ''), bodyMatch: String(r.bodyMatch ?? ''), file: String(r.file ?? ''), action: r.action, delay, status, headers: r.headers ?? {}, body: String(r.body ?? ''),
      target: r.action === 'redirect' ? new URL(r.target).origin : '', setHeaders: r.setHeaders ?? {},
      removeHeaders: (r.removeHeaders ?? []).map(String), direction: DIRECTIONS.includes(r.direction) ? r.direction : 'both', find: String(r.find ?? ''), replace: String(r.replace ?? ''),
    };
  });
}

export function compileRule(rule) {
  const url = compilePattern(rule.pattern), header = compileHeader(rule.header);
  return {
    ...rule,
    ws: rule.action.startsWith('ws'),
    matches: (req) => rule.enabled && (!rule.method || rule.method === req.method) && url(req.url) && header(req.headers),
    matchesBody: rule.bodyMatch ? compilePattern(rule.bodyMatch) : undefined,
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
