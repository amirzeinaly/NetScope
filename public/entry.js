// How a captured request is described everywhere in the interface. No page access here, so the tests can use it.
export const SLOW = 1000, VERY_SLOW = 10_000;
export const TYPES = { json: 'JSON', html: 'HTML', js: 'JavaScript', css: 'CSS', image: 'Image', xml: 'XML', font: 'Font', media: 'Media', proto: 'Protobuf', text: 'Text', ws: 'WebSocket', tls: 'TLS', other: 'Other' };
export const STATUSES = ['1xx', '2xx', '3xx', '4xx', '5xx', 'Failed', 'Pending', 'Paused', 'Blocked', 'Tunnel'];
export const METHOD_COLOR = { GET: 'ok', POST: 'info', PUT: 'orange', PATCH: 'violet', DELETE: 'bad', HEAD: 'cyan', WS: 'violet' };
export const TLS_ERRORS = {
  'cert-rejected': 'Certificate rejected', closed: 'TLS closed by the app', reset: 'TLS reset by the app', 'no-shared-cipher': 'No shared TLS cipher', 'handshake-timeout': 'TLS handshake timed out',
};
export const sourceName = (e) => e.imported ? 'Imported' : e.source ? [e.source.app, e.source.device].filter(Boolean).join(' · ') : 'This computer';

const BY_MIME = [[/json/, 'json'], [/html/, 'html'], [/(java|ecma)script/, 'js'], [/css/, 'css'], [/^image\//, 'image'], [/xml/, 'xml'], [/^font\/|font-|opentype|woff/, 'font'], [/^(audio|video)\/|mpegurl|dash\+xml/, 'media'], [/grpc|protobuf/, 'proto'], [/^text\//, 'text']];
const BY_NAME = { js: 'js', mjs: 'js', css: 'css', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', ico: 'image', woff: 'font', woff2: 'font', ttf: 'font', otf: 'font', mp4: 'media', webm: 'media', mp3: 'media', m3u8: 'media', json: 'json', xml: 'xml', html: 'html' };
function category(e, name) {
  if (e.kind === 'ws') return 'ws';
  if (e.kind === 'tls' || e.kind === 'tunnel') return 'tls';
  if (e.type) return BY_MIME.find(([test]) => test.test(e.type))?.[1] ?? 'other';
  return BY_NAME[/\.(\w+)$/.exec(name)?.[1].toLowerCase()] ?? 'other';
}
const REDIRECTS = [301, 302, 303, 307, 308];
// Adds what the list needs for showing, sorting and filtering, once per change instead of once per comparison.
export function describe(e) {
  const url = URL.parse(e.url);
  e.host = url?.host ?? '';
  e.port = url ? url.port || (/s:$/.test(url.protocol) ? '443' : '80') : '';
  e.path = e.kind === 'tls' || e.kind === 'tunnel' ? '' : url ? url.pathname + url.search : e.url;
  e.verb = e.kind === 'ws' ? 'WS' : e.method;
  e.category = category(e, url?.pathname ?? '');
  e.from = sourceName(e);
  e.redirect = REDIRECTS.includes(e.status);
  e.group = e.held ? 'Paused' : e.kind === 'tls' || (e.error && !e.blocked) ? 'Failed' : e.kind === 'tunnel' ? 'Tunnel' : e.blocked ? 'Blocked' : !e.status ? 'Pending' : `${String(e.status)[0]}xx`;
  // A gRPC call that failed still answers with HTTP 200.
  e.failed = e.group === 'Failed' || e.status >= 400 || e.grpc?.code > 0;
  // Browsers mark these. Apps do not, so there only JSON and XML answers count, which are certain to be data.
  e.fetch = e.kind === 'http' && (e.data ?? (e.category === 'json' || e.category === 'xml'));
  e.text = `${e.verb} ${e.status ?? ''} ${e.url}`.toLowerCase();
  return e;
}
const STATE_COLOR = { Paused: 'warn', Failed: 'bad', Tunnel: 'dim', Blocked: 'muted', Pending: 'warn' };
export function statusOf(e) {
  if (STATE_COLOR[e.group]) return [e.group === 'Blocked' && e.duration === undefined ? 'Hanging' : e.group, STATE_COLOR[e.group]];
  if (e.kind === 'ws' && e.status === 101) return e.ws?.open ? ['Live', 'ok'] : ['Closed', 'dim'];
  if (e.grpc?.code > 0) return [`${e.status} · ${e.grpc.code}`, 'bad'];
  return [String(e.status), e.status < 200 ? 'dim' : e.status < 300 ? 'ok' : e.status < 400 ? '' : 'bad'];
}
