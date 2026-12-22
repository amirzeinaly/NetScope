import { copy, toast } from './ui.js';
import { call, headersToText } from './lib.js';
import { pretty } from './json.js';
import { openRule } from './rules.js';
import { openSend } from './send.js';
import { SNIPPETS } from './snippets.js';

// The list only holds summaries, so anything that needs headers or bodies loads them first.
export async function load(e) {
  const full = await call('GET', `entry?id=${encodeURIComponent(e.id)}`);
  if (!full?.id) throw new Error('This request is no longer available');
  return full;
}
export const copySnippet = async (name, e) => copy(SNIPPETS[name](await load(e)), `${name} copied`);
export async function copyBody(e, part = 'response') {
  const m = (await load(e))[part];
  if (!m?.size) throw new Error('There is no body to copy');
  if (m.binary) throw new Error('The body is binary. Download it instead.');
  await copy(m.text, 'Body copied');
}
export async function resend(e) {
  const { method, url, request } = await load(e);
  if (request.binary) throw new Error('A binary body can’t be sent again');
  toast('Sending again…');
  // Not awaited: a rule may hold the request, and the answer shows up in the list anyway.
  call('POST', 'send', { method, url, headers: request.headers, body: request.text ?? '' }).catch((err) => toast(err.message, { bad: true }));
}
export async function editAndResend(e) {
  const { method, url, request } = await load(e);
  openSend({ method, url, headers: headersToText(request.headers), body: request.binary ? '' : pretty(request.text ?? '') });
  if (request.binary) toast('The original body was binary and is left out', { bad: true });
}
// The body is stored decoded, so the original transfer headers no longer describe it.
const TRANSFER = ['content-length', 'content-encoding', 'transfer-encoding', 'connection'];
export async function blockRule(action, e) {
  const rule = { action, method: e.kind === 'ws' ? '' : e.method, pattern: e.url.split('?')[0] };
  if (action === 'mock') {
    const { response } = await load(e);
    Object.assign(rule, { status: e.status ?? 200, headers: Object.fromEntries(Object.entries(response?.headers ?? {}).filter(([k]) => !TRANSFER.includes(k.toLowerCase()))), body: pretty(response?.text ?? '') });
  }
  openRule(rule);
}
