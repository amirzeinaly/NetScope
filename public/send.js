import { $, btn, el, icon, size, time } from './ui.js';
import { area, call, field, line, textToHeaders } from './lib.js';
import { textView } from './inspector.js';
import { showTab } from './app.js';

const method = line('GET', { className: 'verb', 'aria-label': 'Method' }), url = line('', { className: 'grow', placeholder: 'https://example.com/api', 'aria-label': 'URL' });
method.setAttribute('list', 'methods');
const headers = area('accept: application/json', 9), body = area('', 14), result = el('section', { className: 'pane', 'aria-label': 'Response', 'aria-live': 'polite' }), viewers = [];
const drop = () => { for (const v of viewers.splice(0)) v.destroy(); };
function idle(name, title, text) {
  drop();
  result.classList.remove('full');
  result.replaceChildren(el('div', { className: 'empty' }, icon(name), el('strong', { textContent: title }), text && el('p', { textContent: text })));
}

async function send() {
  if (!URL.canParse(url.value)) { url.focus(); throw new Error('Enter a full URL, starting with https://'); }
  const request = { method: method.value.trim().toUpperCase(), url: new URL(url.value).href, headers: textToHeaders(headers.value), body: body.value };
  idle('clock', 'Waiting for a response…');
  try {
    const res = await call('POST', 'send', request), count = Object.keys(res.headers).length;
    const color = res.status < 300 ? 'ok' : res.status < 400 ? 'info' : res.status < 500 ? 'orange' : 'bad';
    const bar = el('div', { className: 'sub' }, el('span', { className: `badge ${color}`, textContent: res.status }), el('span', { className: 'dim small', textContent: `${time(res.duration)}, ${size(res.size)}` }));
    const list = el('details', { className: 'heads' }, el('summary', { textContent: `Headers ${count}` }), el('dl', { className: 'facts mono' }, Object.entries(res.headers).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: [v].flat().join('\n') })])));
    drop();
    result.replaceChildren(...res.binary ? [bar, list, el('div', { className: 'empty' }, icon('box'), el('strong', { textContent: 'Binary content' }), el('p', { textContent: 'Open it in Traffic to preview or download it.' }))]
      : !res.size ? [bar, list, el('div', { className: 'empty' }, icon('check'), el('strong', { textContent: 'Empty body' }))] : [bar, list, textView(result, bar, res.text, undefined, viewers)[1]]);
  } catch (err) {
    idle('alert', 'No response', err.message);
  }
}
export function openSend(r) {
  for (const [input, value] of [[method, r.method], [url, r.url], [headers, r.headers], [body, r.body]]) input.value = value;
  idle('send', 'Ready to send', 'Edit the request, then send it.');
  showTab('send');
  url.focus();
}
export function initSend() {
  const go = btn([icon('send'), 'Send'], send, { className: 'btn primary', 'data-tip': 'Ctrl+Enter' });
  url.onkeydown = (e) => { if (e.key === 'Enter' && !e.ctrlKey) go.click(); };
  $('send').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !go.disabled) { e.preventDefault(); go.click(); } };
  $('send').append(el('div', { className: 'top' }, method, url, go, el('datalist', { id: 'methods' }, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((value) => el('option', { value })))),
    el('section', { className: 'pane', 'aria-label': 'Request' }, el('div', { className: 'content' }, el('div', { className: 'pad form' }, field('Headers (one per line)', headers), field('Body', body), el('p', { className: 'dim small', textContent: 'Requests go through the proxy, so rules apply and they show up in Traffic.' })))), result);
  idle('send', 'No response yet', 'The response will appear here.');
}
