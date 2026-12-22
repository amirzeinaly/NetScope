import { $, btn, clock, closeMenu, copy, el, icon, iconBtn, menu, number, popup, size, time, toast } from './ui.js';
import { call, download, pickJson, prefs, remember, saveFile } from './lib.js';
import { describe, METHOD_COLOR, SLOW, statusOf, STATUSES, TLS_ERRORS, TYPES, VERY_SLOW } from './entry.js';
import { parseQuery } from './query.js';
import { Grid } from './grid.js';
import { applyLayout, current, focusInspector, initInspector, inspect, redraw, resetPanels } from './inspector.js';
import { blockRule, copyBody, copyHeaders, copySnippet, editAndResend, resend } from './actions.js';

const entries = new Map(), hidden = new Set(), openGroups = new Set();
const filters = { source: new Set(), method: new Set(), status: new Set(), host: new Set(), type: new Set(), protocol: new Set(), duration: new Set(), size: new Set(), flag: new Set() };
const LABEL = { source: 'Source', method: 'Method', status: 'Status', host: 'Host', type: 'Type', protocol: 'Protocol', duration: 'Duration', size: 'Size', flag: '' };
const DURATIONS = { 'under 100 ms': (d) => d < 100, '100 ms to 1 s': (d) => d >= 100 && d < 1000, '1 to 10 s': (d) => d >= 1000 && d < 10_000, 'over 10 s': (d) => d >= 10_000 };
const SIZES = { 'under 10 KB': (s) => s < 10_240, '10 to 100 KB': (s) => s >= 10_240 && s < 102_400, '100 KB to 1 MB': (s) => s >= 102_400 && s < 1_048_576, 'over 1 MB': (s) => s >= 1_048_576 };
const FLAGS = { failed: ['Failed', (e) => e.failed], tls: ['TLS errors', (e) => e.kind === 'tls'], mocked: ['Mocked', (e) => e.mocked], edited: ['Edited', (e) => e.edited], pinned: ['Pinned', (e) => e.pinned] };
// Kept between runs. Hosts and sources come from the traffic, so they are not.
const KEPT = ['method', 'status', 'type', 'protocol', 'duration', 'size', 'flag'];
const QUICK = {
  all: ['All', () => true], fetch: ['Fetch/XHR', (e) => e.fetch, 'Requests made by code: marked by the browser, or answered with JSON or XML'], js: ['JS', (e) => e.category === 'js'], css: ['CSS', (e) => e.category === 'css'], image: ['Images', (e) => e.category === 'image'], errors: ['Errors', (e) => e.failed],
  html: ['HTML', (e) => e.category === 'html'], json: ['JSON', (e) => e.category === 'json'], xml: ['XML', (e) => e.category === 'xml'], font: ['Fonts', (e) => e.category === 'font'], media: ['Media', (e) => e.category === 'media'], ws: ['WebSocket', (e) => e.kind === 'ws'], redirect: ['Redirects', (e) => e.redirect], tls: ['TLS', (e) => e.category === 'tls'], other: ['Other', (e) => e.category === 'other' || e.category === 'text'],
};
const MAIN_QUICK = ['all', 'fetch', 'js', 'css', 'image', 'errors'], SEARCH_MS = 120, REMOTE_MS = 600, REST = 4, MAX_HOSTS = 40;
let recording = true, connected = false, arrived = 0, report, showSources, sourcesChanged;

/* Columns */
const cell = (cls, ...c) => el('div', { className: `td ${cls}`, role: 'gridcell' }, c);
const titled = (cls, text) => Object.assign(cell(cls, text), { title: text });
const speed = (e) => e.kind !== 'http' || !(e.duration >= SLOW) ? '' : e.duration >= VERY_SLOW ? 'bad' : 'warn';
const FULL_BAR = 1500, TRACK_FROM = 150;
function timeCell(e) {
  if (e.duration === undefined) return cell('time', el('span', { className: 'muted', textContent: '–' }));
  const bar = el('i');
  bar.style.width = `${Math.min(100, e.duration / FULL_BAR * 100)}%`;
  return Object.assign(cell(`time ${speed(e)}`, el('span', { textContent: time(e.duration) }), el('span', { className: `meter ${e.duration >= TRACK_FROM ? 'track' : ''}` }, bar)), { title: `${number(e.duration)} ms` });
}
const text = (id, label, width, pick, more = {}) => ({ id, label, width, sort: pick, cell: (e) => titled(more.cls ?? '', String(pick(e) ?? '')), ...more });
const COLUMNS = [
  { id: 'n', label: 'Number', width: 46, fixed: true, sort: (e) => e.n, cell: (e) => cell('n', number(e.n)) },
  { id: 'method', label: 'Method', width: 84, narrow: 76, fixed: true, sort: (e) => e.verb, cell: (e) => cell(`method ${METHOD_COLOR[e.verb] ?? 'dim'}`, e.verb) },
  { id: 'status', label: 'Status', width: 84, narrow: 78, fixed: true, sort: (e) => e.status ?? 0, cell: (e) => { const [label, color] = statusOf(e); return cell(`status ${color}`, label); } },
  text('host', 'Host', 140, (e) => e.host, { narrow: 126 }),
  { id: 'path', label: 'Path', fixed: true, sort: (e) => e.path, cell(e, grid) {
    const shown = e.kind === 'tls' ? TLS_ERRORS[e.error] ?? 'TLS handshake failed' : e.kind === 'tunnel' ? 'Left encrypted' : e.path, tag = (label) => el('span', { className: 'tag after', textContent: label });
    return Object.assign(cell('path', e.count > 1 && el('button', { type: 'button', className: 'expand', tabIndex: -1, 'aria-label': 'Show each failure' }, icon(openGroups.has(e.key) ? 'down' : 'right')), e.pinned && icon('pin'), e.count > 1 && el('span', { className: 'tag', textContent: `${number(e.count)}×` }),
      grid.hostInPath && el('span', { className: 'dim', textContent: e.host }), shown, e.mocked ? tag('Mocked') : e.edited && tag('Edited')), { title: e.url });
  } },
  { id: 'time', label: 'Time', width: 146, narrow: 118, sort: (e) => e.duration ?? -1, cell: timeCell },
  { id: 'size', label: 'Size', width: 82, narrow: 76, sort: (e) => e.size ?? -1, cell: (e) => cell('num', size(e.size)) },
  text('start', 'Start time', 86, (e) => clock(e.startedAt), { off: true, sort: (e) => e.startedAt }), text('end', 'End time', 86, (e) => e.duration === undefined ? '' : clock(e.startedAt + e.duration), { off: true, sort: (e) => e.startedAt + (e.duration ?? 0) }),
  text('source', 'Source', 150, (e) => e.from, { off: true }), text('protocol', 'Protocol', 86, (e) => e.protocol ?? '', { off: true }), text('type', 'Content type', 150, (e) => e.type ?? '', { off: true }),
  { id: 'requestSize', label: 'Request size', width: 104, off: true, sort: (e) => e.requestSize ?? -1, cell: (e) => cell('num', size(e.requestSize)) }, text('port', 'Port', 64, (e) => e.port, { off: true, sort: (e) => Number(e.port) }),
];

/* Filtering, counting, grouping and sorting */
let query = parseQuery('');
const answers = new Map(), changedIds = new Set();
const any = (set, test) => !set.size || [...set].some(test);
function matcher() {
  const { source, method, status, host, type, protocol, duration, size: sizes, flag } = filters, plain = Object.values(filters).every((s) => !s.size);
  if (plain && query.empty && !hidden.size) return undefined;
  return (e) => !hidden.has(e.id) && (plain || (any(source, (v) => e.from === v || e.source?.device === v) && any(method, (v) => e.verb === v) && any(status, (v) => e.group === v) && any(host, (v) => e.host === v) && any(type, (v) => e.category === v) &&
    any(protocol, (v) => e.protocol === v) && any(duration, (v) => DURATIONS[v](e.duration)) && any(sizes, (v) => SIZES[v](e.size)) && any(flag, (v) => FLAGS[v][1](e)))) && query.test(e, answers);
}
function visible() {
  const match = matcher(), quick = QUICK[prefs.quick][1], everything = prefs.quick === 'all', found = [], failures = [];
  let total = 0, errors = 0;
  for (const e of entries.values()) {
    if (match && !match(e)) continue;
    total++;
    if (e.failed) errors++;
    if (!everything && !quick(e)) continue;
    if (e.kind === 'tls' && prefs.tls !== 'all') { if (prefs.tls === 'group') failures.push(e); continue; }
    found.push(e);
  }
  let list = found;
  if (failures.length) {
    for (const [name, items] of Map.groupBy(failures, (e) => `${e.host} ${e.error} ${e.from}`)) {
      const last = items.at(-1);
      list.push(items.length === 1 ? last : { ...last, id: `group ${name}`, last: last.id, key: name, count: items.length, items });
    }
    if (!grid.sort) list.sort((a, b) => a.n - b.n);
  }
  if (grid.sort) {
    const { id, down } = grid.sort, key = COLUMNS.find((c) => c.id === id).sort, way = down ? -1 : 1;
    list.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : a.n - b.n) * way; });
  }
  if (openGroups.size) list = list.flatMap((e) => openGroups.has(e.key) ? [e, ...e.items.map((c) => ({ ...c, child: true }))] : [e]);
  return { list, total, errors };
}
// Works the list out at most once per frame, and gives the page several times as long to rest as the last round took.
let queued, rested = 0;
export function refresh() {
  queued ??= setTimeout(() => requestAnimationFrame(() => {
    const start = performance.now(), { list, total, errors } = visible();
    queued = undefined;
    grid.set(list);
    drawEmpty(list.length);
    drawQuick(total, errors);
    drawChips();
    tell(total);
    if (grid.follow && grid.atEnd) { arrived = 0; jump.hidden = true; }
    rested = performance.now() + (performance.now() - start) * REST;
  }), Math.max(0, rested - performance.now()));
}
let failedCount = 0, shownCount = 0;
function tell(shown = shownCount) {
  shownCount = shown;
  report({ total: entries.size - hidden.size, shown, errors: failedCount, selected: [...grid.selected].filter((id) => grid.index.has(id)).length });
}

/* Terms about headers and bodies are answered by the server, and asked again for requests that changed since. */
let asking = 0, askTimer;
const missing = (e) => e.message !== 'cancelled' && toast(e.message, { bad: true });
async function ask() {
  const run = ++asking, terms = query.remote.flatMap((r) => r.keys);
  answers.clear();
  for (const { where, text: wanted, key } of terms) {
    const { ids, cancelled } = await call('POST', 'search', { [where]: wanted });
    if (cancelled || run !== asking) return;
    answers.set(key, new Set(ids));
    refresh();
  }
}
function askAgain() {
  askTimer ??= setTimeout(async () => {
    askTimer = undefined;
    const run = asking, ids = [...changedIds];
    changedIds.clear();
    for (const { where, text: wanted, key } of query.remote.flatMap((r) => r.keys)) {
      const result = await call('POST', 'search', { [where]: wanted, ids }).catch(missing);
      if (!result || run !== asking) return;
      const known = answers.get(key) ?? answers.set(key, new Set()).get(key), found = new Set(result.ids);
      for (const id of ids) if (found.has(id)) known.add(id); else known.delete(id);
    }
    refresh();
  }, REMOTE_MS);
}
const search = el('input', { type: 'text', className: 'field', placeholder: 'Filter requests...', 'aria-label': 'Filter requests', spellcheck: false, autocomplete: 'off', title: 'Words, or fields such as method:GET status:4xx host:api path:/wallet type:json duration:>1s size:>100kb source:android is:failed header:token body:text. Start with - to exclude.' });
let searchTimer;
function applySearch() {
  query = parseQuery(search.value);
  asking++;
  if (query.remote.length) ask().catch(missing);
  refresh();
}
export function setSearch(value) { search.value = value; applySearch(); }
export function focusSearch() { search.focus(); search.select(); }
search.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(applySearch, SEARCH_MS); clearSearch.hidden = !search.value; };
search.onkeydown = (e) => {
  if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.ctrlKey)) { e.preventDefault(); focusList(); if (!grid.index.has(grid.cursor) && grid.items[0]) grid.select(grid.items[0].id); }
  if (e.key === 'Escape') { e.stopPropagation(); if (search.value) setSearch(''); else focusList(); }
};
const clearSearch = iconBtn('x', 'Clear', () => { setSearch(''); search.focus(); }, { hidden: true, 'data-key': 'Esc' });

/* The list */
const grid = new Grid({
  columns: COLUMNS, menuItems: viewItems, onOpen: () => focusInspector(), onContext: (at) => menu(contextItems(), at), onSort: () => refresh(),
  onSelect(e) { inspect(e.last ? { ...entries.get(e.last), count: e.count } : entries.get(e.id)); tell(); },
  onToggle(e) { if (!openGroups.delete(e.key)) openGroups.add(e.key); refresh(); },
  onScroll() { if (arrived && grid.atEnd) { arrived = 0; jump.hidden = true; } },
});
grid.follow = prefs.follow;
export const focusList = () => grid.scroll.focus();
const resetSort = () => { while (grid.sort) grid.setSort(grid.sort.id); };
export function jumpToLatest() { resetSort(); grid.toEnd(); }
const jump = btn('', () => jumpToLatest(), { className: 'btn primary jump', hidden: true });
const none = el('div', { className: 'empty', hidden: true });
function drawEmpty(count) {
  none.hidden = count > 0;
  if (count) return;
  const total = entries.size - hidden.size, primary = { className: 'btn primary' }, say = (name, title, body, action) => none.replaceChildren(...[icon(name), el('strong', { textContent: title }), body && el('p', { textContent: body }), action].filter(Boolean));
  if (!connected) say('clock', 'Connecting to NetScope…');
  else if (total) say('search', 'No matching requests', `${number(total)} ${total === 1 ? 'request is' : 'requests are'} hidden by the search, filters or selected time.`, btn('Clear all filters', clearFilters));
  else if (recording) say('activity', 'Waiting for traffic', 'Open a browser or terminal from Sources, or connect a device.', btn('Choose a source', () => showSources(), primary));
  else say('pause', 'Recording is paused', 'New requests are not kept until you resume.', btn('Resume recording', toggleRecording, primary));
}
export function setFollow(on) { remember({ follow: on }); grid.follow = on; if (on) jumpToLatest(); }

/* Quick filters */
const quickBar = el('div', { className: 'quick', role: 'tablist', 'aria-label': 'Quick filters' }), quickItems = {};
function buildQuick() {
  const extra = MAIN_QUICK.includes(prefs.quick) ? [] : [prefs.quick], more = el('button', { type: 'button', onclick: () => menu(Object.entries(QUICK).filter(([id]) => !MAIN_QUICK.includes(id)).map(([id, [label]]) => ({ label, checked: prefs.quick === id, run: () => setQuick(prefs.quick === id ? 'all' : id) })), undefined, more) }, 'More', icon('down'));
  quickBar.replaceChildren(...[...MAIN_QUICK, ...extra].map((id) => {
    const [label, , hint] = QUICK[id], count = el('b');
    quickItems[id] = count;
    return el('div', { className: 'item' }, el('button', { type: 'button', role: 'tab', className: id === 'errors' ? 'bad' : '', 'aria-selected': String(prefs.quick === id), 'data-tip': hint, onclick: () => setQuick(id) }, label, count));
  }), el('div', { className: 'item' }, more));
}
function drawQuick(total, errors) { quickItems.all.textContent = number(total); quickItems.errors.textContent = errors ? number(errors) : ''; }
export function setQuick(id) { remember({ quick: id }); buildQuick(); refresh(); }
export function showErrors() { clearFilters(); setQuick('errors'); }

/* Filters */
const chipBox = el('div', { className: 'chips', hidden: true });
const filterButton = btn([icon('rules'), el('span', { className: 'label', textContent: 'Filters' })], () => openFilters(), { className: 'btn ghost filters-btn', 'data-tip': 'Filters', 'data-key': 'Ctrl+Shift+F', 'aria-label': 'Filters' });
const nameOf = (name, value) => name === 'type' ? TYPES[value] : name === 'flag' ? FLAGS[value][0] : value;
function filtersChanged() { remember({ filters: Object.fromEntries(KEPT.map((k) => [k, [...filters[k]]]).filter(([, v]) => v.length)) }); sourcesChanged(); refresh(); }
export function openFilters() {
  const all = [...entries.values()].filter((e) => !hidden.has(e.id)), tally = (pick) => { const m = new Map(); for (const e of all) { const v = pick(e); if (v) m.set(v, (m.get(v) ?? 0) + 1); } return m; };
  const group = (name, counts, { order = [...counts.keys()].sort(), cls = '' } = {}) => {
    const values = order.filter((v) => counts.get(v) || filters[name].has(v)).slice(0, MAX_HOSTS);
    return values.length ? el('div', { className: `group ${cls}`, role: 'group', 'aria-label': LABEL[name] || 'More' }, el('h2', { textContent: LABEL[name] || 'More' }), values.map((v) => el('label', { title: nameOf(name, v) }, el('input', { type: 'checkbox', checked: filters[name].has(v), onchange(e) { if (e.target.checked) filters[name].add(v); else filters[name].delete(v); filtersChanged(); } }),
      el('span', { className: 'cut', textContent: nameOf(name, v) }), el('span', { className: 'amount', textContent: number(counts.get(v) ?? 0) })))) : undefined;
  };
  const buckets = (table, pick) => new Map(Object.entries(table).map(([label, test]) => [label, all.filter((e) => pick(e) !== undefined && test(pick(e))).length])), hosts = tally((e) => e.host);
  popup(el('div', { className: 'menu filters', role: 'dialog', 'aria-label': 'Filters' }, all.length ? el('div', { className: 'cols' }, group('source', tally((e) => e.from), { cls: 'wide' }), group('host', hosts, { order: [...hosts.keys()].sort((a, b) => hosts.get(b) - hosts.get(a)), cls: 'wide' }),
    group('method', tally((e) => e.verb)), group('status', tally((e) => e.group), { order: STATUSES }), group('type', tally((e) => e.category), { order: Object.keys(TYPES) }), group('flag', new Map(Object.entries(FLAGS).map(([k, [, test]]) => [k, all.filter(test).length])), { order: Object.keys(FLAGS) }),
    group('duration', buckets(DURATIONS, (e) => e.duration), { order: Object.keys(DURATIONS) }), group('size', buckets(SIZES, (e) => e.size), { order: Object.keys(SIZES) }), group('protocol', tally((e) => e.protocol))) : el('p', { className: 'dim', textContent: 'Filters appear once there is traffic.' }),
  el('div', { className: 'bar end' }, btn('Clear all filters', () => { clearFilters(); closeMenu(); }, { className: 'btn ghost' }))), undefined, filterButton);
}
function drawChips() {
  const all = Object.entries(filters).flatMap(([name, set]) => [...set].map((value) => [name, value]));
  chipBox.hidden = !all.length;
  clearSearch.hidden = !search.value;
  chipBox.replaceChildren(...all.map(([name, value]) => el('span', { className: 'chip' }, el('span', { className: 'cut', textContent: `${LABEL[name] ? `${LABEL[name]}: ` : ''}${nameOf(name, value)}` }), el('button', { type: 'button', 'aria-label': `Remove ${nameOf(name, value)}`, onclick() { filters[name].delete(value); filtersChanged(); } }, icon('x')))), el('button', { type: 'button', className: 'link', textContent: 'Clear all', onclick: () => clearFilters() }));
  filterButton.querySelector('.n')?.remove();
  if (all.length) filterButton.append(el('span', { className: 'n', textContent: all.length }));
}
export function clearFilters() {
  for (const set of Object.values(filters)) set.clear();
  if (prefs.quick !== 'all') setQuick('all');
  search.value = '';
  applySearch();
  filtersChanged();
}
export const hasFilters = () => !!search.value || prefs.quick !== 'all' || Object.values(filters).some((s) => s.size);
export const chosenSource = () => filters.source.size === 1 ? [...filters.source][0] : undefined;
export function chooseSource(name) { filters.source.clear(); if (name) filters.source.add(name); filtersChanged(); }
export const seenSources = () => new Set([...entries.values()].map((e) => e.from));

/* Actions on requests */
export function picked() { return [...grid.selected].flatMap((id) => grid.items[grid.index.get(id)]?.items?.map((e) => e.id) ?? [id]).map((id) => entries.get(id)).filter(Boolean); }
export const selectAll = () => { grid.selectAll(); tell(); };
// The server is only told once Undo is gone, so nothing ever has to be restored.
export function deleteEntries(list, label) {
  const ids = list.filter((e) => !e.pinned && !e.held && !hidden.has(e.id)).map((e) => e.id);
  if (!ids.length) return toast(list.length ? 'Pinned and paused requests are kept' : 'Nothing to delete');
  const show = (on) => { for (const id of ids) { const e = entries.get(id); if (!e) continue; if (on) hidden.delete(id); else hidden.add(id); if (e.failed) failedCount += on ? 1 : -1; } refresh(); };
  show(false);
  if (current() && hidden.has(current().id)) inspect();
  toast(label(ids.length), { undo: () => show(true), later: () => call('POST', 'remove', { ids }).catch((e) => { show(true); toast(e.message, { bad: true }); }) });
}
const many = (n, word = 'request') => `${number(n)} ${word}${n === 1 ? '' : 's'}`;
export const deletePicked = () => deleteEntries(picked(), (n) => `${many(n)} deleted`);
export const clearTraffic = () => deleteEntries([...entries.values()], (n) => `${many(n)} cleared`);
export async function togglePin(list) {
  const pinned = !list.every((e) => e.pinned);
  await Promise.all(list.map((e) => call('POST', 'pin', { id: e.id, pinned })));
  toast(pinned ? 'Pinned. Clearing traffic will keep it.' : 'Unpinned');
}
export const copyUrls = (list) => copy(list.map((e) => e.url).join('\n'), list.length > 1 ? `${list.length} URLs copied` : 'URL copied');
const copyRows = (list) => copy(['Number\tMethod\tStatus\tURL\tTime (ms)\tSize (bytes)', ...list.map((e) => [e.n, e.verb, statusOf(e)[0], e.url, e.duration ?? '', e.size ?? ''].join('\t'))].join('\n'), `${many(list.length, 'row')} copied`);
const har = async (list) => JSON.stringify(await call('POST', 'har', { ids: list.map((e) => e.id) }), null, 2);
export function exportHar(list) {
  toast('A HAR file contains login tokens. Share it with care.', { ms: 5000 });
  if (!list) return download('/api/har');
  return har(list).then((content) => saveFile('netscope-selection.har', content));
}
export function importHar() {
  pickJson('.har,application/json', async (json) => { const { added, total } = await call('POST', 'import', json); toast(added === total ? `Imported ${many(added)}` : `Imported the newest ${number(added)} of ${many(total)}`); });
}
function contextItems() {
  const list = picked(), e = list[0], one = list.length === 1, http = one && e.kind === 'http', done = http && !e.held, path = e.path.split('?')[0], quoted = (v) => /\s/.test(v) ? `"${v}"` : v;
  const add = (term) => () => setSearch(`${search.value} ${term}`.trim()), word = one ? '' : ` ${number(list.length)}`;
  return [done && { label: 'Resend request', icon: 'resend', key: 'Ctrl+Enter', run: () => resend(e) }, done && { label: 'Edit and resend', icon: 'edit', key: 'E', run: () => editAndResend(e) }, done && '-',
    { label: one ? 'Copy URL' : `Copy${word} URLs`, icon: 'copy', key: 'Ctrl+C', run: () => copyUrls(list) }, one && { label: 'Copy method', icon: 'copy', run: () => copy(e.verb, 'Method copied') }, http && { label: 'Copy request headers', icon: 'copy', run: () => copyHeaders(e, 'request') }, http && { label: 'Copy request body', icon: 'copy', disabled: !e.requestSize, run: () => copyBody(e, 'request') },
    http && { label: 'Copy response headers', icon: 'copy', disabled: !e.status, run: () => copyHeaders(e, 'response') }, http && { label: 'Copy response body', icon: 'copy', disabled: !e.size, run: () => copyBody(e) }, !one && { label: `Copy${word} rows`, icon: 'copy', run: () => copyRows(list) }, '-',
    ...(http ? ['cURL', 'Fetch', 'Kotlin OkHttp', 'Kotlin Ktor'].map((name) => ({ label: `Copy as ${name}`, icon: 'code', key: name === 'cURL' ? 'Ctrl+Shift+C' : undefined, run: () => copySnippet(name, e) })) : []), http && { label: 'Copy as JSON', icon: 'code', run: async () => copy(JSON.stringify((await call('POST', 'har', { ids: [e.id] })).log.entries[0], null, 2), 'JSON copied') },
    { label: 'Copy as HAR', icon: 'code', run: async () => copy(await har(list), 'HAR copied') }, { label: one ? 'Export as HAR' : `Export${word} as HAR`, icon: 'download', run: () => exportHar(list) }, http && { label: 'Save response', icon: 'download', key: 'Ctrl+S', disabled: !e.size, run: () => saveResponse(e) }, '-',
    http && { label: 'Create mock rule', icon: 'mock', run: () => blockRule('mock', e) }, http && { label: 'Create rewrite rule', icon: 'rules', run: () => blockRule('transformResponse', e) }, http && { label: 'Pause matching requests', icon: 'pause', run: () => blockRule('breakBoth', e) }, http && '-',
    one && { label: 'Filter by host', icon: 'filter', run: add(`host:${quoted(e.host)}`) }, one && { label: 'Exclude host', icon: 'x', run: add(`-host:${quoted(e.host)}`) }, one && path && { label: 'Filter by path', icon: 'filter', run: add(`path:${quoted(path)}`) }, one && '-',
    { label: list.every((x) => x.pinned) ? 'Unpin' : 'Pin', icon: 'pin', key: 'Ctrl+P', run: () => togglePin(list) }, { label: one ? 'Delete request' : `Delete${word} requests`, icon: 'trash', key: 'Del', danger: true, run: deletePicked }];
}
export function saveResponse(e) {
  if (!(e?.size > 0)) throw new Error('There is no response to save');
  const last = e.path.split('?')[0].split('/').at(-1) || e.host, ending = { json: '.json', html: '.html', xml: '.xml', js: '.js', css: '.css' }[e.category] ?? '';
  download(`/api/body?id=${encodeURIComponent(e.id)}&part=response`, last.includes('.') ? last : last + ending);
  toast('Response saved to your downloads');
}

/* Toolbar */
const dot = el('span', { className: 'rec-dot', role: 'img' });
export const toggleRecording = () => call('POST', 'pause', { paused: recording });
export const isRecording = () => recording;
const pauseButton = iconBtn('pause', 'Pause recording', toggleRecording);
export function setPaused(paused) {
  recording = !paused;
  const label = paused ? 'Resume recording' : 'Pause recording';
  dot.classList.toggle('paused', paused);
  dot.dataset.tip = paused ? 'Recording is paused' : 'Recording';
  dot.setAttribute('aria-label', dot.dataset.tip);
  pauseButton.replaceChildren(icon(paused ? 'play' : 'pause'));
  pauseButton.dataset.tip = label;
  pauseButton.setAttribute('aria-label', label);
  report({ recording });
  refresh();
}
export function setConnected(on) { connected = on; refresh(); }
export function setTls(mode) { remember({ tls: mode }); refresh(); }
export function setDensity(density) { grid.save({ density }); }
export const density = () => grid.prefs.density;
export function resetLayout() { grid.reset(); resetPanels(); setFollow(true); toast('Layout reset'); }
function viewItems() {
  return [...grid.columnItems(), '-', { title: 'Row height' }, ...['Compact', 'Comfortable'].map((label) => ({ label, checked: density() === label.toLowerCase(), run: () => setDensity(label.toLowerCase()) })), '-', { title: 'Repeated TLS failures' }, ...[['group', 'Group by host'], ['all', 'Show each one'], ['hide', 'Hide']].map(([mode, label]) => ({ label, checked: prefs.tls === mode, run: () => setTls(mode) })), '-',
    { label: 'Follow new requests', checked: prefs.follow, run: () => setFollow(!prefs.follow) }, grid.sort && { label: 'Reset sorting', icon: 'x', run: resetSort }, { label: 'Reset layout', icon: 'resend', run: resetLayout }];
}

/* Live updates */
const CONTENT = ['held', 'status', 'duration', 'size', 'error', 'blocked', 'url', 'method'];
function store(e) {
  const before = entries.get(e.id);
  describe(e);
  entries.set(e.id, e);
  if (!hidden.has(e.id)) failedCount += !!e.failed - !!before?.failed;
  return before;
}
export function applyChanges(changed, removed) {
  for (const id of removed) {
    const e = entries.get(id);
    if (e?.failed && !hidden.has(id)) failedCount--;
    entries.delete(id);
    hidden.delete(id);
    grid.selected.delete(id);
    if (current()?.id === id) inspect();
  }
  for (const e of changed) {
    const before = store(e);
    if (!before) arrived++;
    if (e.held && !before?.held) toast(e.kind === 'ws' ? 'A WebSocket message is paused' : 'A request is paused and waiting for you');
    if (current()?.id === e.id) redraw(e, !!before && CONTENT.every((k) => before[k] === e[k]));
    if (query.remote.length) changedIds.add(e.id);
  }
  if (changedIds.size) askAgain();
  if (arrived && !grid.sort && !grid.atEnd) { jump.hidden = false; jump.replaceChildren(icon('down'), `${number(arrived)} new`); }
  refresh();
}
export function reset(list) {
  entries.clear();
  failedCount = 0;
  arrived = 0;
  for (const e of list) store(e);
  for (const id of hidden) if (!entries.has(id)) hidden.delete(id);
  if (current() && !entries.has(current().id)) inspect();
  sourcesChanged();
  refresh();
}

export function initTraffic(options) {
  ({ report, sources: showSources, sourcesChanged } = options);
  for (const [name, values] of Object.entries(prefs.filters)) for (const v of values) if (filters[name]) filters[name].add(v);
  if (!QUICK[prefs.quick]) remember({ quick: 'all' });
  grid.node.append(jump, none);
  buildQuick();
  $('requests').append(el('div', { className: 'toolbar', role: 'toolbar', 'aria-label': 'Traffic' }, dot, pauseButton, el('span', { className: 'sep' }), el('div', { className: 'search' }, icon('search'), search, el('div', { className: 'after' }, clearSearch, el('kbd', { textContent: 'Ctrl F' }))), el('span', { className: 'space' }), filterButton,
    el('span', { className: 'sep last' }), iconBtn('trash', 'Clear traffic, keep pinned', clearTraffic, { className: 'danger', 'data-key': 'Ctrl+L' })), chipBox, quickBar, grid.node);
  initInspector({ onClose: focusList, onContent: (content) => report({ content }) });
  applyLayout();
}
