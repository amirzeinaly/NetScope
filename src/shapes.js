// Learns the shape of JSON bodies next to where the bodies are, so they never travel to the page only to be read once.
import { isUtf8 } from 'node:buffer';
import { emptyShape, learn } from '../public/schema.js';

const MAX_SAMPLES = 200, MAX_BYTES = 2 * 1024 * 1024;
export async function shapesOf(ids, read) {
  const request = [], responses = {}, names = { request: new Set(), response: new Set() }, out = { responseTexts: {} };
  for (const id of ids.slice(-MAX_SAMPLES)) {
    const e = await read(id);
    if (!e) continue;
    for (const part of ['request', 'response']) for (const k of Object.keys(e[part]?.headers ?? {})) if (!k.startsWith(':')) names[part].add(k.toLowerCase());
    const text = (m) => m?.body?.length && m.body.length <= MAX_BYTES && isUtf8(m.body) ? m.body.toString() : undefined, sent = text(e.request), got = text(e.response);
    if (sent) { request.push([sent, e.startedAt]); out.requestText = sent; }
    // Answers with another status or content type have a shape of their own.
    if (e.status && got && /json/.test(String([e.response.headers['content-type'] ?? 'json'].flat()[0]))) { (responses[e.status] ??= []).push([got, e.startedAt]); out.responseTexts[e.status] = got; }
  }
  return { ...out, request: request.length ? learn(request) : emptyShape(), responses: Object.fromEntries(Object.entries(responses).map(([s, t]) => [s, learn(t)])), requestHeaders: [...names.request].sort(), responseHeaders: [...names.response].sort() };
}
