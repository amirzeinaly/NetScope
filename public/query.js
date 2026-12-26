// The search language: plain words match the URL, method and status; `field:value` looks at one thing; `-` excludes.
import { templateOf } from './schema.js';
import { docs } from './docs-state.js';

const endpointOf = (e) => { const p = e.path.split('?')[0]; return templateOf(p, docs.templates?.[e.host]); };
const UNITS = { ms: 1, s: 1000, m: 60_000, b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };
const FLAGS = {
  failed: (e) => e.failed, error: (e) => e.failed, tls: (e) => e.kind === 'tls', tunnel: (e) => e.kind === 'tunnel', ws: (e) => e.kind === 'ws', grpc: (e) => /^application\/grpc\b/i.test(e.type ?? ''), mocked: (e) => !!e.mocked, edited: (e) => !!e.edited, blocked: (e) => !!e.blocked,
  duplicate: (e) => !!e.repeats && e.repeats.kind !== 'similar' && e.repeats.kind !== 'polling', repeated: (e) => !!e.repeats, cancelled: (e) => !!e.aborted, tagged: (e) => !!e.tags?.length, noted: (e) => !!e.note, simulated: (e) => !!e.simulated,
  pinned: (e) => !!e.pinned, imported: (e) => !!e.imported, paused: (e) => !!e.held, pending: (e) => e.group === 'Pending', redirect: (e) => e.redirect, slow: (e) => e.duration >= 1000,
};
// Answered by the server, because the list does not hold headers and bodies.
const REMOTE = { header: ['header'], request: ['request'], req: ['request'], response: ['response'], res: ['response'], body: ['request', 'response'] };

function comparison(text) {
  const m = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)([a-z]*)$/.exec(text);
  if (!m || (m[3] && !UNITS[m[3]])) return undefined;
  const [, op = '=', number, unit] = m, n = Number(number) * (UNITS[unit] ?? 1);
  return (v) => v !== undefined && (op === '>' ? v > n : op === '<' ? v < n : op === '>=' ? v >= n : op === '<=' ? v <= n : v === n);
}
// A time today such as 14:05:30, or a full date and time.
function moment(text) { const at = Date.parse(/^\d\d?:\d\d(:\d\d)?$/.test(text) ? `${new Date().toLocaleDateString('en-CA')}T${text.padStart(text.length % 3 === 1 ? text.length + 1 : text.length, '0')}` : text.toUpperCase()); return Number.isNaN(at) ? undefined : at; }
const has = (pick) => (value) => (e) => pick(e).toLowerCase().includes(value);
const LOCAL = {
  method: (v) => (e) => e.verb.toLowerCase() === v,
  status(v) {
    if (/^\dxx$/.test(v)) return (e) => String(e.status ?? '')[0] === v[0];
    const test = comparison(v);
    return test ? (e) => test(e.status) : (e) => e.group.toLowerCase().includes(v);
  },
  host: has((e) => e.host), path: has((e) => e.path), url: has((e) => e.url), query: has((e) => e.path.split('?')[1] ?? ''), type: has((e) => `${e.category} ${e.type ?? ''}`), source: has((e) => e.from), protocol: has((e) => e.protocol ?? ''),
  after: (v) => { const at = moment(v); return at && ((e) => e.startedAt >= at); }, before: (v) => { const at = moment(v); return at && ((e) => e.startedAt < at); }, tag: (v) => (e) => !!e.tags?.some((t) => t.toLowerCase() === v), note: has((e) => e.note ?? ''),
  endpoint: (v) => (e) => endpointOf(e).toLowerCase() === v,
  duration: (v) => { const test = comparison(v); return test && ((e) => test(e.duration)); }, size: (v) => { const test = comparison(v); return test && ((e) => test(e.size)); }, is: (v) => FLAGS[v],
};

// Returns a test for one entry and the terms the server has to answer. `answers` maps such a term to a set of ids.
export function parseQuery(text) {
  const local = [], remote = [];
  for (const [, not, field, quoted, bare] of text.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"?|(\S+))/g)) {
    const value = (quoted ?? bare).toLowerCase(), name = field?.toLowerCase();
    if (!value || (!field && value === '-')) continue;
    if (name && Object.hasOwn(REMOTE, name)) {
      remote.push({ not: !!not, keys: REMOTE[name].map((where) => ({ where, text: value, key: `${where}:${value}` })) });
      continue;
    }
    const known = name && Object.hasOwn(LOCAL, name), test = known ? LOCAL[name](value) : undefined;
    // `localhost:8080` or an unfinished `size:>` is not a field, so it is looked for as written.
    const plain = field ? `${name}:${value}` : value;
    local.push(test ? (e) => !!test(e) !== !!not : (e) => e.text.includes(plain) !== !!not);
  }
  return { empty: !local.length && !remote.length, remote, test: (e, answers) => local.every((t) => t(e)) && remote.every(({ not, keys }) => keys.some(({ key }) => answers?.get(key)?.has(e.id)) !== not) };
}
