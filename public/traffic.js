import { $, btn, clock, copy, el, icon, iconBtn, menu, popup, size, time, toast } from './ui.js';
import { call, download, pickJson, prefs, remember } from './lib.js';
import { describe, isError, METHOD_COLOR, SLOW, sourceName, statusBadge, STATUSES, TLS_ERRORS, TYPES } from './entry.js';
import { Grid } from './grid.js';
import { applyLayout, closeInspector, current, focusInspector, initInspector, inspect, redraw, resetPanels } from './inspector.js';
import { blockRule, copySnippet, editAndResend, resend } from './actions.js';

const entries = new Map(), hidden = new Set(), openGroups = new Set();
const filters = { source: new Set(), method: new Set(), status: new Set(), type: new Set() };
const FILTER_LABEL = { source: 'Source', method: 'Method', status: 'Status', type: 'Type' };
let recording = true, connected = false, unseen = 0, queued, onCounts, openSources;

/* Columns */
const cell = (cls, ...c) => el('div', { className: `td ${cls}`, role: 'gridcell' }, c);
const tag = (text) => el('span', { className: 'tag', textContent: text });
const COLUMNS = [
  { id: 'method', label: 'Method', width: 72, fixed: true, sort: (e) => e.method, cell: (e) => cell(`method ${METHOD_COLOR[e.method] ?? 'dim'}`, e.kind === 'ws' ? 'WS' : e.method) },
  { id: 'status', label: 'Status', width: 80, fixed: true, sort: (e) => e.status ?? 0, cell: (e) => cell('', statusBadge(e)) },
  { id: 'host', label: 'Host', width: 160, sort: (e) => e.host, cell: (e) => Object.assign(cell('dim', e.host), { title: e.host }) },
  { id: 'path', label: 'Path', fixed: true, sort: (e) => e.path, cell(e, grid) {
    const pin = e.pinned && icon('pin');
    if (pin) pin.classList.add('pin');
    const text = e.kind === 'tls' ? TLS_ERRORS[e.error] ?? 'TLS handshake failed' : e.kind === 'tunnel' ? 'Left encrypted' : e.path;
    return Object.assign(cell('path', e.count > 1 && el('button', { type: 'button', className: 'fold', tabIndex: -1, 'aria-label': 'Show each failure' }, icon(openGroups.has(e.key) ? 'down' : 'right')), pin,
      grid.hostInPath && el('span', { className: 'dim', textContent: e.host }), e.count > 1 && tag(`${e.count}×`), text, e.mocked ? tag('Mocked') : e.edited && tag('Edited')), { title: e.url });
  } },
  { id: 'app', label: 'Source', width: 150, off: true, sort: (e) => e.from, cell: (e) => Object.assign(cell('dim', e.from), { title: e.from }) },
  { id: 'duration', label: 'Duration', width: 84, num: true, sort: (e) => e.duration ?? -1, cell(e) {
    const slow = e.kind === 'http' && e.duration > SLOW;
    return Object.assign(cell(`num ${slow ? 'slow' : ''}`, slow && icon('clock'), time(e.duration)), slow ? { title: 'Slower than 1 second' } : {});
  } },
  { id: 'size', label: 'Size', width: 76, num: true, sort: (e) => e.size ?? -1, cell: (e) => cell('num', size(e.size)) },
  { id: 'time', label: 'Time', width: 76, num: true, sort: (e) => e.startedAt, cell: (e) => cell('num', clock(e.startedAt)) },
];

/* Filtering, grouping and sorting */
const search = el('input', { type: 'text', className: 'field', placeholder: 'Filter by URL, for example: api v3 -errors', 'aria-label': 'Filter by URL', spellcheck: false, autocomplete: 'off' });
const inStatus = (e, set) => set.has(e.group) || (set.has('Modified') && (e.mocked || e.edited || e.blocked)) || (set.has('Pinned') && e.pinned);
function matcher() {
  const words = search.value.toLowerCase().split(/\s+/).filter((w) => w && w !== '-');
  return (e) => !hidden.has(e.id) && words.every((w) => w[0] === '-' ? !e.text.includes(w.slice(1)) : e.text.includes(w)) && (!filters.source.size || filters.source.has(e.from)) &&
    (!filters.method.size || filters.method.has(e.kind === 'ws' ? 'WS' : e.method)) && (!filters.status.size || inStatus(e, filters.status)) && (!filters.type.size || filters.type.has(e.category));
}
function rows() {
  const found = [...entries.values()].filter(matcher()), { id, down } = grid.sort, key = COLUMNS.find((c) => c.id === id).sort;
  let list = found;
  if (prefs.tls !== 'all') {
    list = found.filter((e) => e.kind !== 'tls');
    if (prefs.tls === 'group') {
      for (const [name, items] of Map.groupBy(found.filter((e) => e.kind === 'tls'), (e) => `${e.host} ${e.error} ${e.from}`)) {
        const last = items.at(-1);
        list.push(items.length === 1 ? last : { ...last, id: `group ${name}`, last: last.id, key: name, count: items.length, items });
      }
    }
  }
  list.sort((a, b) => {
    const x = key(a), y = key(b), order = x < y ? -1 : x > y ? 1 : a.startedAt - b.startedAt;
    return down ? -order : order;
  });
  if (openGroups.size) list = list.flatMap((e) => openGroups.has(e.key) ? [e, ...e.items.toReversed().map((c) => ({ ...c, child: true }))] : [e]);
  return [list, found.length];
}
// Many changes can arrive within one frame; the list is worked out once for all of them.
export function refresh() {
  queued ??= requestAnimationFrame(() => {
    queued = undefined;
    const [list, shown] = rows();
    grid.set(list);
    drawEmpty(list.length);
    drawChips();
    counts = { total: entries.size - hidden.size, shown, errors: [...entries.values()].filter((e) => isError(e) && !hidden.has(e.id)).length };
    report();
  });
}
let counts = { total: 0, shown: 0, errors: 0 };
const report = () => onCounts({ ...counts, selected: [...grid.selected].filter((id) => grid.index.has(id)).length, recording });

const grid = new Grid({
  columns: COLUMNS,
  onSelect(e) { inspect(e.last ? { ...entries.get(e.last), count: e.count } : entries.get(e.id)); report(); },
  onOpen: () => focusInspector(),
  onContext: (at) => menu(contextItems(), at),
  onToggle(e) { if (!openGroups.delete(e.key)) openGroups.add(e.key); refresh(); },
});
grid.onSort = refresh;
export const focusList = () => grid.scroll.focus();

const jump = el('button', { type: 'button', className: 'btn primary jump', 'aria-label': 'Show new requests', hidden: true, onclick() { grid.scroll.scrollTop = 0; } });
const none = el('div', { className: 'empty', hidden: true });
grid.scroll.addEventListener('scroll', () => { if (grid.scroll.scrollTop < 5 && unseen) { unseen = 0; jump.hidden = true; } }, { passive: true });
function drawEmpty(count) {
  none.hidden = count > 0;
  if (count) return;
  const total = entries.size - hidden.size, primary = { className: 'btn primary' };
  none.replaceChildren(...(!connected ? [icon('clock'), el('strong', { textContent: 'Connecting to NetScope…' })] : total ? [icon('search'), el('strong', { textContent: 'No matching requests' }), el('p', { textContent: `${total.toLocaleString('en')} requests are hidden by the current filters.` }), btn('Clear all filters', clearFilters)]
    : recording ? [icon('activity'), el('strong', { textContent: 'Waiting for traffic' }), el('p', { textContent: 'Open a browser or terminal from Sources, or connect a device. Requests appear here as they happen.' }), btn('Choose a source', () => openSources(), primary)]
      : [icon('pause'), el('strong', { textContent: 'Recording is paused' }), el('p', { textContent: 'New requests are not kept until you resume.' }), btn('Resume recording', toggleRecording, primary)]));
}

/* Actions on requests */
export function picked() {
  return [...grid.selected].flatMap((id) => grid.items[grid.index.get(id)]?.items?.map((e) => e.id) ?? [id]).map((id) => entries.get(id)).filter(Boolean);
}
// The server is only told once Undo is gone, so nothing ever has to be restored.
export function deleteEntries(list, text) {
  const ids = list.filter((e) => !e.pinned && !e.held).map((e) => e.id);
  if (!ids.length) return toast(list.length ? 'Pinned and paused requests are kept' : 'Nothing to delete');
  for (const id of ids) hidden.add(id);
  if (current() && hidden.has(current().id)) inspect();
  refresh();
  toast(text(ids.length), {
    undo() { for (const id of ids) hidden.delete(id); refresh(); },
    later: () => call('POST', 'remove', { ids }).catch((e) => { for (const id of ids) hidden.delete(id); refresh(); toast(e.message, { bad: true }); }),
  });
}
export async function togglePin(list) {
  const pinned = !list.every((e) => e.pinned);
  await Promise.all(list.map((e) => call('POST', 'pin', { id: e.id, pinned })));
  toast(pinned ? 'Pinned. Clear will keep it.' : 'Unpinned');
}
export const copyUrls = (list) => copy(list.map((e) => e.url).join('\n'), list.length > 1 ? `${list.length} URLs copied` : 'URL copied');
function contextItems() {
  const list = picked(), e = list[0], many = list.length > 1, http = !many && e.kind === 'http' && !e.held;
  const search_ = (text) => () => { search.value = text; refresh(); };
  return [{ label: many ? `Copy ${list.length} URLs` : 'Copy URL', icon: 'copy', key: 'Ctrl+C', run: () => copyUrls(list) }, http && { label: 'Copy as cURL', icon: 'code', run: () => copySnippet('cURL', e) },
    http && { label: 'Resend', icon: 'resend', key: 'R', run: () => resend(e) }, http && { label: 'Edit and resend', icon: 'edit', key: 'E', run: () => editAndResend(e) }, '-',
    http && { label: 'Mock response', icon: 'mock', run: () => blockRule('mock', e) }, http && { label: 'Rewrite', icon: 'rules', run: () => blockRule('transformResponse', e) }, http && { label: 'Pause on this URL', icon: 'pause', run: () => blockRule('breakBoth', e) }, http && '-',
    { label: 'Show only this host', icon: 'filter', run: search_(e.host) }, { label: 'Hide this host', icon: 'x', run: search_(`${search.value} -${e.host}`.trim()) }, '-',
    { label: list.every((x) => x.pinned) ? 'Unpin' : 'Pin', icon: 'pin', key: 'P', run: () => togglePin(list) },
    { label: many ? `Delete ${list.length} requests` : 'Delete', icon: 'trash', key: 'Del', danger: true, run: () => deleteEntries(list, (n) => `${n} deleted`) }];
}

/* Toolbar */
export const toggleRecording = () => call('POST', 'pause', { paused: recording });
const recordButton = btn(el('span', { className: 'label' }), toggleRecording, { className: 'btn ghost rec' });
export function setPaused(paused) {
  recording = !paused;
  recordButton.classList.toggle('paused', paused);
  recordButton.firstChild.textContent = paused ? 'Paused' : 'Recording';
  recordButton.dataset.tip = paused ? 'Resume recording' : 'Pause recording';
  recordButton.setAttribute('aria-label', recordButton.dataset.tip);
  refresh();
}
export function setConnected(on) { connected = on; refresh(); }
export function clearFilters() {
  for (const set of Object.values(filters)) set.clear();
  search.value = '';
  refresh();
}
export function showErrors() {
  clearFilters();
  for (const status of ['4xx', '5xx', 'Failed']) filters.status.add(status);
  refresh();
}
export function focusSearch() { search.focus(); search.select(); }
search.oninput = refresh;
search.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); focusList(); if (!grid.index.has(grid.cursor) && grid.items[0]) grid.select(grid.items[0].id); }
  if (e.key === 'Escape') { search.value = ''; refresh(); }
};
const clearSearch = iconBtn('x', 'Clear', () => { search.value = ''; refresh(); search.focus(); });
const chipBox = el('div', { className: 'chips', hidden: true });
const filterButton = btn([icon('filter'), el('span', { className: 'label', textContent: 'Filters' })], openFilters, { className: 'btn ghost', 'data-tip': 'Source, method, status and type', 'aria-label': 'Filters' });
function openFilters() {
  const all = [...entries.values()].filter((e) => !hidden.has(e.id)), named = (list) => list.map((v) => [v, v]);
  const group = (name, values, matches, cls = '') => {
    const shown = values.map(([value, label]) => [value, label, all.filter((e) => matches(e, value)).length]).filter(([value, , n]) => n || filters[name].has(value));
    return el('div', { className: cls, role: 'group', 'aria-label': FILTER_LABEL[name] }, el('h2', { textContent: FILTER_LABEL[name] }), shown.map(([value, label, n]) => el('label', { title: label }, el('input', { type: 'checkbox', checked: filters[name].has(value),
      onchange(e) { if (e.target.checked) filters[name].add(value); else filters[name].delete(value); refresh(); } }), el('span', { className: 'cut', textContent: label }), el('span', { className: 'n dim', textContent: n }))));
  };
  const methods = [...new Set(all.map((e) => e.kind === 'ws' ? 'WS' : e.method))].sort();
  popup(el('div', { className: 'menu filters', role: 'dialog', 'aria-label': 'Filters' }, all.length ? el('div', { className: 'cols' },
    group('source', named([...new Set(all.map(sourceName))].sort()), (e, v) => e.from === v, 'src'), group('method', named(methods), (e, v) => (e.kind === 'ws' ? 'WS' : e.method) === v),
    group('status', named(STATUSES), (e, v) => inStatus(e, new Set([v]))), group('type', Object.entries(TYPES), (e, v) => e.category === v, 'wide')) : el('p', { className: 'dim', textContent: 'Filters appear once there is traffic.' })), undefined, filterButton);
}
function drawChips() {
  const all = Object.entries(filters).flatMap(([name, set]) => [...set].map((value) => [name, value]));
  chipBox.hidden = !all.length;
  clearSearch.hidden = !search.value;
  chipBox.replaceChildren(...all.map(([name, value]) => el('span', { className: 'chip' }, `${FILTER_LABEL[name]}: ${name === 'type' ? TYPES[value] : value}`,
    el('button', { type: 'button', 'aria-label': `Remove ${FILTER_LABEL[name]}: ${value}`, onclick() { filters[name].delete(value); refresh(); } }, icon('x')))), el('button', { type: 'button', className: 'link', textContent: 'Clear all', onclick: clearFilters }));
  filterButton.querySelector('.n')?.remove();
  if (all.length) filterButton.append(el('span', { className: 'n', textContent: all.length }));
}
export function setTls(mode) { remember({ tls: mode }); refresh(); }
const viewButton = iconBtn('view', 'View options', () => menu([{ title: 'Row height' }, ...['Compact', 'Comfortable'].map((label) => ({ label, checked: grid.prefs.density === label.toLowerCase(), run: () => grid.save({ density: label.toLowerCase() }) })), '-', ...grid.columnItems(), '-',
  { title: 'Repeated TLS failures' }, ...[['group', 'Group by host'], ['all', 'Show each one'], ['hide', 'Hide']].map(([mode, label]) => ({ label, checked: prefs.tls === mode, run: () => setTls(mode) })), '-',
  { label: 'Reset layout', icon: 'resend', run() { grid.reset(); resetPanels(); toast('Layout reset'); } }], undefined, viewButton));

/* Live updates */
const sameContent = (a, b) => ['held', 'status', 'duration', 'size', 'error', 'blocked', 'url', 'method'].every((k) => a[k] === b[k]);
export function update(e) {
  const before = entries.get(e.id);
  entries.set(e.id, describe(e));
  if (!before && grid.scroll.scrollTop > 4) { unseen++; jump.hidden = false; jump.replaceChildren(icon('up'), `${unseen.toLocaleString('en')} new`); }
  if (e.held && !before?.held) toast(e.kind === 'ws' ? 'A WebSocket message is paused' : 'A request is paused and waiting for you');
  if (current()?.id === e.id) redraw(e, !!before && sameContent(before, e));
  refresh();
}
export function remove(id) {
  entries.delete(id);
  hidden.delete(id);
  grid.selected.delete(id);
  if (current()?.id === id) inspect();
  refresh();
}
export function reset(list) {
  entries.clear();
  for (const e of list) entries.set(e.id, describe(e));
  for (const id of hidden) if (!entries.has(id)) hidden.delete(id);
  if (current() && !entries.has(current().id)) inspect();
  refresh();
}

export function initTraffic({ counts: report_, sources }) {
  onCounts = report_;
  openSources = sources;
  grid.node.append(jump, none);
  const group = (...items) => [el('span', { className: 'sep' }), items];
  $('requests').append(el('div', { className: 'toolbar', role: 'toolbar', 'aria-label': 'Traffic' }, recordButton,
    el('div', { className: 'search' }, icon('search'), search, el('div', { className: 'end' }, clearSearch, el('kbd', { textContent: 'Ctrl F' }))), filterButton, viewButton,
    group(iconBtn('upload', 'Import HAR', () => pickJson('.har,application/json', async (har) => {
      const { added, total } = await call('POST', 'import', har), many = added === 1 ? 'request' : 'requests';
      toast(added === total ? `Imported ${added} ${many}` : `Imported the newest ${added} of ${total} ${many}`);
    })), iconBtn('download', 'Export HAR (contains login tokens)', () => { download('/api/har'); toast('The HAR file contains login tokens. Share it with care.', { ms: 5000 }); })),
    group(iconBtn('trash', 'Clear all except pinned', () => deleteEntries([...entries.values()].filter((e) => !hidden.has(e.id)), (n) => `${n.toLocaleString('en')} ${n === 1 ? 'request' : 'requests'} cleared`), { className: 'danger' }))), chipBox, grid.node);
  initInspector({ onClose: focusList });
  applyLayout();
  setPaused(false);
}
export { closeInspector };
