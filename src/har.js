import { isUtf8 } from 'node:buffer';

const pairs = (headers) => Object.entries(headers).filter(([k, v]) => !k.startsWith(':') && v !== undefined)
  .flatMap(([name, v]) => [v].flat().map((value) => ({ name, value })));
const mime = (headers) => String(headers['content-type'] ?? '');

export function toHar(entries) {
  return { log: {
    version: '1.2', creator: { name: 'NetScope', version: '1' },
    entries: entries.filter((e) => e.request && e.kind !== 'tls').map((e) => {
      const { headers, body } = e.request, res = e.response;
      return {
        startedDateTime: new Date(e.startedAt).toISOString(), time: e.duration ?? 0,
        request: {
          method: e.method, url: e.url, httpVersion: 'HTTP/1.1', cookies: [], headers: pairs(headers),
          queryString: [...(URL.parse(e.url)?.searchParams ?? [])].map(([name, value]) => ({ name, value })),
          headersSize: -1, bodySize: body.length,
          ...(body.length ? { postData: { mimeType: mime(headers), text: body.toString() } } : {}),
        },
        response: {
          status: e.status ?? 0, statusText: '', httpVersion: 'HTTP/1.1', cookies: [], headers: res ? pairs(res.headers) : [],
          content: !res ? { size: 0, mimeType: '' } : {
            size: res.body.length, mimeType: mime(res.headers),
            ...(isUtf8(res.body) ? { text: res.body.toString() } : { text: res.body.toString('base64'), encoding: 'base64' }),
          },
          redirectURL: String(res?.headers.location ?? ''), headersSize: -1, bodySize: res?.body.length ?? -1,
        },
        cache: {}, timings: { send: 0, wait: e.duration ?? 0, receive: 0 },
        ...(e.error ? { comment: e.error } : {}),
      };
    }),
  } };
}

const toHeaders = (list) => {
  const out = Object.create(null);
  for (const { name, value } of Array.isArray(list) ? list : []) {
    const key = String(name);
    out[key] = key in out ? [out[key], String(value)].flat() : String(value);
  }
  return { ...out };
};
const toBody = (text, encoding) => Buffer.from(String(text ?? ''), encoding === 'base64' ? 'base64' : 'utf8');

export function fromHar(har) {
  if (!Array.isArray(har?.log?.entries)) throw new Error('This is not a HAR file');
  return har.log.entries.filter((e) => URL.canParse(e?.request?.url)).map((e) => {
    const { request, response = {} } = e, at = Date.parse(e.startedDateTime), status = Number(response.status) || undefined;
    return {
      kind: 'http', method: String(request.method), url: String(request.url), status, startedAt: Number.isNaN(at) ? Date.now() : at,
      duration: Math.round(Number(e.time)) || 0, error: status ? undefined : String(e.comment || 'No response'),
      request: { headers: toHeaders(request.headers), body: toBody(request.postData?.text) },
      response: status && { headers: toHeaders(response.headers), body: toBody(response.content?.text, response.content?.encoding) },
    };
  }).sort((a, b) => a.startedAt - b.startedAt);
}
