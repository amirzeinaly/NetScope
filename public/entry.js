import { el, icon } from './ui.js';

// How a captured request is described everywhere in the interface.
export const SLOW = 1000;
export const TYPES = { json: 'JSON', image: 'Image', html: 'HTML', js: 'JavaScript', css: 'CSS', ws: 'WebSocket', tunnel: 'Not decrypted', failed: 'Failed', other: 'Other' };
export const STATUSES = ['2xx', '3xx', '4xx', '5xx', 'Failed', 'Pending', 'Paused', 'Blocked', 'Tunnel', 'Modified', 'Pinned'];
export const METHOD_COLOR = { GET: 'ok', POST: 'info', PUT: 'orange', PATCH: 'violet', DELETE: 'bad' };
export const TLS_ERRORS = {
  'cert-rejected': 'Certificate rejected', closed: 'TLS closed by the app', reset: 'TLS reset by the app', 'no-shared-cipher': 'No shared TLS cipher', 'handshake-timeout': 'TLS handshake timed out',
};
export const sourceName = (e) => e.imported ? 'Imported' : e.source ? [e.source.app, e.source.device].filter(Boolean).join(' · ') : 'This computer';
export const isError = (e) => e.kind === 'tls' || !!e.error || e.status >= 400;

function category(e) {
  if (e.kind === 'ws' || e.kind === 'tunnel') return e.kind;
  if (e.kind === 'tls' || e.error) return 'failed';
  return ['json', 'image', 'html', 'css'].find((k) => e.type?.includes(k)) ?? (/(java|ecma)script/.test(e.type) ? 'js' : 'other');
}
// Adds what the list needs for showing, sorting and filtering, once per change instead of once per comparison.
export function describe(e) {
  const url = URL.parse(e.url);
  e.host = url?.host ?? '';
  e.path = url ? url.pathname + url.search : e.url;
  e.category = category(e);
  e.from = sourceName(e);
  e.group = e.held ? 'Paused' : e.kind === 'tls' || (e.error && !e.blocked) ? 'Failed' : e.kind === 'tunnel' ? 'Tunnel' : e.blocked ? 'Blocked' : !e.status ? 'Pending' : e.status < 200 ? '2xx' : `${String(e.status)[0]}xx`;
  e.text = `${e.method} ${e.status ?? ''} ${e.url}`.toLowerCase();
  return e;
}
export function statusOf(e) {
  const state = { Paused: ['warn', 'pause'], Failed: ['bad', 'x'], Tunnel: ['dim', 'lock'], Blocked: ['warn', 'x'], Pending: ['warn', 'clock'] }[e.group];
  if (state) return [e.group === 'Blocked' && e.duration === undefined ? 'Hanging' : e.group, ...state];
  return [String(e.status), e.status < 300 ? 'ok' : e.status < 400 ? 'info' : e.status < 500 ? 'orange' : 'bad'];
}
export function statusBadge(e) {
  const [text, color, name] = statusOf(e);
  return el('span', { className: `badge ${color}` }, name && icon(name), text);
}
