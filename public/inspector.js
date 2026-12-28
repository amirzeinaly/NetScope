import { $, btn, clock, copy, drag, el, icon, iconBtn, menu, size, store, time, toast, liveDot, elapsed, number } from './ui.js';
import { area, bodyPath, call, download, field, headersToText, line, prefs, remember, saveFile, textToHeaders } from './lib.js';
import { pretty } from './json.js';
import { METHOD_COLOR, SLOW, statusOf, TLS_ERRORS, TYPES, VERY_SLOW } from './entry.js';
import { messageView } from './messages.js';
import { formatGraphQl, graphQl, isProtobuf, parseEvents } from './protocols.js';
import { protobufPane } from './protobuf-view.js';
import { docs } from './docs.js';
import { openGenerator } from './generate.js';
import { openEndpoint } from './explorer.js';
import { jsonQuery, jsonTable } from './tools.js';
import { editNote } from './traffic.js';
import { Viewer, viewerTools } from './viewer.js';
import { headerSections, keyValues } from './headers.js';
import { timing } from './timing.js';
import { blockRule, bodyText, copyBody, copySnippet, editAndResend, load, pairs, resend } from './actions.js';
import { deleteEntries, exportHar, saveResponse, setTls, togglePin } from './traffic.js';
import { SNIPPETS } from './snippets.js';
import { passHostThrough } from './settings.js';
import { showTab } from './shell.js';
import { compare } from './compare.js';

const IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'];
const HEX_BYTES = 65536, TABS = ['Response', 'Request', 'Headers', 'Timing'], LOADING_MS = 200, BESIDE_FROM = 760;
let entry, full, version = 0, special, viewers = [], live, onClose, onContent, refreshing;

export const current = () => entry;
export const currentViewer = () => viewers.at(-1);
const head = el('header', { className: 'ihead' }), banner = el('div', { className: 'banner', hidden: true }), tabBar = el('div', { className: 'tabs', role: 'tablist' }), panes = el('div', { className: 'panes' });
const dropViewers = () => { for (const v of viewers) v.destroy(); viewers = []; live = undefined; };
const say = (name, title, text, ...actions) => el('div', { className: 'empty' }, icon(name), el('strong', { textContent: title }), text && el('p', { textContent: text }), actions);

/* A second request next to the first. It is the page of the separate window, so it has everything that one has. */
const own = el('div', { className: 'own' });
let beside;
export function closeBeside() { beside?.node.remove(); beside = undefined; }
export const keepBeside = (has) => { if (beside && !has(beside.id)) closeBeside(); };
export function openBeside(e) {
  closeBeside();
  if (prefs.solo) { remember({ solo: false }); applyLayout(); }
  const title = `${e.verb ?? e.method} ${e.path || e.host}`;
  beside = { id: e.id, node: el('div', { className: 'beside' }, el('div', { className: 'bar besidebar' }, el('span', { className: 'cut grow mono', textContent: title, title: e.url }),
    e.kind === 'http' && btn([icon('split'), 'Compare'], () => { if (entry?.kind !== 'http' || entry.id === e.id) throw new Error('Select another request in the list to compare with'); return compare(entry, e); }, { className: 'btn ghost' }), iconBtn('x', 'Close the second request', closeBeside)),
  el('iframe', { title, src: `/?inspect=${encodeURIComponent(e.id)}` })) };
  $('inspector').append(beside.node);
}

/* Requests kept open side by side as tabs. The strip only shows once there are two. */
const strip = el('div', { className: 'reqtabs', role: 'tablist', 'aria-label': 'Open requests', hidden: true }), closed = [];
let open = [], at = 0;
const short = (e) => `${e.verb ?? e.method} ${e.path?.split('?')[0].split('/').at(-1) || e.host || ''}`;
function drawStrip() {
  if (entry && !open.length) open = [{ e: entry }];
  strip.hidden = open.length < 2;
  strip.replaceChildren(...open.map((t, i) => { const node = el('div', { className: `reqtab ${i === at ? 'on' : ''}`, draggable: true, role: 'tab', 'aria-selected': String(i === at), title: t.e.url, onclick: () => goTo(i), onauxclick: (x) => { if (x.button === 1) closeTab(i); }, oncontextmenu: (x) => { x.preventDefault(); menu([{ label: t.pinned ? 'Unpin tab' : 'Pin tab', icon: 'pin', run: () => { t.pinned = !t.pinned; drawStrip(); } }, { label: 'Duplicate tab', icon: 'copy', run: () => { open.splice(i + 1, 0, { e: t.e }); drawStrip(); } }, { label: 'Close other tabs', icon: 'x', run: () => { closed.push(...open.filter((y) => y !== t && !y.pinned)); open = open.filter((y) => y === t || y.pinned); goTo(open.indexOf(t)); } }, { label: 'Reopen closed tab', icon: 'resend', disabled: !closed.length, run: reopenTab }], { x: x.clientX, y: x.clientY }); }, ondragstart: (x) => { x.dataTransfer.setData('text/x-tab', String(i)); }, ondragover: (x) => x.preventDefault(), ondrop: (x) => { const from = Number(x.dataTransfer.getData('text/x-tab')); const now = open[at]; open.splice(i, 0, ...open.splice(from, 1)); at = open.indexOf(now); drawStrip(); } }, t.pinned && icon('pin'), el('span', { className: 'cut', textContent: short(t.e) }), !t.pinned && el('button', { type: 'button', 'aria-label': 'Close tab', onclick: (x) => { x.stopPropagation(); closeTab(i); } }, icon('x'))); return node; }));
}
function goTo(i) { at = Math.max(0, Math.min(i, open.length - 1)); const t = open[at]; if (t) inspect(t.e); }
function closeTab(i) { const [gone] = open.splice(i, 1); closed.push(gone); if (!open.length) return inspect(); if (i < at || at >= open.length) at--; goTo(at); }
export const reopenTab = () => { const t = closed.pop(); if (!t) throw new Error('No tab was closed'); open.push(t); goTo(open.length - 1); };
export function inspectInTab(e) { if (entry && !open.length) open = [{ e: entry }]; open.push({ e }); goTo(open.length - 1); }
// A window of its own, for another screen. Its size and place are kept.
export function detach(e) { const p = store.get('detached', { w: 760, h: 720, x: screenX + 60, y: screenY + 60 }), w = window.open(`/?inspect=${encodeURIComponent(e.id)}`, '_blank', `popup,width=${p.w},height=${p.h},left=${p.x},top=${p.y}`); if (!w) throw new Error('The window was blocked'); }
export function inspect(e) {
  if (e) { if (open[at] && !open[at].pinned) open[at].e = e; else if (open[at] && open[at].e.id !== e.id) { open.push({ e }); at = open.length - 1; } } else if (open.length) { open = []; at = 0; strip.hidden = true; }
  const box = own;
  entry = e;
  special = undefined;
  onContent();
  if (!e) {
    version++;
    dropViewers();
    return box.replaceChildren(strip, say('side', 'No request selected', 'Select a request to see its details.'));
  }
  if (prefs.solo) { remember({ solo: false }); applyLayout(); }
  if (!panes.isConnected) box.replaceChildren(strip, head, banner, tabBar, panes);
  drawStrip();
  drawHead();
  reload();
}
async function reload() {
  const mine = ++version, wait = setTimeout(() => { dropViewers(); panes.replaceChildren(say('clock', 'Loading…')); }, LOADING_MS);
  try {
    const next = entry.kind === 'http' || entry.kind === 'ws' ? await load(entry) : {};
    if (mine !== version) return;
    full = next;
    drawPanes();
    describeContent();
  } catch (err) {
    if (mine !== version) return;
    dropViewers();
    panes.replaceChildren(say('alert', 'Could not load this request', err.message, btn('Try again', reload)));
  } finally { clearTimeout(wait); }
}
// Called for every change of the selected request. Edits, folds and scroll positions survive unless the content changed.
export function redraw(e, same) {
  const held = entry.held;
  entry = Object.assign(e, { count: entry.count });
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
function describeContent() {
  const m = full.response, type = String([m?.headers['content-type'] ?? ''].flat()[0]), charset = /charset=["']?([\w-]+)/i.exec(type)?.[1];
  onContent(m ? { encoding: m.binary ? 'Binary' : m.size ? (charset ?? 'utf-8').toUpperCase() : undefined, format: type ? TYPES[entry.category] ?? type : undefined } : undefined);
}

/* Header */
const chosenText = (text) => el('span', { textContent: text });
function drawHead() {
  const e = entry, http = e.kind === 'http', url = URL.parse(e.url), [status, color] = statusOf(e), pace = !http || !(e.duration >= SLOW) ? '' : e.duration >= VERY_SLOW ? 'bad' : 'warn', path = url && e.path ? url.pathname + url.search : e.host;
  const statusIcon = { Paused: 'pause', Pending: 'clock', Tunnel: 'lock' }[e.group] ?? (color === 'bad' ? 'alert' : 'okay');
  const more = iconBtn('more', 'More actions', () => menu(moreItems(), undefined, more));
  head.replaceChildren(el('div', { className: 'ititle' }, el('span', { className: `method-badge ${METHOD_COLOR[e.verb] ?? 'dim'}`, textContent: e.verb }), el('h1', { textContent: path, title: e.url })),
    el('div', { className: 'bar' }, iconBtn('copy', 'Copy URL', () => copy(e.url, 'URL copied'), { 'data-key': 'Ctrl+C' }), iconBtn('x', 'Close', closeInspector, { 'data-key': 'Esc' })),
    el('div', { className: 'iorigin cut', textContent: url?.origin ?? e.url, title: e.url }), el('div', { className: 'bar iactions' }, http && !e.held && btn([icon('play'), 'Resend'], () => resend(e), { className: 'btn primary', 'data-tip': 'Send again unchanged', 'data-key': 'Ctrl+Enter' }), more),
    el('div', { className: 'imeta' }, el('span', { className: `strong ${color}` }, e.ws?.open ? liveDot() : icon(statusIcon), `${status}${e.statusText && e.status && !e.held && e.kind !== 'ws' ? ` ${e.statusText}` : ''}`), e.duration !== undefined && el('span', { className: pace && `strong ${pace}` }, el('span', { className: pace || 'dim', style: 'display:flex' }, icon('clock')), time(e.duration)), e.ws?.open && el('span', {}, el('span', { className: 'dim', style: 'display:flex' }, icon('clock')), elapsed(e.startedAt)), e.ws && el('span', {}, el('span', { className: 'dim', style: 'display:flex' }, icon('in')), number(e.ws.in), el('span', { className: 'dim', style: 'display:flex' }, icon('out')), number(e.ws.out)), e.size !== undefined && chosenText(size(e.size)), e.type && el('span', { className: 'cut', textContent: e.type.split(';')[0], title: e.type }), e.imported && el('span', { className: 'dim', textContent: 'Imported' })));
  drawBanner();
}
function drawBanner() {
  const e = entry, [name, color, text, action] = e.error && e.kind === 'http' ? ['alert', 'bad', e.blocked ? 'A rule ended this request.' : `The connection failed: ${e.error}`] : e.mocked ? ['mock', 'warn', 'Answered by a rule. The server was not contacted.', ['Open Rules', () => showTab('rules')]] : e.blocked ? ['pause', 'warn', 'A rule keeps this request without an answer.', ['Open Rules', () => showTab('rules')]]
    : e.edited ? ['edit', 'warn', 'A rule or a manual edit changed this request or its response.'] : [];
  banner.hidden = !text;
  if (text) banner.replaceChildren(...[el('span', { className: color, style: 'display:flex' }, icon(name)), text, action && el('button', { type: 'button', className: 'link', textContent: action[0], onclick: action[1] })].filter(Boolean));
}
function moreItems() {
  const e = entry, http = e.kind === 'http', viewer = currentViewer(), side = prefs.layout === 'side', maxed = work.classList.contains('max');
  return [http && !e.held && { label: 'Edit and resend in Send', icon: 'edit', key: 'E', run: () => editAndResend(e) }, http && { label: 'Mock response', icon: 'mock', run: () => blockRule('mock', e) }, http && { label: 'Rewrite', icon: 'rules', run: () => blockRule('transformResponse', e) }, http && { label: 'Pause matching requests', icon: 'pause', run: () => blockRule('breakBoth', e) }, http && '-',
    http && { label: 'Generate code…', icon: 'code', key: 'Ctrl+G', run: () => openGenerator(e) }, http && { label: 'Open in API Explorer', icon: 'tree', run: () => openEndpoint(e) }, http && { label: 'Response as a table', icon: 'split', disabled: !e.size, run: () => { remember({ body: 'Table' }); openTab('Response'); } }, http && { label: 'Query the response (JSONPath)', icon: 'search', disabled: !e.size, run: () => { remember({ body: 'Query' }); openTab('Response'); } }, { label: 'Note and tags…', icon: 'note', run: () => editNote(entry) }, { label: 'Keep this one beside', icon: 'split', run: () => openBeside(entry) }, { label: 'Open in a new window', icon: 'max', run: () => detach(entry) }, '-',
    ...(http ? Object.keys(SNIPPETS).map((name) => ({ label: `Copy as ${name}`, icon: 'code', run: () => copySnippet(name, e) })) : []), http && { label: 'Copy response body', icon: 'copy', disabled: !e.size, run: () => copyBody(e) }, http && '-',
    http && { label: 'Save response', icon: 'download', key: 'Ctrl+S', disabled: !e.size, run: () => saveResponse(e) }, http && { label: 'Save request body', icon: 'download', disabled: !e.requestSize, run: () => download(bodyPath(e.id, 'request'), 'request-body') }, e.kind !== 'tls' && { label: 'Export as HAR', icon: 'download', run: () => exportHar([e]) }, '-',
    viewer?.format === 'json' && { label: 'Expand all', icon: 'unfold', run: () => viewer.expandAll() }, viewer?.format === 'json' && { label: 'Collapse all', icon: 'fold', run: () => viewer.collapseAll() }, viewer?.format === 'json' && '-',
    http && !e.held && { label: 'Request and response side by side', checked: prefs.split, run: toggleSplit }, { label: side ? 'Move below the list' : 'Move beside the list', icon: side ? 'bottom' : 'side', run: toggleLayout }, { label: maxed ? 'Restore size' : 'Maximize inspector', icon: 'max', run: toggleMaximize }, '-',
    { label: e.pinned ? 'Unpin' : 'Pin', icon: 'pin', key: 'Ctrl+P', run: () => togglePin([entry]) }, !e.held && { label: 'Delete', icon: 'trash', key: 'Del', danger: true, run: () => deleteEntries([entry], () => 'Request deleted') }];
}
export const toggleSplit = () => { remember({ split: !prefs.split }); if (entry) drawPanes(); };
export const toggleLayout = () => { remember({ layout: prefs.layout === 'side' ? 'bottom' : 'side' }); applyLayout(); };
export const toggleMaximize = () => { if (entry && !prefs.solo) work.classList.toggle('max'); };
// A window or a second panel shows one request only, so there is nothing to go back to.
export function closeInspector() { if (document.body.classList.contains('alone')) return; work.classList.remove('max'); remember({ solo: true }); applyLayout(); onClose(); }
export function toggleInspector() { if (!prefs.solo) return closeInspector(); remember({ solo: false }); applyLayout(); }
export const focusInspector = () => { if (prefs.solo) toggleInspector(); panes.querySelector('.content')?.focus(); };

/* Tabs */
// Some servers send Protobuf without saying so. It is only offered there to someone who added .proto files.
const hasProtobuf = () => [full.request, full.response].some((m) => m && (isProtobuf(mimeOf(m)) || (m.binary && docs.protobuf?.files.length > 0 && ['', 'application/octet-stream'].includes(mimeOf(m)))));
const usual = () => entry.kind === 'http' && !entry.held;
const tabNames = () => entry.held && entry.kind === 'http' ? ['Edit', 'Headers'] : entry.kind === 'ws' ? ['Messages', 'Request', 'Headers'] : entry.kind === 'http' ? [...TABS, ...(full?.id === entry.id && graphQl(full) ? ['GraphQL'] : []), ...(full?.id === entry.id && /text\/event-stream/.test(entry.type ?? '') && full.response?.text ? ['Events'] : []), ...(full?.id === entry.id && hasProtobuf() ? ['Protobuf'] : [])] : ['Details'];
const activeTab = () => { const names = tabNames(), wanted = usual() ? prefs.tab : special; return names.includes(wanted) ? wanted : names[0]; };
export function openTab(name) {
  if (!entry || !tabNames().includes(name)) return;
  if (usual()) remember({ tab: name, split: false }); else special = name;
  drawPanes();
}
export const openTabAt = (n) => entry && openTab(tabNames()[n]);
const isSplit = () => prefs.split && usual() && ['Request', 'Response'].includes(activeTab());
function drawTabs() {
  const names = tabNames(), active = activeTab(), split = isSplit();
  tabBar.replaceChildren(...names.map((n) => el('button', { type: 'button', className: 'tab', role: 'tab', tabIndex: n === active ? 0 : -1, 'aria-selected': String(split ? n === 'Request' || n === 'Response' : n === active), onclick: () => openTab(n) }, n, n === 'Messages' && el('small', { textContent: full.messages?.length ?? 0 }))));
  tabBar.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    openTab(names.at((names.indexOf(active) + step) % names.length));
    tabBar.querySelector('[tabindex="0"]').focus();
  };
}
function drawPanes() {
  drawTabs();
  dropViewers();
  panes.replaceChildren(...(isSplit() ? ['Request', 'Response'] : [activeTab()]).map((name) => {
    const pane = el('div', { className: 'pane' });
    pane.append(...[PANES[name](pane)].flat(2).filter(Boolean));
    return pane;
  }));
}
const segments = (names, active, choose, cls = '') => el('div', { className: `segments ${cls}`, role: 'tablist' }, names.map(([name, count, off]) => el('button', { type: 'button', className: 'seg', role: 'tab', 'aria-selected': String(name === active), disabled: !!off, onclick: () => choose(name) }, name, count !== undefined && el('small', { textContent: ` ${count}` }))));

/* Bodies */
const mimeOf = (m) => String([m.headers['content-type'] ?? ''].flat()[0]).split(';')[0].trim().toLowerCase();
const modeOf = (mime, text) => /json/.test(mime) || /^\s*[[{]/.test(text) ? 'json' : /xml|html/.test(mime) ? 'xml' : 'text';
export function codeView(pane, bar, text, mode, copyText) {
  const viewer = new Viewer(text, mode), { strip, buttons } = viewerTools(viewer, { copyText, full: () => { pane.classList.toggle('full'); viewer.node.focus(); } });
  viewers.push(viewer);
  bar.append(el('div', { className: 'tools' }, buttons));
  return [bar, strip, viewer.node];
}
function hex(bytes) {
  const lines = [];
  for (let i = 0; i < Math.min(bytes.length, HEX_BYTES); i += 16) {
    const row = [...bytes.subarray(i, i + 16)];
    lines.push(`${i.toString(16).padStart(6, '0')}  ${row.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((b) => b > 31 && b < 127 ? String.fromCharCode(b) : '.').join('')}`);
  }
  return lines.join('\n') + (bytes.length > HEX_BYTES ? `\n… ${size(bytes.length - HEX_BYTES)} more, save the body to see all of it` : '');
}
// Loads what is not at hand yet and puts the view in its place, unless the user has moved on.
export function later(pane, bar, work) {
  const holder = say('clock', 'Loading…'), mine = version;
  work.then((parts) => { if (mine === version && holder.isConnected) holder.replaceWith(...parts.filter((p) => p !== bar)); }).catch((err) => { if (holder.isConnected) holder.replaceWith(say('alert', 'Could not load the body', err.message, btn('Try again', reload))); });
  return [bar, holder];
}
function bodyView(pane, bar, part, view) {
  const e = entry, m = full[part], mime = mimeOf(m), raw = () => bodyText(e, part, m);
  if (m.unavailable) return [bar, say('box', 'This body is not available', `${size(m.size)} were transferred, but the body was too large to keep or made room for newer traffic.`)];
  if (view === 'Preview') return [bar, preview(part, mime, m)];
  if (view === 'Table' || view === 'Query') { const make = (text) => [bar, view === 'Table' ? jsonTable(text) : jsonQuery(text)]; return m.large ? later(pane, bar, raw().then(make)) : make(m.text); }
  if (m.binary) return later(pane, bar, fetch(bodyPath(e.id, part)).then((r) => r.arrayBuffer()).then((data) => codeView(pane, bar, hex(new Uint8Array(data)), 'text')));
  const show = (text) => codeView(pane, bar, text, view === 'Raw' ? 'text' : modeOf(mime, text), view === 'Raw' ? () => text : undefined);
  return m.large ? later(pane, bar, raw().then(show)) : show(m.text);
}
const previewable = (mime) => IMAGES.includes(mime) || /html/.test(mime) || /^text\/|json|xml/.test(mime);
function preview(part, mime, m) {
  if (/html/.test(mime)) return el('iframe', { className: 'page-preview', sandbox: '', title: 'Page preview', src: `/api/preview?id=${encodeURIComponent(entry.id)}` });
  if (!IMAGES.includes(mime)) {
    const node = el('div', { className: 'content pad' }, el('bdi', { style: 'white-space:pre-wrap;overflow-wrap:anywhere' }));
    bodyText(entry, part, m).then((text) => { node.firstChild.textContent = text.slice(0, 200_000); }).catch((err) => { node.textContent = err.message; });
    return node;
  }
  const img = el('img', { alt: 'Image preview' }), info = el('p', { textContent: 'Loading…' });
  fetch(bodyPath(entry.id, part)).then((r) => r.arrayBuffer()).then((data) => {
    const src = URL.createObjectURL(new Blob([data], { type: mime }));
    img.onload = () => { info.textContent = `${img.naturalWidth} × ${img.naturalHeight}, ${mime}, ${size(m.size)}`; URL.revokeObjectURL(src); };
    img.onerror = () => { info.textContent = 'This image can’t be shown'; URL.revokeObjectURL(src); };
    img.src = src;
  }).catch((err) => { info.textContent = err.message; });
  return el('div', { className: 'content empty image-preview' }, img, info);
}

/* Response */
const JSON_VIEWS = ['Table', 'Query'];
function response(pane) {
  const e = entry, m = full.response;
  if (!m) return e.error || e.blocked ? say('alert', 'No response', e.error ?? 'A rule ended this request.', btn('Resend', () => resend(e))) : say('clock', 'Waiting for the response', `${e.host} has not answered yet.`);
  const mime = mimeOf(m), canPreview = m.binary ? IMAGES.includes(mime) : previewable(mime), isJson = !m.binary && (/json/.test(mime) || /^\s*[[{]/.test(m.text ?? ''));
  // Bytes have no formatted form, and an image is more useful than its bytes. SVG is an image in text, so its view is remembered apart from other text.
  const key = IMAGES.includes(mime) ? 'svg' : 'body', chosen = prefs[key];
  const view = m.binary ? (canPreview && !prefs.bytes ? 'Preview' : 'Raw') : (chosen === 'Preview' && !canPreview) || (JSON_VIEWS.includes(chosen) && !isJson) ? 'Pretty' : chosen;
  const bar = el('div', { className: 'sub' }, isSplit() && el('span', { className: 'who', textContent: 'Response' }), segments([['Pretty', undefined, m.binary], ['Raw'], ['Preview', undefined, !canPreview], ...(isJson ? JSON_VIEWS.map((v) => [v]) : [])], view, (name) => { remember(m.binary ? { bytes: name === 'Raw' } : { [key]: name }); drawPanes(); }));
  if (!m.size) return [bar, say('check', e.status === 204 ? 'No content' : 'Empty response', e.status === 204 ? 'The server answered without a body, as status 204 says.' : 'The server answered without a body.')];
  return bodyView(pane, bar, 'response', view);
}

/* Request */
const decode = (text) => { try { return decodeURIComponent(text.replaceAll('+', ' ')); } catch { return text; } };
// Split by hand: repeated names, order and the original encoding all matter here.
const formPairs = (text) => text.split('&').filter(Boolean).map((p) => { const at = p.indexOf('='), pair = at < 0 ? [p, ''] : [p.slice(0, at), p.slice(at + 1)]; return prefs.encoded ? pair : pair.map(decode); });
function multipart(text, type) {
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  return !boundary ? [] : text.split(`--${boundary}`).slice(1, -1).map((part) => {
    const at = part.indexOf('\r\n\r\n'), top = part.slice(0, at), body = part.slice(at + 4).replace(/\r\n$/, ''), file = /filename="([^"]*)"/i.exec(top)?.[1];
    return [/name="([^"]*)"/i.exec(top)?.[1] ?? '', file === undefined ? body : `${file} (${size(new Blob([body]).size)})`];
  });
}
const rawRequest = (body) => { const url = URL.parse(entry.url); return `${entry.method} ${url ? url.pathname + url.search : entry.url} ${entry.protocol ?? 'HTTP/1.1'}\r\n${pairs(full.request).map((h) => h.join(': ')).join('\r\n')}\r\n\r\n${body}`; };
function request(pane) {
  const m = full.request, type = String([m.headers['content-type'] ?? ''].flat()[0]), query = formPairs((URL.parse(entry.url)?.search ?? '').slice(1)), jar = cookiesOf(m, 'cookie'), readable = m.size > 0 && !m.binary && !m.large && !m.unavailable;
  const form = !readable ? [] : /x-www-form-urlencoded/.test(type) ? formPairs(m.text) : /multipart\/form-data/.test(type) ? multipart(m.text, type) : [];
  const names = [['Body', undefined, !m.size], ['Params', query.length, !query.length], form.length && ['Form', form.length], ['Cookies', jar.length, !jar.length], ['Raw']].filter(Boolean), open = names.filter(([, , off]) => !off).map(([n]) => n);
  const at = open.includes(prefs.part) ? prefs.part : m.size ? 'Body' : query.length ? 'Params' : 'Raw';
  const bar = el('div', { className: 'sub' }, isSplit() && el('span', { className: 'who', textContent: 'Request' }), segments(names, at, (name) => { remember({ part: name }); drawPanes(); }, 'tight'));
  const table = (list, options) => keyValues(list, bar, options), encoding = () => btn(prefs.encoded ? 'Encoded' : 'Decoded', () => { remember({ encoded: !prefs.encoded }); drawPanes(); }, { className: 'btn ghost small', 'data-tip': 'Switch between decoded and encoded values' });
  if (at === 'Params') return [bar, table(query, { extra: encoding() })];
  if (at === 'Form') return [bar, table(form, { extra: /urlencoded/.test(type) && encoding() })];
  if (at === 'Cookies') return [bar, table(jar, { secret: true })];
  if (at === 'Raw') return m.binary || m.unavailable ? codeView(pane, bar, rawRequest(m.binary ? `[binary, ${size(m.size)}]` : '[body not kept]'), 'text') : m.large ? later(pane, bar, bodyText(entry, 'request', m).then((text) => codeView(pane, bar, rawRequest(text), 'text'))) : codeView(pane, bar, rawRequest(m.text ?? ''), 'text');
  return bodyView(pane, bar, 'request', IMAGES.includes(mimeOf(m)) && m.binary ? 'Preview' : 'Pretty');
}
const cookie = (text) => { const at = text.indexOf('='); return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)]; };
const cookiesOf = (m, name) => m ? pairs(m).filter(([k]) => k.toLowerCase() === name).flatMap(([, v]) => name === 'cookie' ? v.split(/;\s*/) : [v]).filter(Boolean).map(cookie) : [];

/* Headers */
function headers() {
  const e = entry, general = [['Request URL', e.url], ['Request method', e.method], ['Status', e.status ? `${e.status} ${e.statusText ?? ''}`.trim() : statusOf(e)[0]], ['Protocol', e.protocol], ['Source', e.from], ['Started', new Date(e.startedAt).toLocaleString('en-GB')], ['Request size', size(e.requestSize)], ['Response size', size(e.size)]].filter(([, v]) => v);
  return headerSections([['General', general], ['Request headers', full.request && pairs(full.request)], ['Response headers', full.response && pairs(full.response)], ['Request cookies', cookiesOf(full.request, 'cookie'), true], ['Response cookies', cookiesOf(full.response, 'set-cookie'), true]].filter(([, list]) => list));
}

/* TLS failures and hosts that stay encrypted */
const note = (cls, name, title, text, ...actions) => el('div', { className: `note ${cls}` }, el('h2', {}, icon(name), title), text && el('p', { textContent: text }), actions.length > 0 && el('div', { className: 'bar' }, actions));
const facts = (list) => el('dl', { className: 'facts' }, Object.entries(list).filter(([, v]) => v !== undefined && v !== '').flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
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
function details() {
  const e = entry, reason = TLS_ERRORS[e.error] ?? 'TLS handshake failed';
  const about = e.kind === 'tunnel' ? note('', 'lock', 'Left encrypted', 'This host is on your list of hosts to leave encrypted, so its content isn’t available.', btn('Open Settings', () => showTab('settings')))
    : [note('badline', 'alert', e.count > 1 ? `${reason}, ${e.count} times` : reason, 'This traffic can’t be read. If the certificate isn’t installed on the device, install it from Sources, then force stop and reopen the app. If it is installed, the app probably uses certificate pinning: leave the host encrypted so the app keeps working.',
      e.host.includes('.') && btn('Leave this host encrypted', () => passHostThrough(new URL(e.url).hostname), { className: 'btn primary' }), btn('Check sources', () => showTab('sources')), btn('Hide TLS failures', () => { setTls('hide'); toast('Hidden. Right-click a column title to bring them back.', { ms: 4000 }); })),
    el('details', { className: 'help' }, el('summary', { textContent: 'Is it your own app?' }), el('p', { textContent: 'Let debug builds trust certificates you install, and set it in the manifest with android:networkSecurityConfig="@xml/network_security_config". If you use an OkHttp CertificatePinner or your own TrustManager, turn it off in debug builds only.' }), el('pre', { className: 'mono', textContent: DEBUG_CONFIG }), btn([icon('copy'), 'Copy'], () => copy(DEBUG_CONFIG)))];
  return el('div', { className: 'content', tabIndex: 0 }, el('div', { className: 'pad', style: 'padding-top:18px' }, about, facts({ Host: e.host, Source: e.from, Started: new Date(e.startedAt).toLocaleString('en-GB'), Duration: time(e.duration) })));
}

/* Paused messages */
function editor() {
  const e = entry, isRequest = e.held === 'request', m = isRequest ? full.request : full.response;
  if (!m) return say('clock', 'Loading…');
  const readable = !m.binary && !m.large && !m.unavailable, method = line(e.method), url = line(e.url), status = line(e.status, { type: 'number', min: 200, max: 599 }), heads = area(headersToText(m.headers), 8), body = area(readable ? pretty(m.text ?? '') : '', 14);
  const original = { method: method.value, url: url.value, status: status.value, headers: heads.value, body: body.value };
  // Only changed fields are sent, so an untouched body is forwarded byte for byte.
  const collect = () => {
    const edit = {};
    if (isRequest && method.value !== original.method) edit.method = method.value.trim().toUpperCase();
    if (isRequest && url.value !== original.url) edit.url = new URL(url.value).href;
    if (!isRequest && status.value !== original.status) edit.status = Number(status.value);
    if (heads.value !== original.headers) edit.headers = textToHeaders(heads.value);
    if (body.value !== original.body) edit.body = body.value;
    return edit;
  };
  const resume = async (edit) => { if (!(await call('POST', 'resume', { id: e.id, edit })).ok) throw new Error('This message is no longer waiting'); };
  return [el('div', { className: 'content', tabIndex: 0 }, el('div', { className: 'pad', style: 'padding-top:16px' }, note('warnline', 'pause', isRequest ? 'Request paused before it reaches the server' : 'Response paused before it reaches the app', 'Change anything below, then continue. The app gives up after its own timeout.'),
    el('div', { className: 'form' }, isRequest ? el('div', { className: 'pair' }, field('Method', method), field('URL', url)) : field('Status code', status), field('Headers', heads), field(readable ? 'Body' : 'This body can’t be edited here. Leave empty to forward it unchanged.', body)))),
  el('div', { className: 'sub foot' }, btn([icon('play'), 'Continue'], () => resume(collect()), { className: 'btn primary' }), btn('Continue unchanged', () => resume({})), el('span', { className: 'grow' }), btn('Close connection', () => resume({ close: true }), { className: 'btn ghost danger' }))];
}
function heldMessage(m) {
  const text = area(pretty(m.text), 6), original = text.value;
  const resume = async (edit) => { if (!(await call('POST', 'message', { id: m.id, edit })).ok) throw new Error('This message is no longer waiting'); };
  return el('div', { className: 'note warnline' }, el('h2', {}, icon('pause'), m.fromClient ? 'Message to the server, paused' : 'Message to the app, paused'), text,
    el('div', { className: 'bar' }, btn([icon('play'), 'Continue'], () => resume(text.value === original ? {} : { text: text.value }), { className: 'btn primary' }), btn('Drop', () => resume({ drop: true }))));
}

/* WebSocket messages, newest first */
function messages() {
  const held = el('div', { className: 'heldlist' }), below = el('div', { className: 'pane below', hidden: true });
  const show = (m, text, extra) => { const keep = live; below.hidden = false; dropViewers(); live = keep; below.replaceChildren(...codeView(below, el('div', { className: 'sub' }, el('span', { className: 'who', textContent: m.fromClient ? 'To server' : 'To app' }), el('span', { className: 'dim small', textContent: `${clock(m.at)}, ${size(m.size ?? new Blob([m.text]).size)}` }), extra), text, m.bytes === undefined ? modeOf('', text) : 'text', () => text)); };
  const view = messageView({ entry: () => entry, all: () => full.messages ?? [], show, actions: [{ label: 'Pause on messages', icon: 'pause', run: () => blockRule('wsBreak', entry) }, { label: 'Rewrite messages', icon: 'rules', run: () => blockRule('wsRewrite', entry) }] });
  const update = () => { const counter = tabBar.querySelector('small'); view.update(); if (counter) counter.textContent = full.messages?.length ?? 0; };
  held.append(...(full.messages ?? []).filter((m) => m.held).map(heldMessage));
  requestAnimationFrame(() => { view.update(true); new ResizeObserver(view.draw).observe(view.list); });
  live = update;
  return [view.head, held, view.list, below];
}
/* GraphQL and event streams, shown when a request is one */
function graphql(pane) {
  const box = el('div', { className: 'content gql' });
  box.append(...graphQl(full).map((o) => el('section', {}, el('h2', {}, el('span', { className: 'tag', textContent: o.kind }), ` ${o.name}`), o.errors.length > 0 && el('div', { className: 'bad' }, o.errors.map((e) => el('p', { textContent: `${e.message ?? 'Error'}${e.path ? ` at ${e.path.join('.')}` : ''}` }))), [['Query', o.query && formatGraphQl(o.query)], ['Variables', o.variables && JSON.stringify(o.variables, null, 2)], ['Data', o.data === undefined ? undefined : JSON.stringify(o.data, null, 2)]].filter(([, t]) => t).map(([t, text]) => el('div', {}, el('div', { className: 'bar' }, el('h3', { className: 'grow', textContent: t }), iconBtn('copy', `Copy ${t.toLowerCase()}`, () => copy(text, `${t} copied`))), el('pre', { className: 'mono', textContent: text.slice(0, 100_000) }))))));
  return [box];
}
function events() {
  const all = parseEvents(full.response.text), out = el('div', { className: 'content results' }), draw = (q = '') => { const found = all.filter((e) => `${e.event} ${e.id} ${e.data}`.toLowerCase().includes(q.toLowerCase())); out.replaceChildren(...found.slice(0, 500).map((e) => el('div', { className: 'result' }, el('span', { className: 'dim small', textContent: `${e.n} · ` }), el('b', { textContent: e.event }), e.id && el('span', { className: 'dim small', textContent: ` · id ${e.id}` }), e.retry !== undefined && el('span', { className: 'dim small', textContent: ` · retry ${e.retry} ms` }), el('pre', { className: 'mono', dir: 'auto', textContent: pretty(e.data) }), iconBtn('copy', 'Copy data', () => copy(e.data, 'Data copied')))), ...found.length > 500 ? [el('p', { className: 'dim', textContent: `The first 500 of ${found.length} are shown` })] : []); };
  draw();
  return [el('div', { className: 'sub' }, el('input', { className: 'field', placeholder: 'Search events', 'aria-label': 'Search events', oninput: (e) => draw(e.target.value) }), el('span', { className: 'dim small', textContent: `${all.length} events. A stream is shown once it has ended.` }), el('div', { className: 'tools' }, iconBtn('download', 'Save as JSON', () => saveFile('events.json', JSON.stringify(all, null, 2))))), out];
}
const PANES = { Response: response, Request: request, Headers: headers, Timing: () => timing(entry, full.phases), Details: details, Edit: editor, Messages: messages, GraphQL: graphql, Events: events, Protobuf: (pane) => protobufPane(pane, entry) };

/* Panel layout */
const work = $('traffic'), divider = document.querySelector('.divider'), SPLIT = [22, 78], EVEN = { x: 53.7, y: 50 };
const axis = () => prefs.layout === 'side' ? 'x' : 'y';
export function applyLayout() {
  const { x, y } = store.get('split', {});
  work.classList.toggle('bottom', prefs.layout === 'bottom');
  work.classList.toggle('solo', prefs.solo);
  divider.setAttribute('aria-orientation', prefs.layout === 'side' ? 'vertical' : 'horizontal');
  for (const [name, value] of [['--split', x], ['--split-y', y]]) if (value) work.style.setProperty(name, `${value}%`); else work.style.removeProperty(name);
}
function setSplit(value) { store.set('split', { ...store.get('split', {}), [axis()]: value && Math.min(SPLIT[1], Math.max(SPLIT[0], value)) }); applyLayout(); }
export function resetPanels() {
  store.set('split', undefined);
  remember({ layout: 'side', solo: false, split: false });
  work.classList.remove('max');
  applyLayout();
  if (entry) drawPanes();
}
export function initInspector(options) {
  ({ onClose, onContent } = options);
  drag(divider, (e) => { const box = work.getBoundingClientRect(); setSplit(axis() === 'x' ? (e.clientX - box.left) / box.width * 100 : (e.clientY - box.top) / box.height * 100); });
  divider.ondblclick = () => setSplit();
  divider.onkeydown = (e) => {
    const step = { ArrowLeft: -3, ArrowUp: -3, ArrowRight: 3, ArrowDown: 3 }[e.key];
    if (step) { e.preventDefault(); setSplit((store.get('split', {})[axis()] ?? EVEN[axis()]) + step); }
  };
  $('inspector').append(own);
  new ResizeObserver(([x]) => $('inspector').classList.toggle('stack', x.contentRect.width < BESIDE_FROM)).observe($('inspector'));
  inspect();
}
