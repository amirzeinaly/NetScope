import { $, btn, el, icon, size, time } from './ui.js';
import { area, call, line, textToHeaders } from './lib.js';
import { Viewer, viewerTools } from './viewer.js';
import { showTab } from './shell.js';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], PARTS = ['Params', 'Headers', 'Body'];
const method = el('select', { className: 'field verb', 'aria-label': 'Method' }, METHODS.map((m) => el('option', { value: m, textContent: m }))), url = line('', { className: 'grow', placeholder: 'https://example.com/api', 'aria-label': 'URL' });
const inputs = { Params: area('', 1, { className: 'field mono editor', 'aria-label': 'Params', placeholder: 'page=1\nlimit=20' }), Headers: area('accept: application/json', 1, { className: 'field mono editor', 'aria-label': 'Headers' }), Body: area('', 1, { className: 'field mono editor', 'aria-label': 'Body' }) };
const tabs = el('div', { className: 'segments', role: 'tablist' }), hint = el('span', { className: 'dim small' }), result = el('section', { className: 'pane', 'aria-label': 'Response', 'aria-live': 'polite' });
let part = 'Headers', viewer;

// The address and the Params tab are two views of one text. Only the side that is not being typed in changes.
const decoded = (text) => { try { return decodeURIComponent(text.replaceAll('+', ' ')); } catch { return text; } };
const encoded = (text) => encodeURIComponent(text).replace(/%(3A|2C|2F|40)/g, decodeURIComponent);
function readParams() {
  const at = url.value.indexOf('?');
  inputs.Params.value = at < 0 ? '' : url.value.slice(at + 1).split('#')[0].split('&').filter(Boolean).map(decoded).join('\n');
}
function writeParams() {
  const [, base, , hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(url.value) ?? [undefined, url.value];
  const query = inputs.Params.value.split('\n').filter((l) => l.trim()).map((l) => { const at = l.indexOf('='); return at < 0 ? encoded(l) : `${encoded(l.slice(0, at))}=${encoded(l.slice(at + 1))}`; }).join('&');
  url.value = base + (query ? `?${query}` : '') + hash;
}
function show(name) {
  part = name;
  tabs.replaceChildren(...PARTS.map((p) => el('button', { type: 'button', className: 'seg', role: 'tab', 'aria-selected': String(p === part), textContent: p, onclick: () => { show(p); inputs[p].focus(); } })));
  for (const p of PARTS) inputs[p].hidden = p !== part;
  hint.textContent = { Params: 'One name=value per line', Headers: 'One name: value per line', Body: '' }[part];
}

function idle(name, title, text, action) {
  viewer?.destroy();
  viewer = undefined;
  result.classList.remove('full');
  result.replaceChildren(el('div', { className: 'empty' }, icon(name), el('strong', { textContent: title }), text && el('p', { textContent: text }), action));
}
async function send() {
  if (!URL.canParse(url.value)) { url.focus(); throw new Error('Enter a full URL, starting with https://'); }
  const request = { method: method.value, url: new URL(url.value).href, headers: textToHeaders(inputs.Headers.value), body: inputs.Body.value };
  idle('clock', 'Waiting for a response…');
  try { answer(await call('POST', 'send', request)); } catch (err) { idle('alert', 'No response', err.message, btn('Try again', send)); }
}
function answer(res) {
  const color = res.status < 300 ? 'ok' : res.status < 400 ? 'info' : 'bad', headers = Object.entries(res.headers), type = String([res.headers['content-type'] ?? ''].flat()[0]);
  const bar = el('div', { className: 'sub' }, el('strong', { className: color, textContent: `${res.status} ${res.statusText ?? ''}` }), el('span', { className: 'dim', textContent: `${time(res.duration)}, ${size(res.size)}` }));
  const list = el('details', { className: 'heads' }, el('summary', { textContent: `Headers ${headers.length}` }), el('dl', { className: 'facts mono' }, headers.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: [v].flat().join('\n') })])));
  viewer?.destroy();
  viewer = undefined;
  if (res.binary || !res.size) return result.replaceChildren(bar, list, el('div', { className: 'empty' }, icon(res.binary ? 'box' : 'check'), el('strong', { textContent: res.binary ? 'Binary content' : 'Empty body' }), res.binary && el('p', { textContent: 'Open it in Traffic to preview or save it.' })));
  viewer = new Viewer(res.text, /xml|html/.test(type) ? 'xml' : 'json');
  const { strip, buttons } = viewerTools(viewer, { full: () => { result.classList.toggle('full'); viewer.node.focus(); } });
  bar.append(el('div', { className: 'tools' }, buttons));
  result.replaceChildren(bar, list, strip, viewer.node);
}
export function openSend(r) {
  if (!METHODS.includes(r.method)) method.append(el('option', { value: r.method, textContent: r.method }));
  method.value = r.method;
  url.value = r.url;
  inputs.Headers.value = r.headers;
  inputs.Body.value = r.body;
  readParams();
  show(r.body ? 'Body' : inputs.Params.value ? 'Params' : 'Headers');
  idle('send', 'Ready to send', 'Edit the request, then send it.');
  showTab('send');
  inputs[part].focus();
}
export function initSend() {
  const go = btn([icon('send'), 'Send'], send, { className: 'btn primary', 'data-tip': 'Send', 'data-key': 'Ctrl+Enter' });
  url.oninput = readParams;
  inputs.Params.oninput = writeParams;
  url.onkeydown = (e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) go.click(); };
  $('send').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !go.disabled) { e.preventDefault(); go.click(); } };
  $('send').append(el('div', { className: 'top' }, method, url, go), el('section', { className: 'pane', 'aria-label': 'Request' }, el('div', { className: 'sub' }, tabs, hint), Object.values(inputs)), result);
  show('Headers');
  idle('send', 'No response yet', 'The response will appear here. Requests go through the proxy, so rules apply and they show up in Traffic.');
}
