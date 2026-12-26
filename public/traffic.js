import { $, btn, clock, closeMenu, copy, el, icon, iconBtn, menu, number, popup, size, time, toast, liveDot, flash, elapsed } from './ui.js';
import { call, download, pickJson, prefs, remember, saveFile } from './lib.js';
import { describe, METHOD_COLOR, SLOW, statusOf, STATUSES, TLS_ERRORS, TYPES, VERY_SLOW } from './entry.js';
import { parseQuery } from './query.js';
import { Grid } from './grid.js';
import { applyLayout, current, detach, inspectInTab, focusInspector, initInspector, keepBeside, openBeside, inspect, redraw, resetPanels } from './inspector.js';
import { DuplicateIndex } from './duplicates.js';
import { docs, onDoc, saveDoc, saveItem } from './docs.js';
import { compare, findPartner, getBaseline, setBaseline } from './compare.js';
import { openGenerator } from './generate.js';
import { openEndpoint } from './explorer.js';
import { contextActions, exporters, fill, runExporter, visibleTo } from './extensions.js';
import { showTab } from './shell.js';
import { deviceList } from './devices.js';
import { buildTree, inPlace, labelOf, renameTag } from './tree.js';
import { openReport } from './report.js';
import { openReplay } from './replay.js';
import { relatedLogs } from './logcat.js';
import { area, field, line, openDialog } from './lib.js';
import { blockRule, copyBody, copyHeaders, copySnippet, editAndResend, load, resend } from './actions.js';

const entries = new Map(), hidden = new Set(), openGroups = new Set();
export const duplicates = new DuplicateIndex();
// A chosen set of requests, such as one group of duplicates, until the user goes back to all.
let only, onlyLabel = '';
const filters = { source: new Set(), method: new Set(), status: new Set(), host: new Set(), type: new Set(), protocol: new Set(), duration: new Set(), size: new Set(), flag: new Set(), tag: new Set() };
const LABEL = { source: 'Source', method: 'Method', status: 'Status', host: 'Host', type: 'Type', protocol: 'Protocol', duration: 'Duration', size: 'Size', flag: '', tag: 'Tag' };
const DURATIONS = { 'under 100 ms': (d) => d < 100, '100 ms to 1 s': (d) => d >= 100 && d < 1000, '1 to 10 s': (d) => d >= 1000 && d < 10_000, 'over 10 s': (d) => d >= 10_000 };
const SIZES = { 'under 10 KB': (s) => s < 10_240, '10 to 100 KB': (s) => s >= 10_240 && s < 102_400, '100 KB to 1 MB': (s) => s >= 102_400 && s < 1_048_576, 'over 1 MB': (s) => s >= 1_048_576 };
const FLAGS = { failed: ['Failed', (e) => e.failed], tls: ['TLS errors', (e) => e.kind === 'tls'], mocked: ['Mocked', (e) => e.mocked], edited: ['Edited', (e) => e.edited], pinned: ['Pinned', (e) => e.pinned] };
// Kept between runs. Hosts and sources come from the traffic, so they are not.
const KEPT = ['method', 'status', 'type', 'protocol', 'duration', 'size', 'flag'];
const QUICK = {
  all: ['All', () => true], fetch: ['Fetch/XHR', (e) => e.fetch, 'Requests made by code: marked by the browser, or answered with JSON or XML'], js: ['JS', (e) => e.category === 'js'], css: ['CSS', (e) => e.category === 'css'], image: ['Images', (e) => e.category === 'image'], errors: ['Errors', (e) => e.failed],
  html: ['HTML', (e) => e.category === 'html'], json: ['JSON', (e) => e.category === 'json'], xml: ['XML', (e) => e.category === 'xml'], font: ['Fonts', (e) => e.category === 'font'], media: ['Media', (e) => e.category === 'media'], ws: ['Sockets', (e) => e.kind === 'ws', 'WebSocket connections. The number is how many are open now.'], redirect: ['Redirects', (e) => e.redirect], tls: ['TLS', (e) => e.category === 'tls'], other: ['Other', (e) => e.category === 'other' || e.category === 'text'],
};
const MAIN_QUICK = ['all', 'fetch', 'js', 'css', 'image', 'ws', 'errors'], SEARCH_MS = 120, REMOTE_MS = 600, REST = 4, MAX_HOSTS = 40;
let recording = true, connected = false, arrived = 0, report, showSources, sourcesChanged;

/* Columns */
const cell = (cls, ...c) => el('div', { className: `td ${cls}`, role: 'gridcell' }, c);
const titled = (cls, text) => Object.assign(cell(cls, text), { title: text });
const speed = (e) => e.kind !== 'http' || !(e.duration >= SLOW) ? '' : e.duration >= VERY_SLOW ? 'bad' : 'warn';
const SHORT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const FULL_BAR = 1500, TRACK_FROM = 150;
function timeCell(e) {
  if (e.ws?.open) return cell('time ok', elapsed(e.startedAt), el('span'));
  if (e.duration === undefined) return cell('time', el('span', { className: 'muted', textContent: '–' }));
  const bar = el('i');
  bar.style.width = `${Math.min(100, e.duration / FULL_BAR * 100)}%`;
  return Object.assign(cell(`time ${speed(e)}`, el('span', { textContent: time(e.duration) }), el('span', { className: `meter ${e.duration >= TRACK_FROM ? 'track' : ''}` }, bar)), { title: `${number(e.duration)} ms` });
}
const text = (id, label, width, pick, more = {}) => ({ id, label, width, sort: pick, cell: (e) => titled(more.cls ?? '', String(pick(e) ?? '')), ...more });
const COLUMNS = [
  { id: 'n', label: 'Number', width: 46, fixed: true, sort: (e) => e.n, cell: (e) => cell('n', number(e.n)) },
  { id: 'method', label: 'Method', width: 84, narrow: 76, fixed: true, sort: (e) => e.verb, cell: (e) => cell(`method ${METHOD_COLOR[e.verb] ?? 'dim'}`, e.verb) },
  { id: 'status', label: 'Status', width: 84, narrow: 78, fixed: true, sort: (e) => e.status ?? 0, cell: (e) => { const [label, color] = statusOf(e); return cell(`status ${color}`, e.ws?.open && liveDot(), label); } },
  text('host', 'Host', 140, (e) => e.host, { narrow: 126 }),
  { id: 'path', label: 'Path', fixed: true, sort: (e) => e.path, cell(e, grid) {
    const shown = e.kind === 'tls' ? TLS_ERRORS[e.error] ?? 'TLS handshake failed' : e.kind === 'tunnel' ? 'Left encrypted' : e.path, tag = (label) => el('span', { className: 'tag after', textContent: label });
    return Object.assign(cell('path', e.count > 1 && el('button', { type: 'button', className: 'expand', tabIndex: -1, 'aria-label': 'Show each failure' }, icon(openGroups.has(e.key) ? 'down' : 'right')), e.pinned && icon('pin'), e.count > 1 && el('span', { className: 'tag', textContent: `${number(e.count)}×` }),
      grid.hostInPath && el('span', { className: 'dim', textContent: e.host }), shown, e.ws?.last && el('span', { className: 'ws-last mono' }, icon(e.ws.last.fromClient ? 'out' : 'in'), e.ws.last.text), e.mocked ? tag('Mocked') : e.edited && tag('Edited'), e.simulated && tag('Simulated'), !e.count && e.repeats && e.repeats.kind !== 'similar' && Object.assign(tag(`×${number(e.repeats.count)}`), { title: 'Repeated request' }), e.note && icon('note'), e.tags?.map((t) => el('span', { className: 'tag after', style: tagColor(t), textContent: t }))), { title: e.url });
  } },
  { id: 'time', label: 'Time', width: 146, narrow: 118, sort: (e) => e.duration ?? -1, cell: timeCell },
  { id: 'size', label: 'Size', width: 82, narrow: 76, sort: (e) => e.size ?? -1, cell: (e) => e.ws ? Object.assign(cell('num', flash(el('span', { className: `ws-count ${e.ws.open ? '' : 'dim'}`, textContent: `${SHORT.format(e.ws.in + e.ws.out)} msg` }), e.ws.last?.at)), { title: `${number(e.ws.in)} to app, ${number(e.ws.out)} to server` }) : cell('num', size(e.size)) },
  text('start', 'Start time', 86, (e) => clock(e.startedAt), { off: true, sort: (e) => e.startedAt }), text('end', 'End time', 86, (e) => e.duration === undefined ? '' : clock(e.startedAt + e.duration), { off: true, sort: (e) => e.startedAt + (e.duration ?? 0) }),
  text('source', 'Source', 150, (e) => e.from, { off: true }), text('protocol', 'Protocol', 86, (e) => e.protocol ?? '', { off: true }), text('type', 'Content type', 150, (e) => e.type ?? '', { off: true }),
  { id: 'requestSize', label: 'Request size', width: 104, off: true, sort: (e) => e.requestSize ?? -1, cell: (e) => cell('num', size(e.requestSize)) }, text('port', 'Port', 64, (e) => e.port, { off: true, sort: (e) => Number(e.port) }),
];

/* Filtering, counting, grouping and sorting */
let query = parseQuery('');
const answers = new Map(), changedIds = new Set();
const any = (set, test) => !set.size || [...set].some(test);
function matcher() {
  const { source, method, status, host, type, protocol, duration, size: sizes, flag, tag } = filters, plain = Object.values(filters).every((s) => !s.size);
  if (plain && query.empty && !hidden.size && !only && !focusTest && !branch) return undefined;
  return (e) => !hidden.has(e.id) && (!only || only.has(e.id)) && (!focusTest || focusTest(e)) && (!branch || branch.test(e)) && (plain || (any(source, (v) => e.from === v || e.source?.device === v) && any(method, (v) => e.verb === v) && any(status, (v) => e.group === v) && any(host, (v) => e.host === v) && any(type, (v) => e.category === v) &&
    any(protocol, (v) => e.protocol === v) && any(duration, (v) => DURATIONS[v](e.duration)) && any(sizes, (v) => SIZES[v](e.size)) && any(flag, (v) => FLAGS[v][1](e)) && any(tag, (v) => !!e.tags?.includes(v)))) && query.test(e, answers);
}
// One row per group of repeated requests, in place of its last one.
function groupRepeats(list) {
  const groups = new Map(), rest = [];
  for (const e of list) { const g = e.repeats; if (g && g.kind !== 'similar') groups.set(g, [...(groups.get(g) ?? []), e]); else rest.push(e); }
  for (const [g, items] of groups) { const last = items.at(-1); rest.push(items.length === 1 ? last : { ...last, id: `group ${g.id}`, last: last.id, key: g.id, count: items.length, items, size: items.reduce((n, e) => n + (e.size ?? 0), 0), duration: g.average }); }
  return rest.sort((a, b) => a.n - b.n);
}
const repeat = () => { duplicates.settle(); for (const id of fresh) { const e = entries.get(id); if (e) e.repeats = duplicates.of(id); } fresh.clear(); };
const fresh = new Set();
function visible() {
  repeat();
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
  if (prefs.groupDuplicates && !only) list = groupRepeats(found);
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
    treeChanged();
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
  else if (prefs.quick === 'ws' && deviceList().some((d) => d.direct === false)) say('alert', 'Some sockets are not captured', 'Apps that ignore the system proxy pass NetScope by on the connected device. Choose your app under Devices to catch its sockets.', btn('Open Devices', () => showSources(), primary));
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
function drawQuick(total, errors) { const open = [...entries.values()].filter((e) => e.ws?.open).length; quickItems.ws.replaceChildren(...(open ? [liveDot(), number(open)] : [])); quickItems.all.textContent = number(total); quickItems.errors.textContent = errors ? number(errors) : ''; }
export function setQuick(id) { remember({ quick: id }); buildQuick(); refresh(); }
export function showErrors() { clearFilters(); setQuick('errors'); }

/* Filters */
const chipBox = el('div', { className: 'chips', hidden: true });
const filterButton = btn([icon('rules'), el('span', { className: 'label', textContent: 'Filters' })], () => openFilters(), { className: 'btn ghost filters-btn', 'data-tip': 'Filters', 'data-key': 'Ctrl+Alt+F', 'aria-label': 'Filters' });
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
    group('method', tally((e) => e.verb)), group('status', tally((e) => e.group), { order: STATUSES }), group('type', tally((e) => e.category), { order: Object.keys(TYPES) }), group('flag', new Map(Object.entries(FLAGS).map(([k, [, test]]) => [k, all.filter(test).length])), { order: Object.keys(FLAGS) }), group('tag', all.reduce((m, e) => { for (const t of e.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1); return m; }, new Map())),
    group('duration', buckets(DURATIONS, (e) => e.duration), { order: Object.keys(DURATIONS) }), group('size', buckets(SIZES, (e) => e.size), { order: Object.keys(SIZES) }), group('protocol', tally((e) => e.protocol))) : el('p', { className: 'dim', textContent: 'Filters appear once there is traffic.' }),
  el('div', { className: 'bar end' }, btn('Manage tags', () => { closeMenu(); manageTags(); }, { className: 'btn ghost' }), btn('Clear all filters', () => { clearFilters(); closeMenu(); }, { className: 'btn ghost' }))), undefined, filterButton);
}
function drawChips() {
  const all = Object.entries(filters).flatMap(([name, set]) => [...set].map((value) => [name, value])), extra = [only && [onlyLabel || 'Chosen requests', () => showOnly()], focusTest && [`Focus: ${prefs.focus}`, () => setFocus()], branch && [labelOf(branch.place), () => setBranch()]].filter(Boolean);
  chipBox.hidden = !all.length && !extra.length;
  clearSearch.hidden = !search.value;
  chipBox.replaceChildren(...extra.map(([label, drop]) => el('span', { className: 'chip' }, el('span', { className: 'cut', textContent: label }), el('button', { type: 'button', 'aria-label': `Remove ${label}`, onclick: drop }, icon('x')))), ...all.map(([name, value]) => el('span', { className: 'chip' }, el('span', { className: 'cut', textContent: `${LABEL[name] ? `${LABEL[name]}: ` : ''}${nameOf(name, value)}` }), el('button', { type: 'button', 'aria-label': `Remove ${nameOf(name, value)}`, onclick() { filters[name].delete(value); filtersChanged(); } }, icon('x')))), el('button', { type: 'button', className: 'link', textContent: 'Clear all', onclick: () => clearFilters() }));
  filterButton.querySelector('.n')?.remove();
  if (all.length) filterButton.append(el('span', { className: 'n', textContent: all.length }));
}
export function clearFilters() {
  for (const set of Object.values(filters)) set.clear();
  only = undefined;
  branch = undefined;
  if (prefs.focus) setFocus();
  if (prefs.quick !== 'all') setQuick('all');
  search.value = '';
  applySearch();
  filtersChanged();
}
export const hasFilters = () => !!only || !!branch || !!prefs.focus || !!search.value || prefs.quick !== 'all' || Object.values(filters).some((s) => s.size);
export const chosenSource = () => filters.source.size === 1 ? [...filters.source][0] : undefined;
export function chooseSource(name) { filters.source.clear(); if (name) filters.source.add(name); filtersChanged(); }
export const seenSources = () => new Set([...entries.values()].map((e) => e.from));

/* The tree of domains. It counts everything that was captured, whatever the filters show. */
let branch, drawnTree = 0, treeTimer;
const TREE_MS = 1000, opened = new Set(), tree = el('div', { className: 'domains', role: 'tree', 'aria-label': 'Domains', hidden: true });
function setBranch(place) { branch = place && !(branch && labelOf(branch.place) === labelOf(place)) ? { place, test: inPlace(place) } : undefined; drawTree(); refresh(); }
function drawTree() {
  clearTimeout(treeTimer);
  treeTimer = undefined;
  const start = performance.now();
  const typing = tree.contains(document.activeElement) && document.activeElement.dataset.key, top = tree.scrollTop;
  const rows = (nodes, depth) => nodes.flatMap((n) => {
    const key = labelOf(n.place), open = opened.has(key), deeper = n.children.length > 0, flip = () => { if (!opened.delete(key)) opened.add(key); drawTree(); };
    return [el('div', { className: `domain-row ${branch && labelOf(branch.place) === key ? 'on' : ''}`, role: 'treeitem', 'aria-level': depth + 1, 'aria-expanded': deeper ? String(open) : undefined, 'aria-selected': String(!!branch && labelOf(branch.place) === key), style: `padding-left:${depth * 14}px` },
      el('button', { type: 'button', className: 'twist', tabIndex: -1, 'aria-label': open ? 'Close' : 'Open', style: deeper ? '' : 'visibility:hidden', onclick: flip }, icon(open ? 'down' : 'right')),
      el('button', { type: 'button', className: 'cut', 'data-key': key, title: key, textContent: n.name, onclick: () => setBranch(n.place), onkeydown(e) { const all = [...tree.querySelectorAll('[data-key]')], next = all[all.indexOf(e.currentTarget) + ({ ArrowDown: 1, ArrowUp: -1 }[e.key] ?? NaN)]; if (next) { e.preventDefault(); next.focus(); } if (deeper && ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open))) { e.preventDefault(); flip(); } } }),
      n.failed > 0 && el('span', { className: 'bad small', title: `${number(n.failed)} failed`, textContent: number(n.failed) }), el('span', { className: 'dim small', textContent: number(n.count) })), ...(open ? rows(n.children, depth + 1) : [])];
  });
  const all = buildTree(allEntries());
  tree.replaceChildren(...(all.length ? rows(all, 0) : [el('p', { className: 'dim small', textContent: 'Domains appear once there is traffic.' })]));
  tree.scrollTop = top;
  // A large tree is drawn less often, so that it never takes more than a tenth of the time.
  drawnTree = performance.now() + (performance.now() - start) * 10;
  if (typing) [...tree.querySelectorAll('[data-key]')].find((b) => b.dataset.key === typing)?.focus();
}
function treeChanged() { if (!prefs.tree || treeTimer) return; treeTimer = setTimeout(drawTree, Math.max(0, drawnTree + TREE_MS - performance.now())); }
export function toggleTree(on = !prefs.tree) { remember({ tree: on }); tree.hidden = !on; treeButton.setAttribute('aria-pressed', String(on)); if (on) drawTree(); else { clearTimeout(treeTimer); treeTimer = undefined; if (branch) setBranch(); } }
const treeButton = iconBtn('tree', 'Domains', () => toggleTree(), { 'aria-pressed': 'false' });

/* Notes, tags, focus and chosen requests */
export const byId = (id) => entries.get(id);
export const allEntries = () => [...entries.values()].filter((e) => !hidden.has(e.id));
export function showOnly(ids, label = '') { only = ids && new Set(ids); onlyLabel = label; if (ids) { search.value = ''; applySearch(); if (prefs.quick !== 'all') setQuick('all'); } refresh(); }
export function reveal(id) { if (!entries.has(id)) throw new Error('This request is not in the open session'); clearFilters(); showTab('traffic'); setTimeout(() => { grid.select(id); }, 150); }
const PALETTE = ['ok', 'info', 'orange', 'violet', 'cyan', 'warn', 'bad'];
export const tagColor = (t) => { const c = docs.tags?.colors?.[t] ?? PALETTE[[...t].reduce((n, x) => n + x.codePointAt(0), 0) % PALETTE.length]; return `color:var(--${c})`; };
const noteKey = (e) => e.id;
function annotate(e) { const own = docs.notes?.[noteKey(e)]; e.note = own?.text; e.tags = own?.tags; }
const annotateAll = () => { for (const e of entries.values()) annotate(e); if (current()) current().note = entries.get(current().id)?.note; refresh(); };
export const tagged = () => [...new Set(Object.values(docs.notes ?? {}).flatMap((n) => n.tags ?? []))].sort();
const tagInput = (tags = []) => line(tags.join(', '), { list: 'known-tags', placeholder: 'bug, wallet' });
export function editNote(e) {
  const own = docs.notes?.[noteKey(e)] ?? {}, note = area(own.text ?? '', 6, { className: 'field', dir: 'auto' }), tags = tagInput(own.tags);
  openDialog('Note and tags', [field('Note', note), field('Tags, separated by commas', tags), el('datalist', { id: 'known-tags' }, tagged().map((t) => el('option', { value: t })))], 'Save', () => { const list = [...new Set(tags.value.split(',').map((t) => t.trim()).filter(Boolean))], text = note.value.trim(); return saveItem('notes', noteKey(e), text || list.length ? { text: text || undefined, tags: list.length ? list : undefined, url: e.url, at: Date.now() } : undefined); });
}
// Adds tags to several requests at once and leaves their notes alone.
function tagMany(list) {
  const tags = tagInput();
  openDialog(`Tag ${many(list.length)}`, [field('Tags to add, separated by commas', tags), el('datalist', { id: 'known-tags' }, tagged().map((t) => el('option', { value: t })))], 'Add', () => {
    const more = tags.value.split(',').map((t) => t.trim()).filter(Boolean), next = { ...docs.notes };
    if (!more.length) throw new Error('Enter a tag');
    for (const e of list) { const own = next[noteKey(e)]; next[noteKey(e)] = { ...own, tags: [...new Set([...(own?.tags ?? []), ...more])], url: e.url, at: Date.now() }; }
    return saveDoc('notes', next);
  });
}
export function manageTags() {
  const box = el('div', { className: 'lines' }), colorOf = (t) => /--(\w+)/.exec(tagColor(t))[1];
  const setColor = async (t, c) => { await saveDoc('tags', { ...docs.tags, colors: { ...docs.tags?.colors, [t]: c } }); draw(); refresh(); };
  const change = async (from, to) => {
    const { [from]: color, ...colors } = docs.tags?.colors ?? {};
    await saveDoc('notes', renameTag(docs.notes, from, to));
    await saveDoc('tags', { ...docs.tags, colors: to && color && !colors[to] ? { ...colors, [to]: color } : colors });
    if (filters.tag.delete(from)) { if (to) filters.tag.add(to); filtersChanged(); }
    draw();
  };
  const failed = (e) => toast(e.message, { bad: true });
  function row(t) {
    const uses = Object.values(docs.notes ?? {}).filter((n) => n.tags?.includes(t)).length, name = line(t, { 'aria-label': `Name of ${t}` }), rename = () => { const to = name.value.trim(); if (!to || to.includes(',')) { name.value = t; return; } if (to !== t) change(t, to).catch(failed); };
    name.onchange = rename;
    name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } };
    return el('div', { className: 'line tagline' }, el('span', { className: 'swatches', role: 'radiogroup', 'aria-label': `Colour of ${t}` }, PALETTE.map((c) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(colorOf(t) === c), 'aria-label': c, style: `background:var(--${c})`, onclick: () => setColor(t, c).catch(failed) }))), el('div', { className: 'grow' }, name), el('span', { className: 'dim small', textContent: many(uses) }),
      btn('Show', () => { $('dialog').close(); clearFilters(); filters.tag.add(t); showTab('traffic'); filtersChanged(); }, { className: 'btn small' }), iconBtn('trash', `Remove the tag ${t} everywhere`, () => { const before = docs.notes, colors = docs.tags; return change(t).then(() => toast(`Tag “${t}” removed`, { undo: async () => { await saveDoc('notes', before); await saveDoc('tags', colors ?? {}); } })); }));
  }
  const draw = () => { const all = tagged(); box.replaceChildren(...(all.length ? all.map(row) : [el('p', { className: 'dim pad', textContent: 'No tags yet. Right-click a request and choose “Add note or tags”.' })])); };
  draw();
  openDialog('Tags', [el('p', { className: 'dim', textContent: 'Tags group requests. Renaming one to a name that exists joins the two. They cover every session of this workspace.' }), box], 'Done', () => {});
}
let focusTest;
const STATIC = ['css', 'js', 'image', 'font', 'media'], TRACKERS = /(^|\.)(google-analytics|googletagmanager|doubleclick|app-measurement|firebaselogging(-pa)?|crashlytics(reports-pa)?|sentry|segment|mixpanel|amplitude|adjust|appsflyer|branch|clarity|hotjar|yektanet|metrix|adtrace)\.(com|net|io|ir|googleapis\.com|ms|app)$|firebaselogging.*googleapis\.com$|crashlytics.*googleapis\.com$/;
export function setFocus(name) {
  const p = docs.focus?.[name];
  focusTest = p && ((e) => (!p.hosts.length || p.hosts.some((h) => e.host === h || e.host.endsWith(`.${h}`))) && !(p.noStatic && STATIC.includes(e.category)) && !(p.noAnalytics && TRACKERS.test(e.host.split(':')[0])) && !(p.noTls && e.kind === 'tls'));
  remember({ focus: p ? name : '' });
  refresh();
}
export function editFocus(name) {
  const p = docs.focus?.[name] ?? { hosts: [], noStatic: true, noAnalytics: true, noTls: true }, title = line(name ?? ''), hosts = area(p.hosts.join('\n'), 5, { placeholder: 'api.example.com' }), next = { ...p }, box = (key, label) => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: p[key], onchange: (e) => { next[key] = e.target.checked; } }), label);
  openDialog(name ? 'Edit focus' : 'New focus', [field('Name', title), field('Show only these hosts and their subdomains, one per line (empty: all)', hosts), box('noStatic', 'Hide scripts, styles, images, fonts and media'), box('noAnalytics', 'Hide known analytics and ads'), box('noTls', 'Hide TLS errors')], 'Save', async () => { const to = title.value.trim(); if (!to) throw new Error('Enter a name'); if (name && name !== to) await saveItem('focus', name, undefined); await saveItem('focus', to, { ...next, hosts: hosts.value.split(/[\s,]+/).filter(Boolean).map((h) => h.toLowerCase()) }); setFocus(to); });
}
export const focusItems = () => [{ title: 'Focus' }, { label: 'Everything', checked: !prefs.focus, run: () => setFocus() }, ...Object.keys(docs.focus ?? {}).map((n) => ({ label: n, checked: prefs.focus === n, run: () => setFocus(n) })), '-', { label: 'New focus…', icon: 'plus', run: () => editFocus() }, prefs.focus && { label: `Edit “${prefs.focus}”…`, icon: 'edit', run: () => editFocus(prefs.focus) }, prefs.focus && { label: `Delete “${prefs.focus}”`, icon: 'trash', danger: true, run: async () => { const n = prefs.focus; setFocus(); await saveItem('focus', n, undefined); } }];
/* Saved searches */
export const searchItems = () => [{ title: 'Saved searches' }, ...(docs.searches ?? []).map((s) => ({ label: s.name, icon: 'search', run: () => { showTab('traffic'); showOnly(); setSearch(s.query); } })), '-', { label: 'Save this search…', icon: 'plus', disabled: !search.value, run() { const name = line(search.value); openDialog('Save search', field('Name', name), 'Save', () => saveDoc('searches', [...(docs.searches ?? []).filter((s) => s.name !== name.value.trim()), { name: name.value.trim() || search.value, query: search.value }])); } }, ...(docs.searches?.length ? [{ label: 'Delete a search…', icon: 'trash', run() { const which = el('select', { className: 'field' }, docs.searches.map((s) => el('option', { value: s.name, textContent: s.name }))); openDialog('Delete search', field('Search', which), 'Delete', () => saveDoc('searches', docs.searches.filter((s) => s.name !== which.value))); } }] : [])];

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
async function nearestShot(e) { const shots = await call('GET', 'events?kinds=screenshot'), best = shots.toSorted((a, b) => Math.abs(a.at - e.startedAt) - Math.abs(b.at - e.startedAt))[0]; if (!best) throw new Error('This session has no screenshots. Take them under Devices, Actions.'); const apart = (best.at - e.startedAt) / 1000; openDialog('Nearest screenshot', [el('p', { className: 'dim', textContent: `Taken ${Math.abs(apart).toFixed(1)} s ${apart < 0 ? 'before' : 'after'} this request was sent. Close in time does not mean one caused the other.` }), el('img', { className: 'shot', alt: 'Screenshot', src: `/api/image?id=${best.id}` })], 'Done', () => {}); }
const withPartner = (e, test) => { const p = findPartner(e, allEntries(), test); if (!p) throw new Error('No earlier request to this endpoint fits'); return compare(p, e); };
function contextItems() {
  const list = picked(), e = list[0], one = list.length === 1, http = one && e.kind === 'http', done = http && !e.held, path = e.path.split('?')[0], quoted = (v) => /\s/.test(v) ? `"${v}"` : v;
  const add = (term) => () => setSearch(`${search.value} ${term}`.trim()), word = one ? '' : ` ${number(list.length)}`;
  return [done && { label: 'Resend request', icon: 'resend', key: 'Ctrl+Enter', run: () => resend(e) }, done && { label: 'Edit and resend', icon: 'edit', key: 'E', run: () => editAndResend(e) }, done && '-',
    { label: one ? 'Copy URL' : `Copy${word} URLs`, icon: 'copy', key: 'Ctrl+C', run: () => copyUrls(list) }, one && { label: 'Copy method', icon: 'copy', run: () => copy(e.verb, 'Method copied') }, http && { label: 'Copy request headers', icon: 'copy', run: () => copyHeaders(e, 'request') }, http && { label: 'Copy request body', icon: 'copy', disabled: !e.requestSize, run: () => copyBody(e, 'request') },
    http && { label: 'Copy response headers', icon: 'copy', disabled: !e.status, run: () => copyHeaders(e, 'response') }, http && { label: 'Copy response body', icon: 'copy', disabled: !e.size, run: () => copyBody(e) }, !one && { label: `Copy${word} rows`, icon: 'copy', run: () => copyRows(list) }, '-',
    ...(http ? ['cURL', 'Fetch', 'Kotlin OkHttp', 'Kotlin Ktor'].map((name) => ({ label: `Copy as ${name}`, icon: 'code', key: name === 'cURL' ? 'Ctrl+Shift+C' : undefined, run: () => copySnippet(name, e) })) : []), http && { label: 'Copy as JSON', icon: 'code', run: async () => copy(JSON.stringify((await call('POST', 'har', { ids: [e.id] })).log.entries[0], null, 2), 'JSON copied') },
    { label: 'Copy as HAR', icon: 'code', run: async () => copy(await har(list), 'HAR copied') }, { label: one ? 'Export as HAR' : `Export${word} as HAR`, icon: 'download', run: () => exportHar(list) }, http && { label: 'Save response', icon: 'download', key: 'Ctrl+S', disabled: !e.size, run: () => saveResponse(e) }, '-',
    list.length === 2 && list.every((x) => x.kind === 'http') && { label: 'Compare selected', icon: 'split', run: () => compare(...[...list].sort((a, b) => a.n - b.n)) },
    done && { label: 'Compare with previous', icon: 'split', run: () => withPartner(e) }, done && { label: 'Compare with last successful', icon: 'split', run: () => withPartner(e, (x) => x.status >= 200 && x.status < 400) }, done && { label: 'Compare with pinned', icon: 'split', disabled: !allEntries().some((x) => x.pinned && x.kind === 'http' && x.id !== e.id), run: () => compare(allEntries().findLast((x) => x.pinned && x.kind === 'http' && x.id !== e.id), e) },
    done && (getBaseline() && getBaseline().id !== e.id ? { label: 'Compare with baseline', icon: 'split', run: () => compare(getBaseline(), e) } : { label: 'Set as baseline', icon: 'split', run: () => setBaseline(e) }), done && { label: 'Show repeated requests', icon: 'copy', disabled: !e.repeats, run: () => showOnly(e.repeats.ids, 'Repeated requests') }, '-',
    list.some((x) => x.kind === 'http') && { label: one ? 'Create bug report…' : `Create bug report from${word}…`, icon: 'alert', run: () => openReport(list) }, list.some((x) => x.kind === 'http') && { label: 'Replay requests…', icon: 'resend', run: () => openReplay(list) },
    one && { label: 'Show related logs', icon: 'terminal', run: () => relatedLogs(e) }, one && { label: 'Show logs before', icon: 'terminal', run: () => relatedLogs(e, 'before', 30) }, one && { label: 'Show logs after', icon: 'terminal', run: () => relatedLogs(e, 'after', 30) }, one && { label: 'Nearest screenshot', icon: 'view', run: () => nearestShot(e) }, '-',
    http && { label: 'Generate code…', icon: 'code', run: () => openGenerator(e) }, http && { label: 'Open in API Explorer', icon: 'tree', run: () => openEndpoint(e) }, one && { label: 'Open in new tab', icon: 'plus', run: () => inspectInTab(e) }, one && { label: 'Open beside', icon: 'split', run: () => openBeside(e) }, one && { label: 'Open in new window', icon: 'max', run: () => detach(e) }, one && { label: e.note || e.tags?.length ? 'Edit note and tags…' : 'Add note or tags…', icon: 'note', run: () => editNote(e) }, !one && { label: `Tag${word} requests…`, icon: 'note', run: () => tagMany(list) },
    ...exporters().map((x) => ({ label: x.name, icon: 'plug', run: async () => { const full = await Promise.all(list.slice(0, 1000).map((y) => x.permissions.length ? load(y) : y)), out = runExporter(x, full); saveFile(out.file, out.text, 'text/plain'); } })), ...contextActions().map((x) => ({ label: x.name, icon: 'plug', run: async () => copy(fill(x.entry.template, visibleTo(x, await load(e))), `${x.name}: copied`) })), '-',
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
  annotate(e);
  duplicates.update(e);
  // One new request can change what is known about the ones before it.
  fresh.add(e.id);
  entries.set(e.id, e);
  if (before?.repeats || duplicates.chains.get(duplicates.keyOf.get(e.id)?.loose)?.length > 1) for (const x of duplicates.chains.get(duplicates.keyOf.get(e.id).loose).slice(-50)) fresh.add(x.id);
  if (!hidden.has(e.id)) failedCount += !!e.failed - !!before?.failed;
  return before;
}
export function applyChanges(changed, removed) {
  for (const id of removed) {
    const e = entries.get(id);
    if (e?.failed && !hidden.has(id)) failedCount--;
    entries.delete(id);
    duplicates.remove(id);
    hidden.delete(id);
    grid.selected.delete(id);
    if (current()?.id === id) inspect();
  }
  if (removed.length) keepBeside((id) => entries.has(id));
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
  only = undefined;
  duplicates.configure(docs.duplicates, []);
  failedCount = 0;
  arrived = 0;
  for (const e of list) store(e);
  for (const id of hidden) if (!entries.has(id)) hidden.delete(id);
  if (current() && !entries.has(current().id)) inspect();
  keepBeside((id) => entries.has(id));
  sourcesChanged();
  refresh();
}

export function initTraffic(options) {
  ({ report, sources: showSources, sourcesChanged } = options);
  for (const [name, values] of Object.entries(prefs.filters)) for (const v of values) if (filters[name]) filters[name].add(v);
  if (!QUICK[prefs.quick]) remember({ quick: 'all' });
  grid.node.append(jump, none);
  buildQuick();
  $('requests').append(el('div', { className: 'toolbar', role: 'toolbar', 'aria-label': 'Traffic' }, dot, pauseButton, treeButton, el('span', { className: 'sep' }), el('div', { className: 'search' }, icon('search'), search, el('div', { className: 'after' }, clearSearch, el('kbd', { textContent: 'Ctrl F' }))), el('span', { className: 'space' }), filterButton,
    el('span', { className: 'sep last' }), iconBtn('trash', 'Clear traffic, keep pinned', clearTraffic, { className: 'danger', 'data-key': 'Ctrl+L' })), chipBox, quickBar, el('div', { className: 'listarea' }, tree, grid.node));
  if (prefs.tree) toggleTree(true);
  initInspector({ onClose: focusList, onContent: (content) => report({ content }) });
  applyLayout();
  onDoc('notes', annotateAll);
  onDoc('focus', () => setFocus(prefs.focus));
}
