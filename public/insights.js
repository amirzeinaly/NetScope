// The Insights page: numbers, charts, endpoints and repeated requests, all from the captured requests.
import { $, btn, el, icon, number, time, toast } from './ui.js';
import { call, field, line, openDialog, prefs, remember } from './lib.js';
import { bytes, check, count, dateTime, empty, head, loading, more, ms, na, percent, pick, table, tabs } from './kit.js';
import { compareSummaries, endpoints, series, summarize, tally } from './stats.js';
import { DUPLICATE_KINDS, DuplicateIndex, WINDOWS } from './duplicates.js';
import { describe, STATUSES, TYPES } from './entry.js';
import { docs, onDoc, saveDoc } from './docs.js';
import { allEntries, duplicates, setSearch, showOnly } from './traffic.js';
import { compare } from './compare.js';
import { analyses, runAnalysis } from './extensions.js';
import { currentTab, showTab } from './shell.js';

const REFRESH = 1500, RANGES = [['', 'Whole session'], ['60', 'Last minute'], ['300', 'Last 5 minutes'], ['900', 'Last 15 minutes'], ['3600', 'Last hour']];
let view = 'Overview', session = '', filter = { range: '', source: '', host: '', method: '', status: '', type: '' }, sessions = [], loaded = { list: [], index: undefined }, timer, other = { a: '', b: '' }, endpointQuery = '', run = 0;
const quote = (v) => /\s/.test(v) ? `"${v}"` : v;
const local = (at) => { const d = new Date(at), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
// The way from a number to the requests behind it. Only the current session is shown in Traffic.
function jump(term) {
  if (session) return toast('Open this session first, to see its requests in Traffic');
  const f = filter, own = [f.host && `host:${quote(f.host)}`, f.method && `method:${f.method}`, f.source && `source:${quote(f.source)}`, f.type && `type:${f.type}`].filter(Boolean);
  showOnly();
  setSearch([...own, term].filter(Boolean).join(' '));
  showTab('traffic');
}
async function fetchSession(id) { const list = (await call('GET', `session/summaries?id=${encodeURIComponent(id)}`)).map(describe), index = new DuplicateIndex(docs.duplicates); for (const e of list) index.update(e); return { list, index }; }
const base = () => session ? loaded : { list: allEntries(), index: duplicates };
function chosen() {
  const { list, index } = base(), f = filter, end = f.range && list.reduce((n, e) => Math.max(n, e.startedAt), 0);
  return { index, all: list, list: list.filter((e) => (!f.range || e.startedAt >= end - f.range * 1000) && (!f.source || e.from === f.source) && (!f.host || e.host === f.host) && (!f.method || e.verb === f.method) && (!f.status || e.group === f.status) && (!f.type || e.category === f.type)) };
}
const idsOf = (index, test) => new Set(index.groups().filter(test).flatMap((g) => g.ids));
const repeated = (index) => idsOf(index, (g) => g.kind !== 'similar' && g.kind !== 'polling');

/* Charts: thin bars drawn as plain elements, so they can be read, focused and clicked like buttons. */
function bars(title, { bins, step }, parts, label, term) {
  const top = Math.max(...bins.map((b) => parts.reduce((n, p) => n + (p.value(b) ?? 0), 0)), 0), width = 100 / bins.length;
  return el('figure', { className: 'chart' }, el('figcaption', {}, title, el('span', { className: 'dim', textContent: top ? `max ${label(top)}` : '' })), el('div', { className: 'plot', role: 'group', 'aria-label': title }, bins.map((b) => {
    const values = parts.map((p) => [p, p.value(b)]), known = values.some(([, v]) => v !== undefined);
    return el('button', { type: 'button', style: `width:${width}%`, disabled: !b.total, 'data-tip': `${new Date(b.at).toTimeString().slice(0, 8)} · ${known ? values.filter(([, v]) => v !== undefined).map(([p, v]) => `${p.name ? `${p.name} ` : ''}${p.label?.(v) ?? label(v)}`).join(' · ') : 'N/A'}`, 'aria-label': `${title} at ${new Date(b.at).toTimeString().slice(0, 8)}`, onclick: () => jump(`${term ?? ''} after:${local(b.at)} before:${local(b.at + step)}`.trim()) },
      values.map(([p, v]) => el('i', { className: p.color, style: `height:${top && v ? Math.max(2, v / top * 100) : 0}%` })));
  })), el('div', { className: 'axis dim' }, el('span', { textContent: bins.length ? new Date(bins[0].at).toTimeString().slice(0, 8) : '' }), el('span', { textContent: bins.length ? new Date(bins.at(-1).at + step).toTimeString().slice(0, 8) : '' })));
}
const ranked = (title, list, show, term, limit = 8) => { const top = Math.max(...list.map((x) => x.count), 1), rest = list.slice(limit).reduce((n, x) => n + x.count, 0); return el('figure', { className: 'chart' }, el('figcaption', { textContent: title }), list.length ? list.slice(0, limit).map((x) => el('button', { type: 'button', className: 'rank', onclick: () => jump(term(x.name)) }, el('span', { className: 'cut', title: x.name, textContent: show(x.name) }), el('span', { className: 'meter track' }, el('i', { style: `width:${x.count / top * 100}%` })), el('b', { textContent: number(x.count) }))) : el('p', { className: 'dim', textContent: 'N/A' }), rest > 0 && el('p', { className: 'dim small', textContent: `${number(rest)} more in ${list.length - limit} others` })); };

function overview({ list, index }) {
  const s = summarize(list, repeated(index)), line = series(list), stat = (label, value, term) => el(term ? 'button' : 'div', { className: 'stat', ...(term ? { type: 'button', onclick: () => jump(term) } : {}) }, el('span', { className: 'dim', textContent: label }), el('b', { textContent: value }));
  return [el('div', { className: 'stats' }, stat('Requests', count(s.total)), stat('Successful', count(s.ok)), stat('Failed', count(s.failed), s.failed ? 'is:failed' : ''), stat('Pending', count(s.pending), s.pending ? 'is:pending' : ''), stat('Cancelled', count(s.cancelled), s.cancelled ? 'is:cancelled' : ''), stat('Duplicates', count(s.duplicates), s.duplicates ? 'is:duplicate' : ''), stat('Success rate', percent(s.successRate)), stat('Error rate', percent(s.errorRate)),
    stat('Average', ms(s.average)), stat('Median (P50)', ms(s.median)), stat('P90', ms(s.p90)), stat('P95', ms(s.p95)), stat('P99', ms(s.p99)), stat('Upload', bytes(s.upload)), stat('Download', bytes(s.download)), stat('Requests per second', na(s.perSecond, (v) => v.toFixed(v < 10 ? 2 : 0)))),
  analyses().map((x) => { let found; try { found = runAnalysis(x, list.filter((e) => e.kind === 'http')); } catch (e) { return el('p', { className: 'bad', textContent: e.message }); } return el('details', {}, el('summary', { textContent: `${x.name}: ${number(found.length)} found` }), found.slice(0, 50).map((h) => el('button', { type: 'button', className: 'rank wide', textContent: h.text, onclick: () => { showOnly(found.map((y) => y.id), x.name); showTab('traffic'); } }))); }),
  el('div', { className: 'charts' }, bars('Requests', line, [{ name: 'OK', color: 'fill', value: (b) => b.total - b.failed }, { name: 'failed', color: 'bad', value: (b) => b.failed }], number), bars('Response time (P95)', line, [{ color: 'info', value: (b) => b.p95 }], time), bars('Error rate', line, [{ color: 'bad', value: (b) => b.errorRate }], percent, 'is:failed'), bars('Bandwidth', line, [{ name: 'down', color: 'fill', value: (b) => b.down }, { name: 'up', color: 'orange', value: (b) => b.up }], bytes),
    ranked('Status', tally(list.filter((e) => e.kind === 'http'), (e) => e.status), String, (v) => `status:${v}`), ranked('Method', tally(list.filter((e) => e.kind === 'http'), (e) => e.verb), String, (v) => `method:${v}`), ranked('Content type', tally(list.filter((e) => e.kind === 'http' && e.type), (e) => e.category), (v) => TYPES[v], (v) => `type:${v}`), ranked('Host', tally(list, (e) => e.host), String, (v) => `host:${quote(v)}`), ranked('Source', tally(list, (e) => e.from), String, (v) => `source:${quote(v)}`))];
}
const SORTS = { slowest: ['Slowest', 'p95'], called: ['Most called', 'count'], failed: ['Most failed', 'failed'], largest: ['Largest responses', 'largest'], bandwidth: ['Most bandwidth', 'bandwidth'], duplicated: ['Most duplicated', 'duplicates'], retried: ['Most retried', 'retries'], pending: ['Longest pending', 'pending'] };
function endpointTable({ list, index }) {
  const rows = endpoints(list, { duplicateIds: repeated(index), retryIds: idsOf(index, (g) => g.kind === 'retry' || g.kind === 'failing'), templates: docs.templates }), sort = prefs.endpointSort ?? 'slowest', box = el('div');
  const cols = [{ id: 'method', label: 'Method', value: (r) => r.method }, { id: 'host', label: 'Host', value: (r) => r.host, cls: 'dim' }, { id: 'path', label: 'Path', value: (r) => r.path, cls: 'mono wide' }, ...[['count', 'Calls', count], ['ok', 'OK', count], ['failed', 'Errors', count], ['average', 'Average', ms], ['min', 'Min', ms], ['max', 'Max', ms], ['p95', 'P95', ms], ['size', 'Total size', bytes], ['averageSize', 'Average size', bytes], ['largest', 'Largest', bytes], ['bandwidth', 'Bandwidth', bytes], ['duplicates', 'Duplicates', count], ['retries', 'Retries', count], ['pending', 'Pending', ms]].map(([id, label, show]) => ({ id, label, num: true, value: (r) => r[id], show: (r) => show(r[id]) }))];
  const draw = () => { const q = endpointQuery.toLowerCase(); box.replaceChildren(table({ label: 'Endpoints', columns: cols, rows: rows.filter((r) => `${r.method} ${r.host}${r.path}`.toLowerCase().includes(q)), sort: { id: SORTS[sort][1], down: true }, onOpen: (r) => jump(`method:${r.method} host:${r.host} endpoint:${quote(r.path)}`), none: 'No endpoints match' })); };
  draw();
  return [el('div', { className: 'bar' }, pick('Show first', Object.entries(SORTS).map(([id, [label]]) => [id, label]), sort, (v) => { remember({ endpointSort: v }); render(); }), el('input', { className: 'field', placeholder: 'Search endpoints', 'aria-label': 'Search endpoints', value: endpointQuery, oninput: (e) => { endpointQuery = e.target.value; draw(); } })), box];
}
function duplicateSettings() {
  const s = duplicates.settings, custom = !WINDOWS.includes(s.window), window = line(String(s.window), { type: 'number', min: 50 }), preset = pick('Time window', [...WINDOWS.map((w) => [w, w < 1000 ? `${w} ms` : `${w / 1000} s`]), ['', 'Custom']], custom ? '' : s.window, (v) => { if (v) window.value = v; }), query = line(s.query.join(', ')), headers = line(s.headers.join(', '), { placeholder: 'x-user-id' });
  let perSource = s.perSource;
  const names = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);
  openDialog('Repeated requests', [field('Time window', preset), field('Milliseconds', window), field('Ignored fields, in the URL and JSON bodies', query), field('Headers that must be the same', headers), check('Keep devices and apps apart', perSource, (v) => { perSource = v; })], 'Save', async () => { await saveDoc('duplicates', { window: Number(window.value), query: names(query.value), headers: names(headers.value), perSource }); });
}
function repeats({ list, index }) {
  const known = new Map(list.map((e) => [e.id, e])), groups = index.groups().filter((g) => g.ids.some((id) => known.has(id))), avoidable = groups.reduce((n, g) => n + g.avoidable, 0), sum = tally(groups, (g) => g.kind);
  const pathOf = (g) => { const u = URL.parse(g.url); return u ? u.host + u.pathname : g.url; }, compareGroup = (g) => { const [a, b] = g.ids.slice(0, 2).map((id) => known.get(id)); return compare({ ...a, session: session || undefined }, { ...b, session: session || undefined }); };
  return [el('div', { className: 'bar' }, el('p', { className: 'grow' }, groups.length ? `${number(groups.length)} groups: ${sum.map((x) => `${number(x.count)} ${DUPLICATE_KINDS[x.name][0].toLowerCase()}`).join(', ')}. ` : '', avoidable > 0 && el('b', { textContent: `About ${bytes(avoidable)} could be saved.` })), !session && check('Group them in Traffic', !!prefs.groupDuplicates, (on) => { remember({ groupDuplicates: on }); showOnly(); }), btn([icon('settings'), 'Rules…'], duplicateSettings)),
    table({ label: 'Repeated requests', rows: groups, sort: { id: 'count', down: true }, none: 'No repeated requests found', columns: [{ id: 'kind', label: 'Kind', value: (g) => g.kind, show: (g) => el('span', { 'data-tip': DUPLICATE_KINDS[g.kind][1], className: ['retry', 'failing'].includes(g.kind) ? 'warn' : g.kind === 'polling' ? 'dim' : '', textContent: DUPLICATE_KINDS[g.kind][0] }) }, { id: 'method', label: 'Method', value: (g) => g.method }, { id: 'url', label: 'Endpoint', value: pathOf, cls: 'mono wide' }, { id: 'count', label: 'Times', num: true, value: (g) => g.count, show: (g) => count(g.count) }, { id: 'bytes', label: 'Total size', num: true, value: (g) => g.bytes, show: (g) => bytes(g.bytes) }, { id: 'average', label: 'Average', num: true, value: (g) => g.average, show: (g) => ms(g.average) }, { id: 'first', label: 'First', value: (g) => g.first, show: (g) => dateTime(g.first).slice(11) }, { id: 'last', label: 'Last', value: (g) => g.last, show: (g) => dateTime(g.last).slice(11) }, { id: 'avoidable', label: 'Avoidable', num: true, value: (g) => g.avoidable, show: (g) => g.avoidable ? bytes(g.avoidable) : '' }],
      onOpen: (g) => { if (session) return compareGroup(g).catch((e) => toast(e.message, { bad: true })); showOnly(g.ids, DUPLICATE_KINDS[g.kind][0]); showTab('traffic'); }, actions: (g) => btn('Compare', () => compareGroup(g), { className: 'btn small' }) })];
}
async function sessionDiff() {
  const box = el('div'), choose = (key) => pick(`Session ${key.toUpperCase()}`, [['', 'Choose a session…'], ...sessions.map((s) => [s.id, `${s.name} (${number(s.requests)})`])], other[key], (v) => { other[key] = v; show(); });
  async function show() {
    if (!other.a || !other.b) return box.replaceChildren(empty('split', 'Choose two sessions', 'Both are read from disk, so long ones take a moment.'));
    box.replaceChildren(loading());
    try {
      const [a, b] = await Promise.all([other.a, other.b].map(async (id) => { const { list, index } = await fetchSession(id); return summarize(list, repeated(index)); })), format = { average: ms, p95: ms, download: bytes, upload: bytes, errorRate: percent };
      box.replaceChildren(table({ label: 'Session comparison', rows: compareSummaries(a, b), columns: [{ id: 'label', label: 'Measure', value: (r) => r.label }, ...['a', 'b'].map((k) => ({ id: k, label: k.toUpperCase(), num: true, value: (r) => r[k], show: (r) => (format[r.key] ?? count)(r[k]) })), { id: 'change', label: 'Change', num: true, value: (r) => r.change, show: (r) => r.change === undefined ? 'N/A' : el('span', { className: !r.change || r.key === 'total' ? '' : r.change > 0 ? 'bad' : 'ok', textContent: `${r.change > 0 ? '+' : r.change < 0 ? '−' : ''}${(format[r.key] ?? count)(Math.abs(r.change))}${r.ratio === undefined || !r.change ? '' : ` (${r.ratio > 0 ? '+' : ''}${Math.round(r.ratio * 100)}%)`}` }) }] }));
    } catch (e) { box.replaceChildren(empty('alert', 'Could not compare', e.message)); }
  }
  show();
  return [el('div', { className: 'bar' }, choose('a'), choose('b')), box];
}
async function render() {
  clearTimeout(timer);
  const page = $('insights'), mine = ++run, focus = document.activeElement?.closest('#insights') && document.activeElement.getAttribute('aria-label'), top = page.scrollTop, data = chosen(), options = (pickOf, order) => { const found = new Set(data.all.map(pickOf).filter(Boolean)); return [['', 'All'], ...(order ? order.filter((v) => found.has(v)) : [...found].sort())]; };
  const set = (key) => (v) => { filter[key] = v; render(); }, named = (label, key, pickOf, order, names) => el('label', {}, label, pick(label, options(pickOf, order).map((o) => Array.isArray(o) ? o : [o, names?.[o] ?? o]), filter[key], set(key)));
  const content = view === 'Compare sessions' ? await sessionDiff() : !data.all.length ? [empty('activity', 'Nothing to measure yet', 'Numbers appear as soon as there is traffic.', btn('Go to Traffic', () => showTab('traffic'), { className: 'btn primary' }))] : view === 'Endpoints' ? endpointTable(data) : view === 'Repeated requests' ? repeats(data) : overview(data);
  if (mine !== run) return;
  page.replaceChildren(el('div', { className: 'wide-page' }, head('Insights'), el('div', { className: 'bar wrap' }, tabs('Insights', ['Overview', 'Endpoints', 'Repeated requests', 'Compare sessions'], view, (v) => { view = v; render(); })),
    view !== 'Compare sessions' && el('div', { className: 'filters-row' }, el('label', {}, 'Session', pick('Session', [['', 'Current session'], ...sessions.filter((s) => s.requests).map((s) => [s.id, s.name])], session, async (v) => { session = v; if (v) { page.append(loading()); loaded = await fetchSession(v); } render(); })), el('label', {}, 'Time', pick('Time', RANGES, filter.range, set('range'))), named('Source', 'source', (e) => e.from), named('Host', 'host', (e) => e.host), named('Method', 'method', (e) => e.verb), named('Status', 'status', (e) => e.group, STATUSES), named('Type', 'type', (e) => e.category, undefined, TYPES)), content));
  page.scrollTop = top;
  if (focus) page.querySelector(`[aria-label="${CSS.escape(focus)}"]`)?.focus();
  // Live numbers, but never while someone is choosing or typing.
  if (!session && view === 'Overview') timer = setTimeout(function again() { if (currentTab() !== 'insights') return; if (document.activeElement?.closest('#insights select, #insights input') || page.querySelector(':hover:is(button)')) { timer = setTimeout(again, REFRESH); return; } render(); }, REFRESH);
}
export async function showInsights() { sessions = await call('GET', 'sessions').catch(() => []); if (session && !sessions.some((s) => s.id === session)) session = ''; await render(); }
export function openInsights(tab) { view = tab; showTab('insights'); }
export function initInsights() { onDoc('duplicates', () => { if (currentTab() === 'insights') render(); }); }
