import { $, btn, clock, copy, drag, el, icon, iconBtn, menu, size, store, time, toast } from './ui.js';
import { area, bodyPath, call, download, field, headersToText, line, prefs, remember, textToHeaders } from './lib.js';
import { formatJson, pretty } from './json.js';
import { METHOD_COLOR, SLOW, statusBadge, statusOf, TLS_ERRORS } from './entry.js';
import { Viewer, viewerTools } from './viewer.js';
import { SNIPPETS } from './snippets.js';
import { blockRule, copyBody, copySnippet, editAndResend, load, resend } from './actions.js';
import { deleteEntries, setTls, togglePin } from './traffic.js';
import { passHostThrough } from './settings.js';
import { showTab } from './app.js';

const IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon'];
const SECRET = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|session|token|access_token|refresh_token)$/i;
const HEX_BYTES = 65536, MASK = '•'.repeat(12);
let entry, full, version = 0, special, viewers = [], live, onClose, refreshing;

export const current = () => entry;
const head = el('header', { className: 'ihead' }), tabBar = el('div', { className: 'tabs', role: 'tablist' }), panes = el('div', { className: 'panes' });
const dropViewers = () => { for (const v of viewers) v.destroy(); viewers = []; live = undefined; };
const empty = (name, title, text) => el('div', { className: 'empty' }, icon(name), el('strong', { textContent: title }), text && el('p', { textContent: text }));

export function inspect(e) {
  const box = $('inspector');
  entry = e;
  special = undefined;
  if (!e) {
    version++;
    dropViewers();
    return box.replaceChildren(empty('side', 'No request selected', 'Select one to see its details. Use the arrow keys to move through the list.'));
  }
  if (prefs.solo) { remember({ solo: false }); applyLayout(); }
  if (!panes.isConnected) box.replaceChildren(head, panes);
  drawHead();
  reload();
}
async function reload() {
  const mine = ++version, wait = setTimeout(() => { dropViewers(); panes.replaceChildren(empty('clock', 'Loading…')); }, 200);
  try {
    const next = entry.kind === 'http' || entry.kind === 'ws' ? await load(entry) : {};
    if (mine !== version) return;
    full = next;
    drawPanes();
  } catch (err) {
    if (mine !== version) return;
    dropViewers();
    panes.replaceChildren(empty('alert', 'Could not load this request', err.message));
  } finally { clearTimeout(wait); }
}
// Called for every change of the selected request. Edits, folds and scroll positions survive unless the content changed.
export function redraw(e, same) {
  const held = entry.held;
  entry = { ...e, count: entry.count };
  drawHead();
  if (e.kind === 'ws') {
    if (e.held !== held) return reload();
    refreshing ??= setTimeout(async () => {
      refreshing = undefined;
      const { id } = entry ?? {}, next = id === e.id && await load(entry).catch(() => undefined);
      if (next && entry?.id === id) { full = next; if (live) live(); else drawTabs(); }
    }, 300);
  } else if (!same && !(held && held === e.held)) reload();
}

/* Header */
function drawHead() {
  const e = entry, http = e.kind === 'http', beside = prefs.layout === 'side', maxed = $('traffic').classList.contains('max');
  const copyButton = btn([icon('copy'), el('span', { className: 'label', textContent: 'Copy' }), icon('down')], () => menu([{ label: 'URL', icon: 'copy', key: 'Ctrl+C', run: () => copy(e.url, 'URL copied') },
    http && { label: 'Response body', icon: 'copy', run: () => copyBody(e) }, http && { label: 'Request body', icon: 'copy', run: () => copyBody(e, 'request') }, http && '-',
    ...(http ? Object.keys(SNIPPETS).map((name) => ({ label: name, icon: 'code', run: () => copySnippet(name, e) })) : [])], undefined, copyButton), { 'aria-label': 'Copy' });
  const more = iconBtn('more', 'More actions', () => menu([http && { label: 'Mock response', icon: 'mock', run: () => blockRule('mock', e) },
    http && { label: 'Rewrite', icon: 'rules', run: () => blockRule('transformResponse', e) }, http && { label: 'Pause on this URL', icon: 'pause', run: () => blockRule('breakBoth', e) },
    http && e.size > 0 && { label: 'Download body', icon: 'download', run: () => download(bodyPath(e.id, 'response')) }, http && '-', { label: e.pinned ? 'Unpin' : 'Pin', icon: 'pin', key: 'P', run: () => togglePin([entry]) },
    !e.held && { label: 'Delete', icon: 'trash', key: 'Del', danger: true, run: () => deleteEntries([entry], () => 'Deleted') }], undefined, more));
  head.replaceChildren(el('div', { className: 'bar' }, el('span', { className: `badge ${METHOD_COLOR[e.method] ?? 'dim'}`, textContent: e.kind === 'ws' ? 'WS' : e.method }), statusBadge(e),
    el('span', { className: 'meta' }, e.duration !== undefined && el('span', { className: http && e.duration > SLOW ? 'warn' : '', textContent: time(e.duration) }), e.size > 0 && el('span', { textContent: size(e.size) }), el('span', { className: 'at', textContent: clock(e.startedAt) }), el('span', { className: 'from', textContent: e.from })),
    http && !e.held && btn([icon('resend'), 'Resend'], () => resend(e), { className: 'btn primary', 'data-tip': 'Send again unchanged (R)' }), http && !e.held && iconBtn('edit', 'Edit and resend (E)', () => editAndResend(e)), copyButton, more, el('span', { className: 'sep' }),
    iconBtn(beside ? 'bottom' : 'side', beside ? 'Move below the list' : 'Move beside the list', () => { remember({ layout: beside ? 'bottom' : 'side' }); applyLayout(); drawHead(); }),
    iconBtn('max', maxed ? 'Restore size' : 'Maximize', () => { $('traffic').classList.toggle('max'); drawHead(); }, { 'aria-pressed': String(maxed) }), iconBtn('x', 'Close (Esc)', closeInspector)),
  el('div', { className: 'iurl' }, el('span', { className: 'text', textContent: e.url }), iconBtn('copy', 'Copy URL', () => copy(e.url, 'URL copied'))), tabBar);
}
export function closeInspector() {
  $('traffic').classList.remove('max');
  remember({ solo: true });
  applyLayout();
  onClose();
}
export const focusInspector = () => { if (prefs.solo && entry) inspect(entry); panes.querySelector('.content')?.focus(); };

/* Tabs */
const tabNames = () => entry.held && entry.kind === 'http' ? ['Edit', 'Overview'] : entry.kind === 'ws' ? ['Messages', 'Overview', 'Request'] : entry.kind === 'http' ? ['Overview', 'Request', 'Response'] : ['Overview'];
const remembered = () => entry.kind === 'http' && !entry.held;
const activeTab = () => { const names = tabNames(), wanted = remembered() ? prefs.tab : special; return names.includes(wanted) ? wanted : remembered() ? 'Response' : names[0]; };
export function openTab(name) {
  if (!entry || !tabNames().includes(name)) return;
  if (remembered()) remember({ tab: name, split: false }); else special = name;
  drawPanes();
}
export const openTabAt = (n) => remembered() && openTab(tabNames()[n]);
function drawTabs() {
  const names = tabNames(), active = activeTab(), split = prefs.split && remembered();
  tabBar.replaceChildren(...[...names.map((n) => el('button', { type: 'button', className: 'tab', role: 'tab', tabIndex: n === active ? 0 : -1, 'aria-selected': String(split ? n !== 'Overview' : n === active), onclick: () => openTab(n) }, n,
    n === 'Messages' && el('small', { textContent: full.messages?.length ?? 0 }))), el('span', { className: 'grow' }),
  remembered() && iconBtn('split', 'Request and response side by side', () => { remember({ split: !prefs.split }); drawPanes(); }, { 'aria-pressed': String(split) })].filter(Boolean));
  tabBar.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step || e.target.role !== 'tab') return;
    openTab(names.at((names.indexOf(active) + step) % names.length));
    tabBar.querySelector('[tabindex="0"]').focus();
  };
}
function drawPanes() {
  const split = prefs.split && remembered();
  drawTabs();
  dropViewers();
  panes.replaceChildren(...(split ? ['Request', 'Response'] : [activeTab()]).map((name) => {
    const pane = el('div', { className: 'pane' });
    pane.append(...[PANES[name](pane, split)].flat(2).filter(Boolean));
    return pane;
  }));
}

/* Overview */
const scroll = (...c) => el('div', { className: 'content', tabIndex: 0 }, el('div', { className: 'pad' }, c));
const facts = (list) => el('dl', { className: 'facts' }, Object.entries(list).filter(([, v]) => v !== undefined && v !== '').flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, v)]));
const note = (cls, name, title, text, ...actions) => el('div', { className: `note ${cls}` }, el('h2', {}, icon(name), title), text && el('p', { textContent: text }), actions.length > 0 && el('div', { className: 'bar' }, actions));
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
function overview() {
  const e = entry, tls = e.kind === 'tls', reason = TLS_ERRORS[e.error] ?? 'TLS handshake failed';
  return scroll(tls && [note('badline', 'alert', e.count > 1 ? `${reason}, ${e.count} times` : reason, 'This traffic can’t be read. If the certificate isn’t installed on the device, install it from Sources, then force stop and reopen the app. If it is installed, the app probably uses certificate pinning: leave the host encrypted so the app keeps working.',
    e.host.includes('.') && btn('Leave this host encrypted', () => passHostThrough(new URL(e.url).hostname), { className: 'btn primary' }), btn('Check sources', () => showTab('sources')), btn('Hide TLS failures', () => { setTls('hide'); toast('Hidden. Bring them back from View options.', { ms: 4000 }); })),
  el('details', { className: 'help' }, el('summary', { textContent: 'Is it your own app?' }), el('p', { textContent: 'Let debug builds trust certificates you install, and set it in the manifest with android:networkSecurityConfig="@xml/network_security_config". If you use an OkHttp CertificatePinner or your own TrustManager, turn it off in debug builds only.' }), el('pre', { className: 'mono', textContent: DEBUG_CONFIG }), btn([icon('copy'), 'Copy'], () => copy(DEBUG_CONFIG)))],
  e.kind === 'tunnel' && note('', 'lock', 'Left encrypted', 'This host is on your list of hosts to leave encrypted, so its content isn’t available.', btn('Open Settings', () => showTab('settings'))),
  e.error && !tls && note('badline', 'alert', e.blocked ? 'Ended by a rule' : 'The connection failed', e.error), e.blocked && !e.error && note('warnline', 'pause', 'Held by a rule', 'A rule keeps this request without an answer.'),
  e.mocked && note('warnline', 'mock', 'Mocked by a rule', 'The server was not contacted.', btn('Open Rules', () => showTab('rules'))), e.edited && !e.mocked && note('warnline', 'edit', 'Changed on the way', 'A rule or a manual edit changed this request or its response.'),
  facts({ URL: el('span', { className: 'mono', textContent: e.url }), Method: e.method, Status: statusOf(e)[0], 'Content type': full.response?.headers['content-type'] && String(full.response.headers['content-type']), 'Request size': full.request?.size ? size(full.request.size) : undefined, 'Response size': e.size ? size(e.size) : undefined,
    Source: e.from, Started: new Date(e.startedAt).toLocaleString('en-GB'), Finished: e.duration !== undefined ? clock(e.startedAt + e.duration) : undefined, Duration: time(e.duration) }));
}

/* Request and response */
const pairs = (headers) => Object.entries(headers).flatMap(([k, v]) => [v].flat().map((x) => [k, String(x)]));
const cookie = (text) => { const at = text.indexOf('='); return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]; };
const message = (side) => (pane, split) => {
  const part = side.toLowerCase(), m = full[part];
  if (!m) return entry.error || entry.blocked ? empty('x', 'No response', entry.error ?? 'A rule ended this request.') : empty('clock', 'No response yet', `Waiting for ${entry.host}.`);
  const headers = pairs(m.headers), mime = String(m.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(), image = m.size > 0 && IMAGES.includes(mime);
  const query = side === 'Request' ? [...(URL.parse(entry.url)?.searchParams ?? [])] : [];
  const cookies = headers.filter(([k]) => k.toLowerCase() === (side === 'Request' ? 'cookie' : 'set-cookie')).flatMap(([, v]) => side === 'Request' ? v.split(/;\s*/) : [v]).filter(Boolean).map(cookie);
  const tabs = [['Body'], ['Headers', headers.length], query.length && ['Query', query.length], cookies.length && ['Cookies', cookies.length], image && ['Preview']].filter(Boolean);
  let at = tabs.some(([n]) => n === prefs[side]) ? prefs[side] : 'Body';
  // An image is more useful than its bytes, and an empty body shows the headers instead.
  if (at === 'Body' && !m.size) at = 'Headers';
  if (at === 'Body' && image && m.binary && prefs.image !== 'Body') at = 'Preview';
  const bar = el('div', { className: 'sub' }, split && el('span', { className: 'who', textContent: side }), tabs.map(([n, count]) => el('button', { type: 'button', className: 'seg', role: 'tab', 'aria-selected': String(n === at), disabled: n === 'Body' && !m.size,
    onclick() { remember({ [side]: n === 'Preview' ? 'Body' : n, ...(image ? { image: n } : {}) }); drawPanes(); } }, n, count && el('small', { textContent: ` ${count}` }))));
  if (at === 'Headers') return [bar, table(headers, bar)];
  if (at === 'Query') return [bar, table(query, bar)];
  if (at === 'Cookies') return [bar, table(cookies, bar, true)];
  if (at === 'Preview') return [bar, preview(part, mime, m.size)];
  return bodyView(pane, bar, m, part);
};
function preview(part, mime, bytes) {
  const img = el('img', { alt: 'Image preview' }), info = el('p', { textContent: `${mime}, ${size(bytes)}` });
  fetch(bodyPath(entry.id, part)).then((r) => r.arrayBuffer()).then((data) => {
    const src = URL.createObjectURL(new Blob([data], { type: mime }));
    img.onload = () => { info.textContent = `${img.naturalWidth} × ${img.naturalHeight}, ${mime}, ${size(bytes)}`; URL.revokeObjectURL(src); };
    img.onerror = () => { info.textContent = 'This image can’t be shown'; URL.revokeObjectURL(src); };
    img.src = src;
  }).catch((err) => { info.textContent = err.message; });
  return el('div', { className: 'content empty preview' }, img, info);
}
function hex(bytes) {
  const lines = [];
  for (let i = 0; i < Math.min(bytes.length, HEX_BYTES); i += 16) {
    const row = [...bytes.subarray(i, i + 16)];
    lines.push(`${i.toString(16).padStart(6, '0')}  ${row.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((b) => b > 31 && b < 127 ? String.fromCharCode(b) : '.').join('')}`);
  }
  return lines.join('\n') + (bytes.length > HEX_BYTES ? `\n… ${size(bytes.length - HEX_BYTES)} more, use Download` : '');
}
function bodyView(pane, bar, m, part) {
  if (!m.binary) return textView(pane, bar, m.text, () => download(bodyPath(entry.id, part)));
  const holder = el('div', { className: 'content' }), mine = version;
  fetch(bodyPath(entry.id, part)).then((r) => r.arrayBuffer()).then((data) => {
    if (mine !== version || !holder.isConnected) return;
    const [, view] = textView(pane, bar, hex(new Uint8Array(data)), () => download(bodyPath(entry.id, part)));
    holder.replaceWith(view);
  }).catch((err) => toast(err.message, { bad: true }));
  return [bar, holder];
}
// A viewer with its tools, switching between formatted JSON and the text as it was received.
export function textView(pane, bar, text, onDownload, track = viewers) {
  const json = formatJson(text) !== undefined, holder = el('div', { className: 'holder' }), tools = el('div', { className: 'tools' });
  let viewer;
  const show = (raw) => {
    if (viewer) { viewer.destroy(); track.splice(track.indexOf(viewer), 1); }
    viewer = new Viewer(text, { json: !raw, wrap: raw || prefs.wrap, onWrap: (wrap) => { if (!raw) remember({ wrap }); } });
    track.push(viewer);
    tools.replaceChildren(...[json && el('button', { type: 'button', className: 'btn ghost txt', 'data-tip': raw ? 'Show formatted JSON' : 'Show the text without formatting', textContent: raw ? 'Unformatted' : 'Pretty', onclick: () => show(!raw) }),
      ...viewerTools(viewer, { onDownload, onFull() { pane.classList.toggle('full'); viewer.node.focus(); } })].filter(Boolean));
    holder.replaceChildren(viewer.node);
  };
  bar.append(tools);
  show(false);
  return [bar, holder];
}

/* Key and value tables */
function table(list, bar, secret = false) {
  const node = el('div', { className: `kv content ${prefs.headerWrap ? '' : 'nowrap'}`, tabIndex: 0 }), grip = el('div', { className: 'grip' });
  node.style.setProperty('--key', `${store.get('key', 200)}px`);
  const draw = (query = '') => {
    const found = list.filter(([k, v]) => `${k} ${v}`.toLowerCase().includes(query.toLowerCase()));
    node.replaceChildren(grip, ...found.map(([k, v]) => {
      const mask = v && (secret || SECRET.test(k)), text = el('span', { textContent: mask ? MASK : v }), value = el('div', { className: `v ${mask ? 'secret' : ''}` }, text);
      if (mask) {
        const eye = iconBtn('eye', 'Show value', () => {
          const show = eye.getAttribute('aria-pressed') !== 'true';
          text.textContent = show ? v : MASK;
          eye.dataset.tip = show ? 'Hide value' : 'Show value';
          eye.setAttribute('aria-pressed', show);
        }, { className: 'eye', 'aria-pressed': 'false' });
        value.append(eye);
      } else if (!prefs.headerWrap) value.title = v;
      value.append(iconBtn('copy', 'Copy value', () => copy(v, 'Value copied')));
      return el('div', { className: 'r' }, el('div', { className: 'k' }, k, iconBtn('copy', 'Copy name', () => copy(k, 'Name copied'))), value);
    }), ...(found.length ? [] : [el('p', { className: 'dim none', textContent: list.length ? 'No matches' : 'Nothing here' })]));
  };
  let start;
  grip.addEventListener('pointerdown', () => { start = parseFloat(node.style.getPropertyValue('--key')); });
  drag(grip, (move, from) => { const width = Math.max(80, start + move.clientX - from.clientX); node.style.setProperty('--key', `${width}px`); store.set('key', width); });
  const wrap = iconBtn('wrap', 'Word wrap', () => { remember({ headerWrap: !prefs.headerWrap }); node.classList.toggle('nowrap', !prefs.headerWrap); wrap.setAttribute('aria-pressed', prefs.headerWrap); }, { 'aria-pressed': String(prefs.headerWrap) });
  bar.append(el('div', { className: 'tools' }, el('input', { type: 'search', className: 'field find', placeholder: 'Find', 'aria-label': 'Find', oninput(e) { draw(e.target.value); } }), wrap, iconBtn('copy', 'Copy all', () => copy(list.map(([k, v]) => `${k}: ${v}`).join('\n'), 'Copied'))));
  draw();
  return node;
}

/* Paused messages */
function editor() {
  const e = entry, isRequest = e.held === 'request', m = isRequest ? full.request : full.response;
  if (!m) return empty('clock', 'Loading…');
  const method = line(e.method), url = line(e.url), status = line(e.status, { type: 'number', min: 200, max: 599 }), headers = area(headersToText(m.headers), 8), body = area(m.binary ? '' : pretty(m.text), 14);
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
  const resume = async (edit) => { if (!(await call('POST', 'resume', { id: e.id, edit })).ok) throw new Error('This message is no longer waiting'); };
  return [scroll(note('warnline', 'pause', isRequest ? 'Request paused before it reaches the server' : 'Response paused before it reaches the app', 'Change anything below, then continue. The app gives up after its own timeout.'),
    el('div', { className: 'form' }, isRequest ? el('div', { className: 'pair' }, field('Method', method), field('URL', url)) : field('Status code', status), field('Headers', headers), field(m.binary ? 'Binary body. Leave empty to forward it unchanged.' : 'Body', body))),
  el('div', { className: 'sub foot' }, btn([icon('play'), 'Continue'], () => resume(collect()), { className: 'btn primary' }), btn('Continue unchanged', () => resume({})), el('span', { className: 'grow' }), btn('Close connection', () => resume({ close: true }), { className: 'btn ghost danger' }))];
}
function heldMessage(m) {
  const text = area(pretty(m.text), 6), original = text.value;
  const resume = async (edit) => { if (!(await call('POST', 'message', { id: m.id, edit })).ok) throw new Error('This message is no longer waiting'); };
  return el('div', { className: 'note warnline' }, el('h2', {}, icon('pause'), m.fromClient ? 'Message to the server, paused' : 'Message to the app, paused'), text,
    el('div', { className: 'bar' }, btn([icon('play'), 'Continue'], () => resume(text.value === original ? {} : { text: text.value }), { className: 'btn primary' }), btn('Drop', () => resume({ drop: true }))));
}

/* WebSocket messages, newest first */
const MESSAGE = 26;
function messages(pane) {
  const held = el('div', { className: 'heldlist' }), space = el('div', { className: 'space' }), list = el('div', { className: 'content list', tabIndex: 0 }, space), below = el('div', { className: 'pane below', hidden: true });
  let items = [], chosen;
  // Virtual like the request list: a busy socket holds hundreds of messages and changes many times a second.
  const draw = () => {
    const from = Math.max(0, Math.floor(list.scrollTop / MESSAGE) - 5), to = from + Math.ceil(list.clientHeight / MESSAGE) + 10;
    space.style.height = `${items.length * MESSAGE}px`;
    space.replaceChildren(...items.slice(from, to).map((m, n) => {
      const row = el('button', { type: 'button', className: `msg ${m.id === chosen ? 'sel' : ''} ${m.dropped ? 'gone' : ''}`, 'data-id': m.id }, icon(m.fromClient ? 'out' : 'in'), el('span', { className: 'dim', textContent: m.fromClient ? 'to server' : 'to app' }),
        el('span', { textContent: m.text.slice(0, 400) }), el('span', { className: m.dropped ? 'bad' : m.edited ? 'warn' : 'dim', textContent: m.dropped ? 'dropped' : m.edited ? 'edited' : clock(m.at) }));
      row.style.top = `${(from + n) * MESSAGE}px`;
      return row;
    }));
  };
  const open = (m) => {
    chosen = m.id;
    below.hidden = false;
    for (const v of viewers) v.destroy();
    viewers = [];
    below.replaceChildren(...textView(below, el('div', { className: 'sub' }, el('span', { className: 'who', textContent: m.fromClient ? 'To server' : 'To app' }), el('span', { className: 'dim small', textContent: `${clock(m.at)}, ${size(new Blob([m.text]).size)}` })), m.text));
    draw();
  };
  list.addEventListener('scroll', draw, { passive: true });
  list.addEventListener('click', (e) => { const id = e.target.closest('.msg')?.dataset.id, m = items.find((x) => String(x.id) === id); if (m) open(m); });
  const update = () => {
    const before = items.length, top = list.scrollTop;
    items = (full.messages ?? []).filter((m) => !m.held).toReversed();
    draw();
    if (top > 4) list.scrollTop = top + (items.length - before) * MESSAGE;
    const counter = tabBar.querySelector('small');
    if (counter) counter.textContent = full.messages?.length ?? 0;
  };
  held.append(...(full.messages ?? []).filter((m) => m.held).map(heldMessage));
  requestAnimationFrame(() => { update(); new ResizeObserver(draw).observe(list); });
  live = update;
  return [el('div', { className: 'sub' }, el('span', { className: 'who', textContent: 'Newest first' }), el('div', { className: 'tools' }, btn('Pause on messages', () => blockRule('wsBreak', entry), { className: 'btn ghost txt' }), btn('Rewrite messages', () => blockRule('wsRewrite', entry), { className: 'btn ghost txt' }))), held, list, below];
}
const PANES = { Overview: overview, Request: message('Request'), Response: message('Response'), Edit: editor, Messages: messages };

/* Panel layout */
const work = $('traffic'), divider = document.querySelector('.divider');
export function applyLayout() {
  const { x, y } = store.get('split', {});
  work.classList.toggle('bottom', prefs.layout === 'bottom');
  work.classList.toggle('solo', prefs.solo);
  divider.setAttribute('aria-orientation', prefs.layout === 'side' ? 'vertical' : 'horizontal');
  for (const [name, value] of [['--split', x], ['--split-y', y]]) if (value) work.style.setProperty(name, `${value}%`); else work.style.removeProperty(name);
}
function setSplit(value) {
  store.set('split', { ...store.get('split', {}), [prefs.layout === 'side' ? 'x' : 'y']: Math.min(78, Math.max(22, value)) });
  applyLayout();
}
export function resetPanels() {
  store.set('split', {});
  remember({ layout: 'side', solo: false, split: false });
  work.classList.remove('max');
  applyLayout();
  if (entry) { drawHead(); drawPanes(); }
}
export function initInspector(options) {
  onClose = options.onClose;
  drag(divider, (e) => { const box = work.getBoundingClientRect(); setSplit(prefs.layout === 'side' ? (e.clientX - box.left) / box.width * 100 : (e.clientY - box.top) / box.height * 100); });
  divider.ondblclick = () => { store.set('split', {}); applyLayout(); };
  divider.onkeydown = (e) => {
    const step = { ArrowLeft: -3, ArrowUp: -3, ArrowRight: 3, ArrowDown: 3 }[e.key], { x = 52, y = 48 } = store.get('split', {});
    if (step) { e.preventDefault(); setSplit((prefs.layout === 'side' ? x : y) + step); }
  };
  inspect();
}
