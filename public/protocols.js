// Reads what is inside ordinary HTTP and WebSocket traffic: GraphQL, server-sent events and channels of messages. Pure functions.
import { parseExact, typeOf } from './diff.js';
import { cellText } from './convert.js';
import { templateOf } from './schema.js';

/* GraphQL */
export function graphQl({ method, url, request, response }) {
  const type = String([request?.headers?.['content-type'] ?? ''].flat()[0]), found = [];
  const add = (o) => { if (typeOf(o) === 'object' && (typeof o.query === 'string' || typeof o.extensions?.persistedQuery === 'object' || (typeof o.operationName === 'string' && 'variables' in o))) found.push(o); };
  if (method === 'GET') { const p = URL.parse(url)?.searchParams; if (p?.has('query') && /[{]/.test(p.get('query'))) add({ query: p.get('query'), operationName: p.get('operationName') ?? undefined, variables: parseExact(p.get('variables') ?? '')?.value }); } else if (/graphql/.test(type) && request.text) add({ query: request.text }); else { const v = parseExact(request?.text ?? '')?.value; if (Array.isArray(v)) v.forEach(add); else add(v); }
  if (!found.length || !found.some((o) => o.query ? /^\s*(#[^\n]*\n\s*)*(query|mutation|subscription|fragment|\{)/.test(o.query) : /graphql|gql/i.test(url))) return undefined;
  const answers = [parseExact(response?.text ?? '')?.value].flat();
  return found.map((o, i) => { const head = /(?:^|\n|\})\s*(query|mutation|subscription)\b\s*([_A-Za-z]\w*)?/.exec((o.query ?? '').replace(/#[^\n]*/g, '')); return { kind: head?.[1] ?? 'query', name: o.operationName || head?.[2] || 'Unnamed', query: o.query, variables: o.variables, data: answers[i]?.data, errors: Array.isArray(answers[i]?.errors) ? answers[i].errors : [] }; });
}
// Indents a query by its braces, leaving strings and comments alone.
export function formatGraphQl(source) {
  const parts = source.match(/"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|#[^\n]*|[{}()]|[^\s{}()"#]+|\s+/g) ?? [];
  let depth = 0, round = 0, out = '', line = '';
  const end = () => { if (line.trim()) out += `${'  '.repeat(depth)}${line.trim()}\n`; line = ''; };
  for (const p of parts) {
    if (round) { if (p === '(') round++; if (p === ')') round--; line += /^\s+$/.test(p) ? ' ' : p; } else if (p === '(') { round = 1; line = `${line.trimEnd()}(`; } else if (p === '{') { line = `${line.trimEnd()}${line.trim() ? ' ' : ''}{`; end(); depth++; } else if (p === '}') { end(); depth = Math.max(0, depth - 1); line = '}'; end(); } else if (p[0] === '#') { end(); line = p; end(); } else if (/\n/.test(p) && !p.trim()) end(); else if (/^\s+$/.test(p)) line += line && !line.endsWith(' ') ? ' ' : ''; else { if (depth && line.trim() && /^[_A-Za-z]\w*$/.test(p) && /[\w)\]]\s$/.test(line) && !/(\bon|\.\.\.|:|@\w+|query|mutation|subscription|fragment \w+|fragment)\s$/.test(line)) end(); line += p; }
  }
  end();
  return out.trimEnd();
}

/* Server-sent events, as the standard describes them */
export function parseEvents(text) {
  const out = [];
  let event = '', data = [], id = '', retry, any = false;
  const send = () => { if (data.length) out.push({ n: out.length + 1, event: event || 'message', id, data: data.join('\n'), retry }); event = ''; data = []; retry = undefined; any = false; };
  for (const line of text.replace(/^\ufeff/, '').split(/\r\n|\n|\r/).slice(0, -1)) {
    if (!line) { if (any) send(); continue; }
    if (line[0] === ':') continue;
    const at = line.indexOf(':'), name = at < 0 ? line : line.slice(0, at), value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '');
    any = true;
    if (name === 'event') event = value; else if (name === 'data') data.push(value); else if (name === 'id' && !value.includes('\0')) id = value; else if (name === 'retry' && /^\d+$/.test(value)) retry = Number(value);
  }
  return out;
}

/* Messages: only names that are really in the message are used, nothing is inferred from its meaning. */
const CHANNEL = ['channel', 'topic', 'stream', 'room', 'destination', 'subscription', 'ch'], EVENT = ['event', 'type', 'e', 'action', 'op', 'method', 'cmd'], SYMBOL = ['symbol', 's', 'market', 'pair', 'instrument', 'instId', 'coin'];
export function readMessage(text) {
  // Socket.IO puts a number before the JSON: 42["event",{…}]
  const socket = /^(\d+)(\/[^,]*,)?(\[[\s\S]*\])$/.exec(text), v = parseExact(socket ? socket[3] : text)?.value;
  if (v === undefined || v === null || typeof v !== 'object') return {};
  if (socket && Array.isArray(v) && typeof v[0] === 'string') { const inner = typeOf(v[1]) === 'object' ? v[1] : {}; return { event: v[0], channel: first(inner, CHANNEL), symbol: first(inner, SYMBOL), json: true }; }
  if (Array.isArray(v)) return { json: true };
  const layers = [v, ...['data', 'params', 'payload', 'result', 'arg', 'push'].map((k) => v[k]).filter((x) => typeOf(x) === 'object')];
  const pick = (names) => { for (const l of layers) { const x = first(l, names); if (x !== undefined) return x; } return undefined; };
  return { channel: pick(CHANNEL), event: pick(EVENT), symbol: pick(SYMBOL), json: true };
}
const first = (o, names) => { for (const n of names) if (Object.hasOwn(o, n) && ['string', 'number'].includes(typeOf(o[n])) && cellText(o[n]).length <= 80) return cellText(o[n]); return undefined; };
export function messageRate(list, seconds = 1) { const out = new Map(); for (const m of list) { const k = Math.floor(m.at / 1000 / seconds); out.set(k, (out.get(k) ?? 0) + 1); } if (!out.size) return []; const keys = [...out.keys()], from = Math.min(...keys), to = Math.max(...keys), step = Math.max(1, Math.ceil((to - from + 1) / 80)); return Array.from({ length: Math.ceil((to - from + 1) / step) }, (_, i) => { let count = 0; for (let k = 0; k < step; k++) count += out.get(from + i * step + k) ?? 0; return { at: (from + i * step) * seconds * 1000, count, seconds: step * seconds }; }); }

/* Protocol Buffers */
export const isGrpc = (type = '') => /^application\/grpc\b/i.test(type);
export const isProtobuf = (type = '') => isGrpc(type) || /[/.+-](x-)?protobuf\b|x-google-protobuf/i.test(type);
// Where the message type that the user chose for an endpoint is kept.
export const protobufKey = (method, url, part) => { const u = URL.parse(url); return `${method} ${u?.host ?? ''}${templateOf(u?.pathname ?? '')} ${part}`; };
