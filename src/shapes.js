// Learns the shape of JSON bodies next to where the bodies are, so they never travel to the page only to be read once.
import { isUtf8 } from 'node:buffer';
import { sourceName } from '../public/entry.js';
import { emptyShape, learn } from '../public/schema.js';

const MAX_SAMPLES = 200, MAX_BYTES = 2 * 1024 * 1024, MAX_FORM = 20 * 1024 * 1024;
// Field names of a form. Uploads are not text, so parts are read byte by byte.
function formNames(type, body) {
  if (/x-www-form-urlencoded/i.test(type)) return [...new URLSearchParams(body.toString()).keys()];
  return [...body.toString('latin1').matchAll(/^content-disposition:\s*form-data;([^\r\n]*)/gim)].map(([, rest]) => /(?:^|;)\s*name=(?:"([^"]*)"|([^;]*))/i.exec(rest)).filter(Boolean).map((m) => Buffer.from((m[1] ?? m[2]).trim(), 'latin1').toString());
}
// What one sender put into a request, without values.
function note(senders, e, text) {
  const s = senders[sourceName(e)] ??= { calls: 0, query: {}, form: {}, bodies: { json: 0, form: 0, other: 0, none: 0, unread: 0 }, texts: [] }, body = e.request?.body, type = String([e.request?.headers?.['content-type'] ?? ''].flat()[0]), form = /x-www-form-urlencoded|multipart\/form-data/i.test(type), count = (o, keys) => { for (const k of new Set(keys)) o[k] = (Object.hasOwn(o, k) ? o[k] : 0) + 1; };
  s.calls++;
  count(s.query, URL.parse(e.url)?.searchParams.keys() ?? []);
  if (!body?.length) s.bodies[e.request?.size ? 'unread' : 'none']++;
  else if (form && body.length <= MAX_FORM) { s.bodies.form++; count(s.form, formNames(type, body)); }
  else if (form || !text) s.bodies.unread++;
  else if (learn([text]).count) { s.bodies.json++; s.texts.push([text, e.startedAt]); }
  else s.bodies.other++;
}
export async function shapesOf(ids, read) {
  const request = [], responses = {}, names = { request: new Set(), response: new Set() }, out = { responseTexts: {} }, senders = {};
  for (const id of ids.slice(-MAX_SAMPLES)) {
    const e = await read(id);
    if (!e) continue;
    for (const part of ['request', 'response']) for (const k of Object.keys(e[part]?.headers ?? {})) if (!k.startsWith(':')) names[part].add(k.toLowerCase());
    const text = (m) => m?.body?.length && m.body.length <= MAX_BYTES && isUtf8(m.body) ? m.body.toString() : undefined, sent = text(e.request), got = text(e.response);
    note(senders, e, sent);
    if (sent) { request.push([sent, e.startedAt]); out.requestText = sent; }
    // Answers with another status or content type have a shape of their own.
    if (e.status && got && /json/.test(String([e.response.headers['content-type'] ?? 'json'].flat()[0]))) { (responses[e.status] ??= []).push([got, e.startedAt]); out.responseTexts[e.status] = got; }
  }
  return { ...out, senders: Object.fromEntries(Object.entries(senders).map(([k, { texts, ...s }]) => [k, { ...s, shape: learn(texts) }])), request: request.length ? learn(request) : emptyShape(), responses: Object.fromEntries(Object.entries(responses).map(([s, t]) => [s, learn(t)])), requestHeaders: [...names.request].sort(), responseHeaders: [...names.response].sort() };
}
