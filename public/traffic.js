import { $, area, button, call, card, codeBlock, copy, download, el, fail, field, headerTable, headersToText, icon, iconButton, line, pickJson, pretty, say, size, statusClass, textToHeaders, time } from './lib.js';
import { openRule } from './rules.js';
import { openSend } from './send.js';
import { SNIPPETS } from './snippets.js';
import { passHostThrough } from './settings.js';
import { showTab } from './app.js';

const TLS = {
  'cert-rejected': 'The app rejected the NetScope certificate', closed: 'The app closed the TLS connection, probably rejecting the certificate', reset: 'The app reset the TLS connection, probably rejecting the certificate',
  'no-shared-cipher': 'No shared TLS cipher', 'handshake-timeout': 'The TLS handshake timed out',
};
const IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon'];
const KINDS = { json: 'JSON', image: 'Image', html: 'HTML', js: 'JavaScript', css: 'CSS', ws: 'WebSocket', failed: 'Failed', tunnel: 'Not decrypted', other: 'Other' };
const HEX_BYTES = 4096;

const entries = new Map(), rowOf = new Map();
let selected, version = 0, paused = false;

function kindOf(e) {
  if (e.kind === 'ws' || e.kind === 'tunnel') return e.kind;
  if (e.error || e.kind === 'tls') return 'failed';
  return ['json', 'image', 'html', 'css'].find((k) => e.type?.includes(k)) ?? (/(java|ecma)script/.test(e.type) ? 'js' : 'other');
}
function statusOf(e) {
  if (e.held) return ['Paused', 'warn'];
  if (e.kind === 'tunnel') return ['Tunnel', 'dim'];
  if (e.blocked) return [e.duration === undefined ? 'Hanging' : 'Blocked', 'warn'];
  if (e.error) return ['Failed', 'bad'];
  return e.status ? [String(e.status), statusClass(e.status)] : ['…', 'dim'];
}

const search = el('input', { type: 'search', className: 'ltr', placeholder: 'Filter by URL, e.g. api v3 -sentry', ariaLabel: 'Filter by URL', title: 'Every word must match. Start a word with - to exclude it.' });
const select = (label, options) => el('select', { ariaLabel: label, onchange: refilter }, el('option', { value: '', textContent: label }), ...options.map(([value, textContent]) => el('option', { value, textContent })));
const byMethod = select('All methods', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [m, m]));
const byStatus = select('All statuses', [['2', '2xx success'], ['3', '3xx redirect'], ['4', '4xx client error'], ['5', '5xx server error'], ['held', 'Paused'], ['changed', 'Modified'], ['pinned', 'Pinned']]);
const byKind = select('All types', Object.entries(KINDS));
const bySource = select('All sources', []);
search.oninput = refilter;

const sourceName = (e) => e.source ? [e.source.app, e.source.device].filter(Boolean).join(' · ') : 'This computer';
function addSource(name) {
  if (![...bySource.options].some((o) => o.value === name)) bySource.append(el('option', { value: name, textContent: name }));
}

function visible(e) {
  const text = `${e.method} ${e.url}`.toLowerCase();
  const words = search.value.toLowerCase().split(/\s+/).filter((w) => w && w !== '-');
  const status = byStatus.value;
  return words.every((w) => w[0] === '-' ? !text.includes(w.slice(1)) : text.includes(w)) &&
    (!bySource.value || sourceName(e) === bySource.value) && (!byMethod.value || e.method === byMethod.value) && (!byKind.value || kindOf(e) === byKind.value) &&
    (!status || (status === 'held' ? e.held : status === 'pinned' ? e.pinned : status === 'changed' ? e.mocked || e.edited || e.blocked : String(e.status ?? '')[0] === status));
}
function refilter() {
  for (const e of entries.values()) rowOf.get(e.id).hidden = !visible(e);
  count();
}
let counting;
function count() {
  counting ??= requestAnimationFrame(() => {
    counting = undefined;
    const shown = [...rowOf.values()].filter((r) => !r.hidden).length;
    foot.textContent = shown === entries.size ? `${entries.size} requests` : `${shown} of ${entries.size} requests`;
    empty.hidden = shown > 0;
    empty.lastChild.hidden = entries.size > 0;
    empty.children[1].textContent = entries.size ? 'Nothing matches this filter.' : paused ? 'Capture is paused.' : 'No requests yet. Open a browser or terminal, or connect a device.';
  });
}

const foot = el('div', { className: 'foot', role: 'status' });
const empty = el('div', { className: 'empty' }, icon('activity'), el('p'), button('Choose a source', () => showTab('devices'), { className: 'primary' }));
const rows = el('div', { className: 'rows', role: 'listbox', ariaLabel: 'Requests' }, empty);
rows.onkeydown = (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const step = e.key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling';
  let next = document.activeElement[step];
  while (next?.hidden) next = next[step];
  if (next?.dataset.id) { next.focus(); choose(next.dataset.id).catch(fail); }
};

const pauseButton = iconButton('pause', 'Pause capture', () => call('POST', 'pause', { paused: !paused }));
export function setPaused(value) {
  paused = value;
  const label = paused ? 'Resume capture' : 'Pause capture';
  pauseButton.replaceChildren(icon(paused ? 'play' : 'pause'));
  pauseButton.title = pauseButton.ariaLabel = label;
  pauseButton.setAttribute('aria-pressed', paused);
  count();
}

// Rows are updated in place so a busy list keeps its scroll position and focus.
function render(e) {
  let row = rowOf.get(e.id);
  if (!row) {
    row = el('div', { tabIndex: 0, role: 'option', onclick: () => choose(e.id).catch(fail), onkeydown: (k) => { if (k.key === 'Enter') choose(e.id).catch(fail); } });
    row.dataset.id = e.id;
    rowOf.set(e.id, row);
    rows.prepend(row);
  }
  const [text, cls] = statusOf(e), url = URL.parse(e.url);
  if (!e.imported) addSource(sourceName(e));
  row.className = `row ${kindOf(e)}`;
  row.replaceChildren(
    el('span', { className: 'method', textContent: e.kind === 'ws' ? 'WS' : e.method }),
    el('span', { className: `status ${cls}` }, text, (e.mocked || e.edited) && el('small', { textContent: e.mocked ? 'mocked' : 'edited' })),
    el('div', { className: 'where', title: e.url }, el('div', { textContent: `${e.pinned ? '📌 ' : ''}${url ? url.pathname + url.search : e.url}` }), el('div', { className: 'dim', textContent: [url?.host, e.source?.app].filter(Boolean).join(' · ') })),
    el('span', { className: 'num', textContent: time(e.duration) }), el('span', { className: 'num', textContent: size(e.size) }));
  row.hidden = !visible(e);
  row.setAttribute('aria-selected', e.id === selected);
  count();
}
export function reset(list) {
  entries.clear();
  rowOf.clear();
  rows.replaceChildren(empty);
  for (const e of list) { entries.set(e.id, e); render(e); }
  if (selected && !entries.has(selected)) hint();
  count();
}
export function update(e) {
  const before = entries.get(e.id);
  entries.set(e.id, e);
  render(e);
  // Refreshing while the user edits a held message would wipe their edits.
  if (e.id === selected && !(before?.held && before.held === e.held)) {
    if (e.kind === 'ws' && !e.held) refreshSoon();
    else showDetail().catch(fail);
  }
  if (e.held && !before?.held) say('A message is paused and waiting for you');
}
// A busy socket can send many messages a second.
let refreshing;
function refreshSoon() {
  refreshing ??= setTimeout(() => {
    refreshing = undefined;
    if (!entries.get(selected)?.held) showDetail().catch(fail);
  }, 400);
}
export function remove(id) {
  entries.delete(id);
  rowOf.get(id)?.remove();
  rowOf.delete(id);
  if (id === selected) hint();
  count();
}

const detail = el('section', { id: 'detail', ariaLabel: 'Details' });
function hint() {
  selected = undefined;
  version++;
  detail.replaceChildren(el('div', { className: 'empty' }, icon('sliders'), el('p', { textContent: 'Select a request to see its details.' })));
}
async function choose(id) {
  const previous = selected;
  selected = id;
  for (const x of [previous, id]) rowOf.get(x)?.setAttribute('aria-selected', x === id);
  await showDetail();
  detail.scrollTop = 0;
}

// The body is stored decoded, so the original transfer headers no longer describe it.
const mockHeaders = (h = {}) => Object.fromEntries(Object.entries(h).filter(([k]) => !['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(k.toLowerCase())));

async function showDetail() {
  const mine = ++version, id = selected;
  const e = await call('GET', `entry?id=${encodeURIComponent(id)}`);
  if (mine !== version) return;
  if (!e?.id) return hint();
  const [text, cls] = statusOf(e), address = e.url.split('?')[0], host = URL.parse(e.url)?.hostname ?? '', params = [...(URL.parse(e.url)?.searchParams ?? [])];
  const rule = (action, more = {}) => openRule({ action, method: e.method, pattern: address, ...more });
  const parts = [el('div', { className: 'bar' },
    el('span', { className: 'badge', textContent: e.method }), el('span', { className: `badge ${cls}`, textContent: text }),
    el('span', { className: 'dim grow', textContent: [time(e.duration), new Date(e.startedAt).toLocaleTimeString(), !e.imported && sourceName(e)].filter(Boolean).join(', ') }),
    iconButton('pin', e.pinned ? 'Unpin' : 'Pin', () => call('POST', 'pin', { id, pinned: !e.pinned }), { ariaPressed: String(!!e.pinned) }),
    iconButton('copy', 'Copy URL', () => copy(e.url)),
    !e.held && iconButton('trash', 'Delete', () => call('POST', 'remove', { id }))),
  el('p', { className: 'ltr url', textContent: e.url })];
  if (e.kind === 'http' && !e.held) parts.push(el('div', { className: 'bar' },
    button('Resend', () => openSend({ method: e.method, url: e.url, headers: headersToText(e.request.headers), body: pretty(e.request.text ?? '') })),
    button('Mock', () => rule('mock', { status: e.status ?? 200, headers: mockHeaders(e.response?.headers), body: pretty(e.response?.text ?? '') })),
    button('Pause', () => rule('breakBoth')), button('Rewrite', () => rule('transformResponse')),
    el('select', { ariaLabel: 'Copy as code', onchange(ev) { copy(SNIPPETS[ev.target.value](e)).catch(fail); ev.target.value = ''; } },
      el('option', { value: '', textContent: 'Copy as…' }), ...Object.keys(SNIPPETS).map((name) => el('option', { value: name, textContent: name }))),
    e.imported && el('span', { className: 'tag dim', textContent: 'Imported' })));
  if (e.kind === 'tls') parts.push(el('div', { className: 'card alert' }, el('div', { className: 'head bad', textContent: TLS[e.error] ?? 'The TLS handshake failed' }), el('div', { className: 'in stack' },
    el('p', { textContent: 'This request can’t be read. If the certificate isn’t installed on the device, install it from Sources, then force stop and reopen the app. If it is installed, the app probably uses certificate pinning: leave the host encrypted so the app keeps working.' }),
    el('div', { className: 'bar' }, button('Check sources', () => showTab('devices'), { className: 'primary' }), host.includes('.') && button('Leave this host encrypted', () => passHostThrough(host))),
    pinningHelp())));
  else if (e.kind === 'tunnel') parts.push(el('p', { className: 'dim', textContent: 'This host is on the list of hosts to leave encrypted, so its traffic can’t be read.' }), el('div', {}, button('Open Settings', () => showTab('settings'))));
  else if (e.error) parts.push(el('div', { className: 'card alert' }, el('div', { className: 'head bad', textContent: e.error })));
  if (e.kind === 'ws') parts.push(el('div', { className: 'bar' }, button('Rewrite messages', () => rule('wsRewrite', { method: '' })), button('Pause on messages', () => rule('wsBreak', { method: '' }))));
  if (e.held) parts.push(...(e.kind === 'ws' ? e.messages.filter((m) => m.held).map(heldMessage) : [heldForm(e)]));
  if (params.length) parts.push(card('Query parameters', String(params.length), headerTable(Object.fromEntries(params.map(([k]) => [k, params.filter(([x]) => x === k).map(([, v]) => v)]))), false));
  if (e.request && e.held !== 'request') parts.push(...messageCards('Request', 'request', e, e.request));
  if (e.response && e.held !== 'response') parts.push(...messageCards('Response', 'response', e, e.response));
  if (e.messages) parts.push(card('Messages', `${e.messages.length}, newest first`, el('div', { className: 'msg' }, e.messages.filter((m) => !m.held).reverse().map(messageBlock))));
  const top = detail.scrollTop;
  detail.replaceChildren(...parts);
  detail.scrollTop = top;
}

const DEBUG_CONFIG = `<!-- res/xml/network_security_config.xml -->
<network-security-config>
    <!-- Only used when android:debuggable is true, so release builds stay strict. -->
    <debug-overrides>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>`;
const pinningHelp = () => el('details', {}, el('summary', { textContent: 'Is it your own app?' }), el('div', { className: 'stack' },
  el('p', { textContent: 'Let debug builds trust certificates you install, and set it in the manifest with android:networkSecurityConfig="@xml/network_security_config". If you use an OkHttp CertificatePinner or your own TrustManager, turn it off in debug builds only.' }),
  el('pre', { textContent: DEBUG_CONFIG }), el('div', {}, button([icon('copy'), 'Copy'], () => copy(DEBUG_CONFIG)))));

function messageCards(title, part, e, m) {
  const cards = [card(`${title} headers`, String(Object.keys(m.headers).length), headerTable(m.headers), part === 'response')];
  if (m.size) cards.push(card(`${title} body`, size(m.size), bodyView(part, e, m)));
  return cards;
}
function bodyView(part, e, m) {
  const path = `body?id=${encodeURIComponent(e.id)}&part=${part}`, type = String(m.headers['content-type'] ?? '').split(';')[0].trim();
  const bar = el('div', { className: 'bar' }), out = [bar];
  if (IMAGES.includes(type)) {
    const img = el('img', { className: 'preview', alt: 'Image preview' });
    fetch(`/api/${path}`).then((r) => r.arrayBuffer()).then((bytes) => {
      const src = URL.createObjectURL(new Blob([bytes], { type }));
      img.onload = img.onerror = () => URL.revokeObjectURL(src);
      img.src = src;
    }).catch(fail);
    out.push(el('div', {}, img));
  }
  if (m.binary) {
    const pre = el('pre', { className: 'body', textContent: '…' });
    if (!IMAGES.includes(type)) {
      fetch(`/api/${path}`).then((r) => r.arrayBuffer()).then((bytes) => { pre.textContent = hex(new Uint8Array(bytes)); }).catch(fail);
      out.push(pre);
    }
  } else {
    const block = codeBlock(m.text);
    bar.append(finder(block), button([icon('copy'), 'Copy'], () => copy(m.text)));
    out.push(block);
  }
  bar.append(button([icon('download'), 'Download'], () => download(path)));
  return out;
}
function hex(bytes) {
  const lines = [];
  for (let i = 0; i < Math.min(bytes.length, HEX_BYTES); i += 16) {
    const chunk = [...bytes.subarray(i, i + 16)];
    lines.push(`${i.toString(16).padStart(6, '0')}  ${chunk.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${chunk.map((b) => b > 31 && b < 127 ? String.fromCharCode(b) : '.').join('')}`);
  }
  return lines.join('\n') + (bytes.length > HEX_BYTES ? '\n…' : '');
}
// Marks matches without changing the DOM. Matches spanning two coloured tokens are not found.
function finder(block) {
  const info = el('span', { className: 'dim' });
  let ranges = [], at = 0;
  const go = () => {
    if (!ranges.length) return;
    const range = ranges[at % ranges.length];
    block.scrollTop += range.getBoundingClientRect().top - block.getBoundingClientRect().top - block.clientHeight / 3;
    info.textContent = `${at % ranges.length + 1} of ${ranges.length}`;
  };
  const input = el('input', { type: 'search', className: 'find', placeholder: 'Search body', ariaLabel: 'Search body',
    oninput() {
      const q = input.value.toLowerCase(), walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      ranges = []; at = 0;
      while (q && walker.nextNode()) {
        const text = walker.currentNode.data.toLowerCase();
        for (let i = text.indexOf(q); i >= 0 && ranges.length < 2000; i = text.indexOf(q, i + q.length)) {
          const range = new Range();
          range.setStart(walker.currentNode, i);
          range.setEnd(walker.currentNode, i + q.length);
          ranges.push(range);
        }
      }
      CSS.highlights.set('find', new Highlight(...ranges));
      info.textContent = q ? 'No matches' : '';
      go();
    },
    onkeydown(e) { if (e.key === 'Enter') { at++; go(); } } });
  return el('div', { className: 'bar grow' }, input, info);
}

function messageBlock(m) {
  const block = codeBlock(m.text);
  block.classList.add(m.fromClient ? 'sent' : 'got');
  if (m.dropped) block.classList.add('dropped');
  block.prepend(m.fromClient ? '→ ' : '← ', m.edited ? el('span', { className: 'warn', textContent: 'edited ' }) : '');
  return block;
}
function heldMessage(m) {
  const text = area(pretty(m.text), 6), original = text.value;
  const resume = async (edit) => {
    if (!(await call('POST', 'message', { id: m.id, edit })).ok) throw new Error('This message is no longer waiting');
  };
  return el('div', { className: 'card held' }, el('div', { className: 'head warn', textContent: m.fromClient ? 'Message to the server, paused' : 'Message to the app, paused' }), el('div', { className: 'in stack' },
    field('Message', text), el('div', { className: 'bar' }, button('Continue', () => resume(text.value === original ? {} : { text: text.value }), { className: 'primary' }), button('Drop', () => resume({ drop: true })))));
}

function heldForm(e) {
  const isRequest = e.held === 'request', m = isRequest ? e.request : e.response;
  const method = line(e.method), url = line(e.url), status = line(e.status, { type: 'number', min: 200, max: 599 });
  const headers = area(headersToText(m.headers), 7), body = area(m.binary ? '' : pretty(m.text), 14);
  const original = { method: method.value, url: url.value, status: status.value, headers: headers.value, body: body.value };
  // Only changed fields are sent, so an untouched body is forwarded byte for byte.
  const collect = () => {
    const edit = {};
    if (isRequest && method.value !== original.method) edit.method = method.value.trim().toUpperCase();
    if (isRequest && url.value !== original.url) edit.url = new URL(url.value).href;
    if (!isRequest && status.value !== original.status) edit.status = Number(status.value);
    if (headers.value !== original.headers) edit.headers = textToHeaders(headers.value);
    if (body.value !== original.body) edit.body = body.value;
    return edit;
  };
  const resume = async (edit) => {
    if (!(await call('POST', 'resume', { id: e.id, edit })).ok) throw new Error('This message is no longer waiting');
  };
  return el('div', { className: 'card held' }, el('div', { className: 'head warn', textContent: isRequest ? 'Request paused' : 'Response paused' }), el('div', { className: 'in stack' },
    isRequest ? [field('Method', method), field('URL', url)] : field('Status code', status), field('Headers', headers),
    field(m.binary ? 'Binary body. Leave empty to forward it unchanged.' : 'Body', body),
    el('div', { className: 'bar' }, button('Continue', () => resume(collect()), { className: 'primary' }), button('Continue unchanged', () => resume({})), button('Close connection', () => resume({ close: true })))));
}

function splitter() {
  const set = (percent) => {
    const value = `${Math.min(75, Math.max(25, percent))}%`;
    $('traffic').style.setProperty('--split', value);
    localStorage.split = value;
  };
  if (localStorage.split) set(parseFloat(localStorage.split));
  return el('div', { className: 'splitter', role: 'separator', tabIndex: 0, ariaOrientation: 'vertical', ariaLabel: 'Resize columns',
    onpointerdown(e) { e.currentTarget.setPointerCapture(e.pointerId); },
    onpointermove(e) {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box = $('traffic').getBoundingClientRect();
      set((e.clientX - box.left) / box.width * 100);
    },
    onkeydown(e) {
      const step = { ArrowLeft: -4, ArrowRight: 4 }[e.key];
      if (step) set(parseFloat(localStorage.split ?? 46) + step);
    } });
}

export function initTraffic() {
  $('traffic').append(el('section', { className: 'list' },
    el('div', { className: 'tools' },
      el('div', { className: 'bar' }, el('div', { className: 'search grow' }, search), pauseButton,
        iconButton('upload', 'Import HAR', () => pickJson('.har,application/json', async (har) => {
          const { added, total } = await call('POST', 'import', har);
          say(added === total ? `Imported ${added} ${added === 1 ? 'request' : 'requests'}` : `Imported the newest ${added} of ${total} requests`);
        })),
        iconButton('download', 'Export HAR (contains login tokens)', () => {
          download('har');
          say('The HAR file contains login tokens. Share it with care.');
        }),
        iconButton('trash', 'Clear all except pinned', async () => { await call('POST', 'clear'); reset((await call('GET', 'state')).entries); })),
      el('div', { className: 'bar' }, bySource, byMethod, byStatus, byKind)),
    rows, foot), splitter(), detail);
  hint();
  count();
}
