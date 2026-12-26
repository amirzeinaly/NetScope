import { copy, toast } from './ui.js';
import { bodyPath, call, headersToText } from './lib.js';
import { pretty } from './json.js';
import { openRule } from './rules.js';
import { confirmSend } from './environments.js';
import { openSend } from './send.js';
import { SNIPPETS } from './snippets.js';

export const pairs = (m) => m.raw ?? Object.entries(m.headers).flatMap(([k, v]) => [v].flat().map((x) => [k, String(x)]));
// The list only holds summaries, so anything that needs headers or bodies loads them first.
export async function load(e) {
  const full = await call('GET', `entry?id=${encodeURIComponent(e.id)}`);
  if (!full?.id) throw new Error('This request is no longer available');
  return full;
}
// Large texts are not part of the details and come on their own.
export async function bodyText(e, part, m) {
  if (m.unavailable) throw new Error('This body was not kept');
  if (m.binary) throw new Error('The body is binary. Save it instead.');
  if (!m.large) return m.text ?? '';
  const res = await fetch(bodyPath(e.id, part));
  if (!res.ok) throw new Error('This body is no longer available');
  return res.text();
}
export const copySnippet = async (name, e) => {
  const full = await load(e), { request } = full;
  copy(SNIPPETS[name]({ ...full, request: { ...request, text: request.large ? await bodyText(e, 'request', request) : request.text } }), `${name} copied`);
};
export async function copyBody(e, part = 'response') {
  const m = (await load(e))[part];
  if (!m?.size) throw new Error('There is no body to copy');
  await copy(await bodyText(e, part, m), 'Body copied');
}
export async function copyHeaders(e, part) {
  const m = (await load(e))[part];
  if (!m) throw new Error('There are no headers to copy');
  await copy(pairs(m).map((h) => h.join(': ')).join('\n'), 'Headers copied');
}
export async function resend(e) {
  if (e?.kind !== 'http' || e.held) throw new Error('This cannot be sent again');
  if (!await confirmSend(e.method, e.url)) return;
  const { method, url, request } = await load(e);
  if (request.binary) throw new Error('A binary body can’t be sent again');
  const body = request.size ? await bodyText(e, 'request', request) : '';
  toast('Sending again…');
  // Not awaited: a rule may hold the request, and the answer shows up in the list anyway.
  call('POST', 'send', { method, url, headers: request.headers, body }).catch((err) => toast(err.message, { bad: true }));
}
export async function editAndResend(e) {
  const { method, url, request } = await load(e), readable = !request.binary && !request.unavailable;
  openSend({ method, url, headers: headersToText(request.headers), body: readable && request.size ? pretty(await bodyText(e, 'request', request)) : '' });
  if (!readable) toast('The original body can’t be edited and is left out', { bad: true });
}
// The body is stored decoded, so the original transfer headers no longer describe it.
const TRANSFER = ['content-length', 'content-encoding', 'transfer-encoding', 'connection'];
// `pattern` widens the rule from this one address, for example to every request of an endpoint.
export async function blockRule(action, e, pattern) {
  const rule = { action, method: e.kind === 'ws' ? '' : e.method, pattern: pattern ?? e.url.split('?')[0] };
  if (action === 'mock') {
    const { response } = await load(e), text = response?.size && !response.binary && !response.unavailable ? await bodyText(e, 'response', response) : '';
    Object.assign(rule, { status: e.status >= 200 ? e.status : 200, headers: Object.fromEntries(Object.entries(response?.headers ?? {}).filter(([k]) => !TRANSFER.includes(k.toLowerCase()))), body: pretty(text) });
  }
  openRule(rule);
}
