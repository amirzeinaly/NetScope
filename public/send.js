import { $, area, button, call, card, codeBlock, copy, el, field, headerTable, icon, line, size, statusClass, textToHeaders, time } from './lib.js';
import { showTab } from './app.js';

const method = line('GET', { className: 'ltr m', ariaLabel: 'Method' }), url = line('', { className: 'ltr grow', placeholder: 'https://example.com/api', ariaLabel: 'URL' });
method.setAttribute('list', 'methods');
const headers = area('accept: application/json', 9), body = area('', 14), result = el('section', { className: 'pane', ariaLabel: 'Response', ariaLive: 'polite' });
const idle = (text) => result.replaceChildren(el('div', { className: 'empty' }, icon('send'), el('p', { textContent: text })));

async function send() {
  if (!URL.canParse(url.value)) throw new Error('Enter a full URL, starting with https://');
  idle('Waiting for a response…');
  try {
    const res = await call('POST', 'send', { method: method.value.trim().toUpperCase(), url: new URL(url.value).href, headers: textToHeaders(headers.value), body: body.value });
    result.replaceChildren(el('div', { className: 'bar' }, el('span', { className: `badge ${statusClass(res.status)}`, textContent: res.status }),
      el('span', { className: 'dim grow', textContent: `${time(res.duration)}, ${size(res.size)}` }), res.text && button([icon('copy'), 'Copy body'], () => copy(res.text))),
    card('Headers', String(Object.keys(res.headers).length), headerTable(res.headers), false),
    card('Body', size(res.size), res.binary ? el('p', { className: 'dim', textContent: 'Binary content. Open it in Traffic.' }) : codeBlock(res.text)));
  } catch (err) {
    idle('No response.');
    throw err;
  }
}
export function openSend(r) {
  Object.assign(method, { value: r.method });
  Object.assign(url, { value: r.url });
  Object.assign(headers, { value: r.headers });
  Object.assign(body, { value: r.body });
  idle('Edit the request, then send it.');
  showTab('send');
}
export function initSend() {
  const go = button('Send', send, { className: 'primary' });
  url.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
  $('send').append(el('div', {}, el('div', { className: 'line' }, method, url, go,
    el('datalist', { id: 'methods' }, ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((value) => el('option', { value })))),
  el('section', { className: 'pane stack' }, field('Headers (one per line)', headers), field('Body', body),
    el('p', { className: 'dim', textContent: 'Requests go through the proxy, so rules apply and they show up in Traffic.' })), result));
  idle('The response will appear here.');
}
