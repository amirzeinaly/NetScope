// The API Explorer: endpoints seen in traffic or imported files, what they answer, and how that changes over time.
import { $, btn, el, icon, iconBtn, menu, number, toast } from './ui.js';
import { area, call, field, line, openDialog, pickJson, prefs, remember, saveFile } from './lib.js';
import { bytes, check, count, dateTime, empty, head, loading, ms, pick, plural, table, tabs } from './kit.js';
import { endpoints } from './stats.js';
import { diffEndpoint, LEVELS, nullable, pathParameters, patternOf, toJsonSchema, typesOf } from './schema.js';
import { isService } from './services.js';
import { openGenerator } from './generate.js';
import { compare } from './compare.js';
import { openApi, postman } from './codegen.js';
import { differences, itemsFor, matchCollection, readCollection } from './collection.js';
import { createRedactor } from './redact.js';
import { docs, onDoc, saveDoc, saveItem } from './docs.js';
import { allEntries, reveal, showOnly } from './traffic.js';
import { describe } from './entry.js';
import { currentTab, setBadge, showTab } from './shell.js';
import { blockRule, editAndResend, load } from './actions.js';

const SAMPLES = 200, shut = new Set();
let rows = [], chosen, tab = 'Overview', filter = { text: '', method: '', host: '', status: '', favorite: false, changed: false }, shapes, against = 'baseline', sessions = [], mine = 0;
const about = (id) => docs.explorer?.[id] ?? {}, note = (id, change) => { const next = { ...about(id), ...change }; for (const [k, v] of Object.entries(next)) if ((!v && v !== false) || (Array.isArray(v) && !v.length)) delete next[k]; return saveItem('explorer', id, Object.keys(next).length ? next : undefined); };
const groupOf = (r) => { const first = r.path.split('/').filter((p) => p && !/^(api|v\d+)$/i.test(p))[0] ?? ''; return `/${first}`; }, groupName = (host, g) => docs.explorer?.[`group ${host}${g}`]?.name ?? g;
// Hosts of tools inside the app are left out until asked for. The user's own choice for a host wins.
const isHidden = (host) => about(`host ${host}`).hidden ?? isService(host);
function visible() { const q = filter.text.toLowerCase(); return rows.filter((r) => (prefs.explorerServices || filter.host || !isHidden(r.host)) && (!filter.changed || drift.has(r.id)) && (!filter.method || r.method === filter.method) && (!filter.host || r.host === filter.host) && (!filter.status || r.statuses.some((s) => s.name[0] === filter.status)) && (!filter.favorite || about(r.id).favorite) && `${r.id} ${about(r.id).notes ?? ''} ${(about(r.id).tags ?? []).join(' ')}`.toLowerCase().includes(q)); }
const fetchShapes = (ids, session) => call('POST', 'shapes', { ids: ids.slice(-SAMPLES), session });
const redactor = () => createRedactor(docs.redaction);

async function select(r) { chosen = r; shapes = undefined; const run = ++mine; draw(); try { const s = await fetchShapes(r.ids); if (run === mine) { shapes = s; drawDetail(); } } catch (e) { toast(e.message, { bad: true }); } }
const ORDERS = { name: ['By name'], count: ['Most calls', (r) => r.count], average: ['Slowest', (r) => r.average ?? -1], failed: ['Most errors', (r) => r.failed], last: ['Latest', (r) => r.last] };
const COLOR = { Warning: 'warn', 'Potentially breaking': 'orange', 'Confirmed breaking': 'bad' };
function tree(list) {
  const by = ORDERS[prefs.explorerOrder]?.[1], top = (items) => items.reduce((n, x) => Math.max(n, by(x)), -Infinity);
  // Groups and hosts go by the endpoint in them that comes first.
  const sorted = (groups) => groups.sort(([a, x], [b, y]) => (by ? top(y) - top(x) : 0) || (a < b ? -1 : 1));
  const hide = (host) => iconBtn('x', `Hide ${host}`, async () => { await note(`host ${host}`, { hidden: true }); toast(`${host} is hidden. “Tools” shows it again.`, { undo: () => saveItem('explorer', `host ${host}`, undefined) }); }, { className: 'small' });
  const branch = (key, label, n, children, action) => el('div', { className: 'branch' }, el('div', { className: 'twig' }, el('button', { type: 'button', className: 'twig-open', 'aria-expanded': String(!shut.has(key)), onclick: () => { if (!shut.delete(key)) shut.add(key); draw(); } }, icon(shut.has(key) ? 'right' : 'down'), el('span', { className: 'cut', textContent: label }), el('span', { className: 'dim', textContent: number(n) })), action), !shut.has(key) && el('div', { className: 'leaves' }, children));
  return sorted([...Map.groupBy(list, (r) => r.host)]).map(([host, items]) => branch(host, host, items.length, sorted([...Map.groupBy(items, groupOf)]).map(([g, own]) => branch(host + g, groupName(host, g), own.length, own.sort((a, b) => (by ? by(b) - by(a) : 0) || (a.path < b.path ? -1 : 1)).map((r) => el('button', { type: 'button', className: `leaf ${r.id === chosen?.id ? 'sel' : ''}`, 'aria-current': r.id === chosen?.id ? 'true' : undefined, title: r.id, onclick: () => select(r) }, el('span', { className: `verb ${r.method}`, textContent: r.method }), el('span', { className: 'cut mono', textContent: r.path }), about(r.id).favorite && icon('pin'), driftMark(r), el('span', { className: 'grow' }), r.failed > 0 && el('span', { className: 'bad small', title: `${number(r.failed)} failed`, textContent: number(r.failed) }), el('span', { className: `small ${r.average >= 1000 ? 'warn' : 'dim'}`, title: 'Average time', textContent: ms(r.average) }), el('span', { className: 'dim small calls', title: `${plural(r.count, 'call')}`, textContent: `${number(r.count)}×` }))), iconBtn('edit', 'Rename group', () => { const name = line(groupName(host, g)); openDialog('Rename group', field('Name', name), 'Save', () => saveItem('explorer', `group ${host}${g}`, name.value.trim() && name.value.trim() !== g ? { name: name.value.trim() } : undefined)); }, { className: 'small' }))), hide(host)));
}
const typeText = (s) => `${typesOf(s).join(' | ') || 'null'}${nullable(s) && typesOf(s).length ? ' | null' : ''}`;
function shapeRows(shape, path = '', depth = 0, parent) {
  const own = path ? [{ path, depth, type: typeText(shape), always: !parent || shape.count === (parent.types.object ?? 0), example: shape.examples?.[0], format: Object.keys(shape.formats ?? {}).filter((f) => f !== 'text').join(', ') }] : [];
  return [...own, ...Object.entries(shape.props ?? {}).flatMap(([k, v]) => shapeRows(v, k, depth + (path ? 1 : 0), shape)), ...(shape.items?.count ? shapeRows(shape.items, '[ ]', depth + (path ? 1 : 0)) : [])];
}
const shapeTable = (label, shape) => shape?.count ? el('section', {}, el('h2', {}, label, el('span', { className: 'dim small', textContent: ` from ${plural(shape.count, 'sample')}` })), el('div', { className: 'table-box' }, el('table', {}, el('thead', {}, el('tr', {}, ['Field', 'Type', 'Seen', 'Example'].map((t) => el('th', { textContent: t })))), el('tbody', {}, shapeRows(shape).slice(0, 500).map((r) => el('tr', {}, el('td', { className: 'mono', style: `padding-left:${12 + r.depth * 18}px`, textContent: r.path }), el('td', {}, r.type, r.format && el('span', { className: 'dim', textContent: ` ${r.format}` })), el('td', { className: r.always ? '' : 'warn', textContent: r.always ? 'Always' : 'Sometimes' }), el('td', { className: 'mono dim cut', title: r.example, textContent: r.example ?? '' }))))))) : undefined;
function overview(r) {
  const own = about(r.id), known = new Map(allEntries().map((e) => [e.id, e])), items = r.ids.map((id) => known.get(id)).filter(Boolean), query = new Map(), parts = new Map();
  for (const e of items) { const u = URL.parse(e.url); for (const [k, v] of u?.searchParams ?? []) query.set(k, [...new Set([...(query.get(k) ?? []), v])].slice(0, 4)); for (const [k, v] of Object.entries(pathParameters(r.path, u?.pathname ?? ''))) parts.set(k, [...new Set([...(parts.get(k) ?? []), v])].slice(0, 4)); }
  const facts = (rows) => el('dl', { className: 'facts' }, rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, v)])), values = (m) => [...m].map(([k, v]) => [k, el('span', { className: 'mono', textContent: v.join(', ') })]);
  return [facts([['URL', el('span', { className: 'mono', textContent: `${r.host}${r.path}` })], ['Calls', count(r.count)], ['Last called', dateTime(r.last)], ['Statuses', r.statuses.map((s) => `${s.name} (${number(s.count)})`).join(', ') || 'N/A'], ['Average duration', ms(r.average)], ['P95 duration', ms(r.p95)], ['Average size', bytes(r.averageSize)]]), parts.size > 0 && [el('h2', { textContent: 'Path parameters' }), facts(values(parts))], query.size > 0 && [el('h2', { textContent: 'Query parameters' }), facts(values(query))],
    el('h2', { textContent: 'Headers' }), shapes ? facts([['Request', el('span', { className: 'mono', textContent: shapes.requestHeaders.join(', ') || 'None' })], ['Response', el('span', { className: 'mono', textContent: shapes.responseHeaders.join(', ') || 'None' })]]) : loading(), own.notes && [el('h2', { textContent: 'Notes' }), el('p', { className: 'notes', dir: 'auto', textContent: own.notes })]];
}
const schemaView = () => !shapes ? [loading()] : [el('p', { className: 'dim', textContent: 'Learned from captured answers. “Always” means in every sample so far, not that the API promises it.' }), shapeTable('Request', shapes.request), ...Object.entries(shapes.responses).map(([status, s]) => shapeTable(`Response ${status}`, s)), !shapes.request.count && !Object.values(shapes.responses).some((s) => s.count) && empty('code', 'No JSON was seen', 'This endpoint has not sent or received JSON yet.')];
const versions = (r) => docs.schemas?.[r.id]?.versions ?? [], ignored = (r) => docs.schemas?.[r.id]?.ignore ?? [], saveSchema = (r, change) => saveItem('schemas', r.id, { versions: versions(r), ignore: ignored(r), ...change });
async function changes(r) {
  if (!shapes) return [loading()];
  const all = versions(r), base = all.find((v) => v.baseline), twins = rows.filter((x) => x.method === r.method && x.path === r.path && x.host !== r.host), options = [['baseline', base ? `Baseline: ${base.name}` : 'Baseline (none yet)'], ...all.filter((v) => !v.baseline).map((v) => [`v ${v.id}`, `Version: ${v.name}`]), ...twins.map((t) => [`h ${t.id}`, `Other host: ${t.host}`]), ...sessions.map((s) => [`s ${s.id}`, `Session: ${s.name}`])];
  let before, right = shapes, contract = false;
  if (against === 'baseline') { before = base?.shapes; contract = !!base?.contract; } else if (against.startsWith('v ')) before = all.find((v) => v.id === against.slice(2))?.shapes; else if (against.startsWith('h ')) { const t = rows.find((x) => x.id === against.slice(2)); before = t && await fetchShapes(t.ids); } else { const id = against.slice(2), list = (await call('GET', `session/summaries?id=${id}`)).map(describe), found = endpoints(list, { templates: docs.templates }).find((x) => x.id === r.id); before = found ? await fetchShapes(found.ids, id) : undefined; }
  // Older calls would hide a field that is gone, because they still have it.
  if (against === 'baseline' && base) { const ids = since(r, base); if (ids.length) right = await fetchShapes(ids); }
  const found = before ? diffEndpoint(before, right, { contract, ignore: ignored(r) }) : [], level = { Informational: 'dim', Warning: 'warn', 'Potentially breaking': 'orange', 'Confirmed breaking': 'bad' };
  const save = (baseline) => { const name = line(dateTime(Date.now())); let agreed = false; openDialog(baseline ? 'Save as baseline' : 'Save version', [field('Name', name), baseline && check('This is an agreed contract', false, (v) => { agreed = v; }, 'Only then are breaking changes reported as confirmed')], 'Save', () => saveSchema(r, { versions: [...all.map((v) => baseline ? { ...v, baseline: false } : v), { id: String(Date.now()), name: name.value.trim() || dateTime(Date.now()), at: Date.now(), baseline, contract: agreed, shapes: { request: shapes.request, responses: shapes.responses } }] })); };
  return [el('div', { className: 'bar wrap' }, pick('Compare with', options, against, (v) => { against = v; drawDetail(); }), btn(base ? 'Accept as new baseline…' : 'Save as baseline…', () => save(true), { className: 'btn primary' }), btn('Save version…', () => save(false))),
    before ? found.length ? table({ label: 'Schema changes', rows: found, columns: [{ id: 'level', label: 'Importance', value: (c) => Object.keys(level).indexOf(c.level), show: (c) => el('span', { className: level[c.level], textContent: c.level }) }, { id: 'where', label: 'In', value: (c) => c.where }, { id: 'path', label: 'Path', cls: 'mono wide', value: (c) => c.path }, { id: 'kind', label: 'Change', value: (c) => c.kind, show: (c) => el('span', { title: c.note, textContent: c.note ? `${c.kind} · ${c.note}` : c.kind }) }, { id: 'before', label: 'Before', value: (c) => c.before ?? 'Missing', show: (c) => el('span', { title: c.beforeExample, textContent: `${c.before ?? 'Missing'}${c.beforeExample ? ` (${c.beforeExample.slice(0, 30)})` : ''}` }) }, { id: 'after', label: 'Now', value: (c) => c.after ?? 'Missing', show: (c) => el('span', { title: c.afterExample, textContent: `${c.after ?? 'Missing'}${c.afterExample ? ` (${c.afterExample.slice(0, 30)})` : ''}` }) }, { id: 'first', label: 'First seen', value: (c) => c.first, show: (c) => dateTime(c.first) }, { id: 'last', label: 'Last seen', value: (c) => c.last, show: (c) => dateTime(c.last) }, { id: 'count', label: 'Samples', num: true, value: (c) => c.count }], sort: { id: 'level', down: true }, actions: (c) => btn('Ignore', () => saveSchema(r, { ignore: [...ignored(r), c.path.replaceAll('[*]', '[*]')] }), { className: 'btn small', 'data-tip': 'Never report this field again' }) }) : el('p', { className: 'ok', textContent: 'No changes. Only answers with the same status are compared.' }) : empty('split', 'Nothing to compare with yet', 'Save the current shape as a baseline. Later answers are compared with it.'),
    ignored(r).length > 0 && el('p', { className: 'dim' }, `Ignored: ${ignored(r).join(', ')} `, el('button', { type: 'button', className: 'link', textContent: 'Report them again', onclick: () => saveSchema(r, { ignore: [] }) })),
    all.length > 0 && [el('h2', { textContent: 'History' }), table({ label: 'Saved schemas', rows: all.toReversed(), columns: [{ id: 'name', label: 'Name', cls: 'wide', value: (v) => v.name, show: (v) => el('span', {}, `${v.name} `, v.baseline && el('span', { className: 'tag on', textContent: 'Baseline' }), v.contract && el('span', { className: 'tag', textContent: 'Contract' })) }, { id: 'at', label: 'Saved', value: (v) => v.at, show: (v) => dateTime(v.at) }], actions: (v) => iconBtn('trash', 'Delete version', () => saveSchema(r, { versions: all.filter((x) => x !== v) }), { className: 'danger' }) })]];
}
/* Watching saved baselines. New answers are compared with them in the background, so nobody has to look. */
const drift = new Map(), checked = new Map(), WATCH_MS = 3000;
const baselineOf = (r) => versions(r).find((v) => v.baseline);
// The finished calls after a baseline was saved. What a rule changed says nothing about the server.
function since(r, base) { const known = new Map(allEntries().map((e) => [e.id, e])); return r.ids.filter((id) => { const e = known.get(id); return e && e.startedAt > base.at && e.status && !e.mocked && !e.edited; }); }
const worst = (found) => LEVELS[Math.max(...found.map((c) => LEVELS.indexOf(c.level)))];
function driftMark(r) { const found = drift.get(r.id); return found && el('span', { className: `drift ${COLOR[worst(found)]}`, title: `${plural(found.length, 'change')} since the baseline. ${worst(found)}: ${found.slice(0, 3).map((c) => `${c.kind} ${c.path}`).join(', ')}` }, icon('alert')); }
let seen = '';
async function watch() {
  const list = allEntries(), now = `${list.length} ${list.at(-1)?.id} ${list.reduce((n, e) => n + !!e.status, 0)}`;
  if (now === seen) return;
  seen = now;
  const shown = currentTab() === 'explorer', based = Object.entries(docs.schemas ?? {}).some(([, x]) => x.versions?.some((v) => v.baseline));
  try {
    if (!shown && !based) return void (drift.size && (drift.clear(), tell()));
    const all = endpoints(list, { templates: docs.templates }), fresh = [];
    for (const id of drift.keys()) if (!all.some((r) => r.id === id)) { drift.delete(id); checked.delete(id); }
    for (const r of all) {
      const base = baselineOf(r);
      if (!base) { drift.delete(r.id); checked.delete(r.id); continue; }
      const ids = since(r, base), key = `${base.id} ${base.contract} ${ignored(r).join()} ${ids.length} ${ids.at(-1)}`;
      if (checked.get(r.id) === key) continue;
      const found = ids.length ? diffEndpoint(base.shapes, await fetchShapes(ids), { contract: base.contract, ignore: ignored(r) }).filter((c) => c.level !== 'Informational') : [];
      checked.set(r.id, key);
      if (!found.length) { drift.delete(r.id); continue; }
      if (!drift.has(r.id)) fresh.push(r);
      drift.set(r.id, found);
    }
    if (fresh.length) toast(fresh.length === 1 ? `${fresh[0].method} ${fresh[0].path} answers differently than its baseline` : `${plural(fresh.length, 'endpoint')} answer differently than their baselines`, { ms: 8000, action: ['Show', () => { tab = 'Changes'; against = 'baseline'; if (fresh.length === 1) chosen = fresh[0]; else filter.changed = true; showTab('explorer'); }] });
    if (shown && currentTab() === 'explorer') { rows = all; if (chosen) chosen = rows.find((r) => r.id === chosen.id) ?? chosen; relist?.(); }
    tell();
  } catch (e) { console.warn('Watching baselines failed', e.message); }
}
async function keepWatching() { const began = performance.now(); await watch(); setTimeout(keepWatching, Math.max(WATCH_MS, (performance.now() - began) * 20)); }
const tell = () => setBadge('explorer', drift.size, 'changed', { warn: true });
// One step for everything on screen, because saving baselines one by one is not done by anyone.
async function baselineAll(list) {
  const todo = list.filter((r) => !baselineOf(r));
  if (!todo.length) throw new Error('Every endpoint shown here has a baseline already');
  openDialog('Watch for changes', el('p', { textContent: `Saves what ${plural(todo.length, 'endpoint')} without a baseline answered so far. NetScope then marks the ones whose later answers lose a field or change a type.` }), 'Save baselines', async () => {
    const next = { ...docs.schemas }, at = Date.now();
    let saved = 0;
    for (const r of todo) {
      const s = await fetchShapes(r.ids);
      if (!s.request.count && !Object.values(s.responses).some((x) => x.count)) continue;
      next[r.id] = { versions: [...versions(r), { id: `${at}-${saved++}`, name: dateTime(at), at, baseline: true, contract: false, shapes: { request: s.request, responses: s.responses } }], ignore: ignored(r) };
    }
    if (!saved) throw new Error('None of them has sent or received JSON yet');
    await saveDoc('schemas', next);
    toast(`Watching ${plural(saved, 'endpoint')}`);
  });
}

function examples(r) { const known = new Map(allEntries().map((e) => [e.id, e])), items = r.ids.map((id) => known.get(id)).filter(Boolean).toReversed(); return [table({ label: 'Calls', rows: items, columns: [{ id: 'at', label: 'Time', value: (e) => e.startedAt, show: (e) => dateTime(e.startedAt) }, { id: 'status', label: 'Status', value: (e) => e.status, show: (e) => el('span', { className: e.failed ? 'bad' : 'ok', textContent: e.status ?? e.group }) }, { id: 'url', label: 'URL', cls: 'mono wide', value: (e) => e.path }, { id: 'duration', label: 'Time', num: true, value: (e) => e.duration, show: (e) => ms(e.duration) }, { id: 'size', label: 'Size', num: true, value: (e) => e.size, show: (e) => bytes(e.size) }], onOpen: (e) => reveal(e.id) })]; }

/* A Postman collection next to the traffic */
const importCollection = () => pickJson('.json,application/json', async (json) => { const c = readCollection(json); await saveDoc('collection', c); chosen = undefined; draw(); toast(`${plural(c.items.length, 'request')} imported from ${c.name}. Only names and types were kept.`, { ms: 5000 }); });
const collectionMenu = () => [{ label: 'Compare all', icon: 'split', run: () => { chosen = undefined; draw(); } }, { label: 'Import another…', icon: 'code', run: importCollection }, { label: 'Remove', icon: 'trash', run: async () => { const old = docs.collection; await saveDoc('collection', null); toast('Collection removed', { undo: () => saveDoc('collection', old) }); } }];
const collectionButton = () => btn([icon('code'), 'Collection…'], (e) => docs.collection ? menu(collectionMenu(), undefined, e.currentTarget) : importCollection(), { 'data-tip': docs.collection ? docs.collection.name : 'Import a Postman collection and see what calls leave out' });
// What a rule changed is neither what the sender meant nor what the server answered.
const honest = (r) => { const known = new Map(allEntries().map((e) => [e.id, e])); return r.ids.filter((id) => { const e = known.get(id); return e && !e.mocked && !e.edited; }); };
const LEVEL = { Warning: 'warn', Informational: 'dim' };
async function collectionTab(r) {
  if (!docs.collection) return [empty('code', 'No collection yet', 'Import a Postman collection to see which parameters calls leave out.', btn('Import collection…', importCollection, { className: 'btn primary' }))];
  const items = itemsFor(docs.collection, r, docs.templates), ids = honest(r);
  if (!items.length) return [empty('code', 'Not in the collection', `${docs.collection.name} has no request for this endpoint.`)];
  if (!ids.length) return [empty('code', 'Nothing to compare', 'All calls were mocked or edited.')];
  const seen = await fetchShapes(ids);
  return [items.length > 1 && el('p', { className: 'warn', textContent: 'Several requests of the collection fit this endpoint. Each is compared.' }), ...items.flatMap((item) => [el('h2', { dir: 'auto', textContent: item.name }), table({ label: 'Differences from the collection', rows: differences(item, seen), none: 'No differences', sort: { id: 'level' }, columns: [{ id: 'level', label: 'Importance', value: (c) => Object.keys(LEVEL).indexOf(c.level), show: (c) => el('span', { className: LEVEL[c.level], textContent: c.level }) }, { id: 'from', label: 'Sender', value: (c) => c.from }, { id: 'where', label: 'In', value: (c) => c.where }, { id: 'path', label: 'Name', cls: 'mono wide', value: (c) => c.path }, { id: 'kind', label: 'Difference', value: (c) => c.kind }, { id: 'note', label: 'Note', value: (c) => c.note ?? '' }] })]), el('p', { className: 'dim', textContent: 'A difference may also mean that the collection is out of date.' })];
}
async function collectionOverview() {
  const found = matchCollection(docs.collection, rows, docs.templates), list = [];
  for (const { item, matches } of found) {
    const missing = new Set();
    for (const { endpoint } of matches) { const ids = honest(endpoint); if (ids.length) for (const d of differences(item, await fetchShapes(ids))) if (d.level === 'Warning') missing.add(`${d.from}: ${d.path} (${d.where}, ${d.kind.toLowerCase()})`); }
    list.push({ item, row: matches[0]?.endpoint, calls: matches.reduce((n, m) => n + m.endpoint.count, 0), missing: [...missing] });
  }
  return [el('h2', { dir: 'auto', textContent: docs.collection.name }), el('p', { className: 'dim', textContent: `${number(list.filter((x) => x.row).length)} of ${plural(list.length, 'request')} captured` }), table({ label: 'Requests of the collection', rows: list, sort: { id: 'missing', down: true }, onOpen: (x) => { if (!x.row) return toast('No call to this endpoint was captured yet'); tab = 'Collection'; select(x.row); }, columns: [{ id: 'method', label: 'Method', value: (x) => x.item.method }, { id: 'path', label: 'Path', cls: 'mono wide', value: (x) => x.item.path }, { id: 'name', label: 'Name', value: (x) => x.item.name }, { id: 'calls', label: 'Calls', num: true, value: (x) => x.calls }, { id: 'missing', label: 'Check', value: (x) => x.missing.length, show: (x) => el('span', { className: x.missing.length ? 'warn' : 'dim', title: x.missing.join('\n'), textContent: x.missing.length ? `${x.missing[0]}${x.missing.length > 1 ? ` +${x.missing.length - 1}` : ''}` : x.row ? 'OK' : 'Not captured' }) }] })];
}

/* Export */
async function collect(list) {
  const out = [], known = new Map(allEntries().map((e) => [e.id, e]));
  for (const r of list) { const s = await fetchShapes(r.ids), items = r.ids.map((id) => known.get(id)).filter(Boolean); out.push({ ...r, origin: new URL(items[0]?.url ?? `https://${r.host}`).origin, entries: items, shapes: s, statuses: r.statuses.map((x) => x.name), requestText: s.requestText, responseTexts: s.responseTexts, notes: about(r.id).notes }); }
  return out;
}
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function documentation(list, html) {
  const r = redactor(), h = (n, t) => html ? `<h${n}>${escape(t)}</h${n}>` : `${'#'.repeat(n)} ${t}\n`, p = (t) => html ? `<p>${escape(t)}</p>` : `${t}\n`, code = (t) => html ? `<pre>${escape(t)}</pre>` : `\`\`\`json\n${t}\n\`\`\`\n`, cell = (t) => html ? `<td>${escape(t)}</td>` : ` ${String(t).replaceAll('|', '\\|')} |`, fields = (s) => { const all = shapeRows(s).slice(0, 300), row = (c) => html ? `<tr>${c.map(cell).join('')}</tr>` : `|${c.map(cell).join('')}`; return all.length ? (html ? `<table><tr><th>Field</th><th>Type</th><th>Seen</th></tr>${all.map((x) => row([`${'  '.repeat(x.depth)}${x.path}`, x.type, x.always ? 'always' : 'sometimes'])).join('')}</table>` : `| Field | Type | Seen |\n|---|---|---|\n${all.map((x) => row([`${'· '.repeat(x.depth)}\`${x.path}\``, x.type, x.always ? 'always' : 'sometimes'])).join('\n')}\n`) : ''; };
  const body = [h(1, 'API documentation'), p('Draft made from captured traffic. Fields and types are observations, not a contract. Sensitive values are hidden.'), ...list.flatMap((e) => [h(2, `${e.method} ${e.path}`), p(`${e.origin} · ${plural(e.entries.length, 'call')} seen · ${e.statuses.join(', ')}`), e.notes ? p(e.notes) : '', e.shapes.request.count ? h(3, 'Request') + fields(e.shapes.request) : '', ...Object.entries(e.shapes.responses).filter(([, s]) => s.count).flatMap(([status, s]) => [h(3, `Response ${status}`), fields(s), e.responseTexts?.[status] ? code(r.text(e.responseTexts[status]).slice(0, 4000)) : ''])])].filter(Boolean).join('\n');
  return html ? `<!doctype html><html lang="en"><meta charset="utf-8"><title>API documentation</title><style>body{font:15px/1.6 system-ui;max-width:900px;margin:40px auto;padding:0 20px;color-scheme:light dark}table{border-collapse:collapse}td,th{border:1px solid #8884;padding:4px 10px;text-align:left;white-space:pre}pre{padding:12px;border:1px solid #8884;overflow:auto}</style>${body}</html>` : body;
}
async function exportAs(kind, list) {
  if (!list.length) throw new Error('There are no endpoints to export');
  toast('Collecting examples…');
  const all = await collect(list), r = redactor();
  if (kind === 'openapi') return saveFile('openapi.json', JSON.stringify(openApi(all, { redactor: r }), null, 2));
  if (kind === 'postman') { const full = []; for (const e of all) if (e.entries.length) full.push(await load(e.entries.at(-1))); return saveFile('postman.json', JSON.stringify(postman(full, { redactor: r }), null, 2)); }
  if (kind === 'schema') return saveFile('schemas.json', r.text(JSON.stringify(Object.fromEntries(all.map((e) => [e.id, { request: e.shapes.request.count ? toJsonSchema(e.shapes.request) : undefined, responses: Object.fromEntries(Object.entries(e.shapes.responses).filter(([, s]) => s.count).map(([s, x]) => [s, toJsonSchema(x)])) }])), null, 2)));
  return kind === 'html' ? saveFile('api.html', documentation(all, true), 'text/html') : saveFile('api.md', documentation(all, false), 'text/markdown');
}
const exportItems = (list) => [['openapi', 'OpenAPI 3.1'], ['postman', 'Postman collection'], ['md', 'Markdown documentation'], ['html', 'HTML documentation'], ['schema', 'JSON Schema']].map(([k, label]) => ({ label, icon: 'download', run: () => exportAs(k, list) }));
function editTemplate(r) { const input = line(r.path), own = docs.templates?.[r.host] ?? []; openDialog('Edit path template', [el('p', { className: 'dim', textContent: 'Put braces around parts that change: /coins/{symbol}. All matching requests are grouped under it.' }), field('Template', input), own.length > 0 && el('p', { className: 'dim', textContent: `Yours for ${r.host}: ${own.join(', ')}` })], 'Save', () => saveDoc('templates', { ...docs.templates, [r.host]: [input.value.trim(), ...own.filter((t) => t !== input.value.trim() && t !== r.path)] })); }
function editNotes(r) { const notes = area(about(r.id).notes ?? '', 6, { className: 'field', dir: 'auto' }), tags = line((about(r.id).tags ?? []).join(', ')); openDialog('Endpoint notes', [field('Notes', notes), field('Tags', tags)], 'Save', () => note(r.id, { notes: notes.value.trim(), tags: tags.value.split(',').map((t) => t.trim()).filter(Boolean) })); }

// What can be done with an endpoint. The latest finished call stands in for it.
function actionsFor(r) {
  const known = new Map(allEntries().map((e) => [e.id, e])), done = r.ids.map((id) => known.get(id)).filter((e) => e?.status), last = done.at(-1), pattern = r.path.includes('{') ? patternOf(r.host, r.path) : undefined, off = { disabled: !last };
  return el('div', { className: 'bar wrap' }, btn([icon('send'), 'Edit and send…'], () => editAndResend(last), { ...off, 'data-tip': 'Opens the latest call in Send. Nothing is sent yet.' }), btn([icon('mock'), 'Mock…'], () => blockRule('mock', last, pattern), off), btn([icon('rules'), 'Rewrite response…'], () => blockRule('transformResponse', last, pattern), off), btn([icon('code'), 'Generate code…'], () => openGenerator(last), off), btn([icon('split'), 'Compare last two'], () => compare(done.at(-2), last), { disabled: done.length < 2 }));
}

let drawing = 0, relist;
async function drawDetail() {
  const box = $('explorer').querySelector('.detail'), r = chosen, run = ++drawing;
  if (!box) return;
  if (!r) {
    if (!docs.collection) return box.replaceChildren(empty('code', 'Choose an endpoint', 'Its parameters, schema, versions and calls are shown here.'));
    box.replaceChildren(loading());
    const all = await collectionOverview().catch((e) => [empty('alert', 'Could not compare', e.message)]);
    if (run === drawing) box.replaceChildren(el('div', { className: 'stack' }, all));
    return;
  }
  const content = tab === 'Schema' ? schemaView() : tab === 'Changes' ? await changes(r).catch((e) => [empty('alert', 'Could not compare', e.message)]) : tab === 'Calls' ? examples(r) : tab === 'Collection' ? await collectionTab(r).catch((e) => [empty('alert', 'Could not compare', e.message)]) : overview(r);
  if (run !== drawing) return;
  box.replaceChildren(el('div', { className: 'detail-head' }, el('span', { className: `verb ${r.method}`, textContent: r.method }), el('h2', { className: 'mono cut', textContent: r.path, title: r.path }), (about(r.id).tags ?? []).map((t) => el('span', { className: 'tag', textContent: t })), el('span', { className: 'grow' }), iconBtn('pin', about(r.id).favorite ? 'Remove from favorites' : 'Add to favorites', () => note(r.id, { favorite: !about(r.id).favorite }), { 'aria-pressed': String(!!about(r.id).favorite) }), iconBtn('edit', 'Notes and tags', () => editNotes(r)), iconBtn('code', 'Edit path template', () => editTemplate(r)), el('button', { type: 'button', className: 'btn', onclick: (e) => menu(exportItems([r]), undefined, e.currentTarget) }, icon('download'), 'Export'), btn('Show in Traffic', () => { showOnly(r.ids, `${r.method} ${r.path}`); showTab('traffic'); })), actionsFor(r), tabs('Endpoint', ['Overview', 'Schema', 'Changes', 'Collection', 'Calls'], tab, (v) => { tab = v; drawDetail(); }), el('div', { className: 'stack' }, content));
}
function draw() {
  const page = $('explorer'), list = visible(), top = page.querySelector('.tree')?.scrollTop ?? 0, set = (k) => (v) => { filter[k] = v; draw(); }, all = (label, pickOf) => [['', label], ...new Set(rows.map(pickOf))];
  if (!rows.length) return page.replaceChildren(empty('code', 'No endpoints yet', 'Endpoints are taken from captured requests and imported HAR files.', el('div', { className: 'bar' }, btn('Go to Traffic', () => showTab('traffic'), { className: 'btn primary' }), collectionButton())));
  const total = el('span', { className: 'dim', textContent: plural(list.length, 'endpoint') }), tools = new Set(rows.map((r) => r.host).filter(isHidden)).size;
  const search = el('input', { className: 'field', placeholder: 'Search endpoints, notes and tags', 'aria-label': 'Search endpoints', value: filter.text, oninput: (e) => { filter.text = e.target.value; drawList(visible()); } }), box = el('div', { className: 'tree' });
  const asTable = prefs.explorerView === 'table', drawList = (items) => box.replaceChildren(...asTable ? [table({ label: 'Endpoints', rows: items, sort: { id: 'path' }, onOpen: select, columns: [{ id: 'method', label: 'Method', value: (r) => r.method }, { id: 'path', label: 'Path', cls: 'mono wide', value: (r) => r.path, show: (r) => `${r.path}` }, { id: 'host', label: 'Host', value: (r) => r.host }, { id: 'count', label: 'Calls', num: true, value: (r) => r.count }, { id: 'average', label: 'Average', num: true, value: (r) => r.average, show: (r) => ms(r.average) }, { id: 'failed', label: 'Errors', num: true, value: (r) => r.failed }, { id: 'drift', label: 'Changes', num: true, value: (r) => drift.get(r.id)?.length ?? 0, show: (r) => driftMark(r) ?? '' }] })] : items.length ? tree(items) : [el('p', { className: 'dim none', textContent: filter.changed ? 'No changes since the baselines' : 'No endpoints match' })]);
  page.replaceChildren(el('div', { className: 'toolbar2' }, search, pick('Method', all('All methods', (r) => r.method), filter.method, set('method')), pick('Host', all('All hosts', (r) => r.host), filter.host, set('host')), pick('Status', [['', 'All statuses'], ['2', '2xx'], ['3', '3xx'], ['4', '4xx'], ['5', '5xx']], filter.status, set('status')), check('Favorites', filter.favorite, set('favorite')), (drift.size > 0 || filter.changed) && check(`Changed (${drift.size})`, filter.changed, set('changed')), tools > 0 && check(`Tools (${tools})`, !!prefs.explorerServices, (v) => { remember({ explorerServices: v }); draw(); }, 'Hosts of analytics, crash reports and the system'), !asTable && pick('Order', Object.entries(ORDERS).map(([k, [label]]) => [k, label]), prefs.explorerOrder ?? 'name', (v) => { remember({ explorerOrder: v }); draw(); }), el('span', { className: 'grow' }), total, tabs('View', [['tree', 'Tree'], ['table', 'Table']], asTable ? 'table' : 'tree', (v) => { remember({ explorerView: v }); draw(); }), collectionButton(), btn([icon('clock'), 'Watch…'], () => baselineAll(visible()), { 'data-tip': 'Save baselines and be told when an answer changes' }), el('button', { type: 'button', className: 'btn', onclick: (e) => menu(exportItems(visible()), undefined, e.currentTarget) }, icon('download'), 'Export')), el('div', { className: 'explorer-body' }, box, el('section', { className: 'detail', 'aria-label': 'Endpoint' })));
  relist = () => { const at = box.scrollTop, items = visible(); drawList(items); total.textContent = plural(items.length, 'endpoint'); box.scrollTop = at; };
  drawList(list);
  box.scrollTop = top;
  drawDetail();
}
export async function showExplorer() { rows = endpoints(allEntries(), { templates: docs.templates }); if (chosen) chosen = rows.find((r) => r.id === chosen.id); draw(); sessions = (await call('GET', 'sessions').catch(() => [])).filter((s) => s.requests); if (chosen) select(chosen); }
// Opens the endpoint of a captured request.
export async function openEndpoint(e, at = 'Overview') { tab = at; rows = endpoints(allEntries(), { templates: docs.templates }); chosen = rows.find((r) => r.ids.includes(e.id)); showTab('explorer'); }
export function initExplorer() { keepWatching(); onDoc('schemas', () => { seen = ''; }); for (const key of ['explorer', 'schemas', 'templates', 'collection']) onDoc(key, () => { if (currentTab() === 'explorer') { if (key === 'templates') showExplorer(); else draw(); } }); }
