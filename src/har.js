import { isUtf8 } from 'node:buffer';
import { phasesOf } from './describe.js';

const pairs = (msg) => (msg.raw ?? Object.entries(msg.headers).flatMap(([k, v]) => [v].flat().map((x) => [k, x])))
  .filter(([k, v]) => !k.startsWith(':') && v !== undefined).map(([name, value]) => ({ name, value }));
const mime = (headers) => String([headers['content-type'] ?? ''].flat()[0]);
const content = (msg) => !msg.body ? { size: msg.size, mimeType: mime(msg.headers), comment: 'The body was not kept' }
  : { size: msg.size, mimeType: mime(msg.headers), ...(isUtf8(msg.body) ? { text: msg.body.toString() } : { text: msg.body.toString('base64'), encoding: 'base64' }) };

function toEntry(e) {
  const { request, response } = e, phases = phasesOf(e) ?? {}, known = (v) => v ?? -1;
  return {
    startedDateTime: new Date(e.startedAt).toISOString(), time: e.duration ?? 0,
    request: {
      method: e.method, url: e.url, httpVersion: e.protocol ?? 'HTTP/1.1', cookies: [], headers: pairs(request),
      queryString: [...(URL.parse(e.url)?.searchParams ?? [])].map(([name, value]) => ({ name, value })), headersSize: -1, bodySize: request.size,
      ...(request.body?.length ? { postData: { mimeType: mime(request.headers), text: request.body.toString() } } : {}),
    },
    response: {
      status: e.status ?? 0, statusText: e.statusText ?? '', httpVersion: e.protocol ?? 'HTTP/1.1', cookies: [], headers: response ? pairs(response) : [],
      content: response ? content(response) : { size: 0, mimeType: '' }, redirectURL: String(response?.headers.location ?? ''), headersSize: -1, bodySize: response?.size ?? -1,
    },
    cache: {},
    timings: { blocked: known(phases.blocked ?? phases.held), dns: known(phases.dns), connect: known(phases.connect === undefined ? undefined : phases.connect + (phases.tls ?? 0)), ssl: known(phases.tls), send: phases.send ?? 0, wait: phases.wait ?? e.duration ?? 0, receive: phases.receive ?? 0 },
    ...(e.error ? { comment: e.error } : {}),
  };
}
const exportable = (e) => e.request && e.kind !== 'tls';
const HEAD = { version: '1.2', creator: { name: 'NetScope', version: '1' } };
export const toHar = (entries) => ({ log: { ...HEAD, entries: entries.filter(exportable).map(toEntry) } });
// Piece by piece: a long session does not fit in one string.
export async function* harChunks(entries, prepare = () => {}) {
  yield `{"log":${JSON.stringify(HEAD).slice(0, -1)},"entries":[`;
  let first = true;
  for (const e of entries) {
    if (!exportable(e)) continue;
    await prepare(e.id);
    yield (first ? '' : ',\n') + JSON.stringify(toEntry(e));
    first = false;
  }
  yield ']}}';
}

const toHeaders = (list) => {
  const out = Object.create(null);
  for (const { name, value } of Array.isArray(list) ? list : []) {
    // Looked up in lower case everywhere; the original spelling stays in `raw`.
    const key = String(name).toLowerCase();
    out[key] = key in out ? [out[key], String(value)].flat() : String(value);
  }
  return { ...out };
};
const toBody = (text, encoding) => Buffer.from(String(text ?? ''), encoding === 'base64' ? 'base64' : 'utf8');

const toMessage = (headers, body, size) => ({
  headers: toHeaders(headers), raw: (Array.isArray(headers) ? headers : []).map(({ name, value }) => [String(name), String(value)]),
  body: !body.length && size > 0 ? undefined : body, size: body.length || Math.max(0, Number(size) || 0),
});
function toPhases(timings) {
  const at = (name) => timings?.[name] >= 0 ? Number(timings[name]) : undefined, tls = at('ssl'), connect = at('connect');
  // HAR counts TLS inside connect.
  return timings && { blocked: at('blocked'), dns: at('dns'), connect: connect === undefined ? undefined : Math.max(0, connect - (tls ?? 0)), tls, send: at('send'), wait: at('wait'), receive: at('receive') };
}

export function fromHar(har) {
  if (!Array.isArray(har?.log?.entries)) throw new Error('This is not a HAR file');
  return har.log.entries.filter((e) => URL.canParse(e?.request?.url)).map((e) => {
    const { request, response = {} } = e, at = Date.parse(e.startedDateTime), status = Number(response.status) || undefined;
    return {
      kind: 'http', method: String(request.method), url: String(request.url), status, startedAt: Number.isNaN(at) ? Date.now() : at,
      duration: Math.round(Number(e.time)) || 0, error: status ? undefined : String(e.comment || 'No response'),
      request: toMessage(request.headers, toBody(request.postData?.text), request.bodySize), statusText: String(response.statusText ?? ''), protocol: request.httpVersion && String(request.httpVersion), phases: toPhases(e.timings),
      response: status && toMessage(response.headers, toBody(response.content?.text, response.content?.encoding), response.content?.size),
    };
  }).sort((a, b) => a.startedAt - b.startedAt);
}
