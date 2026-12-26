import { $, btn, drag, el, icon, iconBtn, menu, toast } from './ui.js';
import { conditionEditor, conflicts, editsEditor, scenarioEditor } from './builder.js';
import { dateTime, tabs } from './kit.js';
import { drawNetwork } from './simulation.js';
import { showTab } from './shell.js';
import { picked, reveal } from './traffic.js';
import { load } from './actions.js';
import { diffBody } from './diff.js';
import { flat, groupsOf, moveRule } from './order.js';
import { pretty } from './json.js';
import { evaluate, explain } from './conditions.js';
import { area, call, field, headersToText, line, openDialog, pickJson, saveFile, textToHeaders } from './lib.js';

const GROUPS = {
  Respond: { mock: 'Mock response', scenario: 'Scenario, several answers in turn', redirect: 'Redirect to another host' },
  'Pause and edit': { breakRequest: 'Pause on request', breakResponse: 'Pause on response', breakBoth: 'Pause on both' },
  'Rewrite automatically': { transformRequest: 'Rewrite request', transformResponse: 'Rewrite response' },
  'Simulate failure': { close: 'Close connection', reset: 'Reset connection', timeout: 'Never respond' },
  'WebSocket messages': { wsRewrite: 'Rewrite messages', wsBreak: 'Pause on messages', wsDrop: 'Drop messages' },
};
const LABELS = Object.assign({}, ...Object.values(GROUPS));
const DIRECTIONS = { both: 'Both directions', toServer: 'App to server', toClient: 'Server to app' };
const SWITCH = { className: 'switch', role: 'switch' };
const select = (options) => el('select', { className: 'field' }, options);
const option = ([value, textContent]) => el('option', { value, textContent });
let rules = [], onCount, view = 'Rules', state = { hits: {}, steps: {}, log: [] }, clashes = new Map();

const swap = (items, i, to) => items.with(i, items[to]).with(to, items[i]);
const save = async (next) => renderRules(await call('POST', 'rules', flat(groupsOf(next))));
const patch = (match, change) => save(rules.map((r) => match(r) ? { ...r, ...change } : r));
const check = (checked, label, onchange, props = {}) => el('input', { type: 'checkbox', checked, 'aria-label': label, ...props, onchange: (e) => onchange(e.target.checked).catch((err) => { toast(err.message, { bad: true }); renderRules(rules); }) });
async function removeRule(rule) {
  const before = rules;
  await save(rules.filter((r) => r.id !== rule.id));
  toast('Rule deleted', { undo: () => save(before).catch((err) => toast(err.message, { bad: true })) });
}

function describe(r) {
  if (r.action === 'mock') return `${r.status}${r.file ? ` from ${r.file}` : ''}`;
  if (r.action === 'scenario') { const at = state.steps[`${r.id} `]; return `${r.scenario.steps.length} steps${at ? at.done ? ', finished' : `, next is ${Math.min((at.step ?? 0) + 1, r.scenario.steps.length)}` : ''}`; }
  if (r.action === 'redirect') return `to ${r.target}`;
  return [r.action.startsWith('ws') && DIRECTIONS[r.direction], r.find && `“${r.find}” → “${r.replace}”`, Object.keys(r.setHeaders).length && 'set headers', r.removeHeaders.length && 'remove headers', r.edits?.length && `${r.edits.length} ${r.edits.length === 1 ? 'change' : 'changes'}`].filter(Boolean).join(', ');
}
export function renderRules(next) {
  rules = next;
  clashes = conflicts(rules);
  const groups = groupsOf(rules);
  onCount(rules.filter((r) => r.enabled).length);
  exportButton.disabled = !rules.length;
  list.replaceChildren(...groups.map(([name, items], g) => el('section', { 'data-group': name }, (groups.length > 1 || name) && groupHead(groups, g),
    el('div', { className: 'lines' }, items.map((r, i) => ruleLine(r, i, items.length, (from, to) => save(flat(groups.with(g, [name, swap(items, from, to)])))))))));
  if (!rules.length) list.append(el('div', { className: 'empty' }, icon('rules'), el('strong', { textContent: 'No rules yet' }), el('p', { textContent: 'Create one here, or from any request in Traffic with Mock, Rewrite or Pause.' }), btn([icon('plus'), 'New rule'], () => openRule({}), { className: 'btn primary' })));
}
function groupHead(groups, g) {
  const [name, items] = groups[g], on = items.filter((r) => r.enabled).length, move = (to) => save(flat(swap(groups, g, to)));
  return el('div', { className: 'bar grouphead' }, check(on === items.length, `Enable all rules in ${name || 'Ungrouped'}`, (enabled) => patch((r) => r.group === name, { enabled }), { indeterminate: on > 0 && on < items.length }),
    el('h2', { className: 'grow', textContent: name || 'Ungrouped' }), iconBtn('up', 'Move group up', () => move(g - 1), { disabled: g === 0 }), iconBtn('down', 'Move group down', () => move(g + 1), { disabled: g === groups.length - 1 }),
    iconBtn('download', 'Export group', () => exportRules(items, name || 'ungrouped')));
}
const hitTag = (r) => { const h = state.hits[r.id]; return el('span', { className: 'dim small hits', textContent: h ? `${h.count}× · ${dateTime(h.last).slice(11)}` : '' }); };
async function refreshState() { state = await call('GET', 'rules/state'); drawView(); }
export function ruleHit(e) { state.hits[e.id] = { count: e.count, last: e.last }; state.log = [e.log, ...state.log].slice(0, 200); const tag = document.querySelector(`#rules [data-id="${CSS.escape(e.id)}"] .hits`); if (tag) tag.textContent = `${e.count}× · ${dateTime(e.last).slice(11)}`; if (view === 'Log' && !$('rules').hidden) drawView(); }
// Says whether a rule would act on a captured request, and where it stops matching.
async function testRule(r) {
  const [target] = picked();
  if (target?.kind !== 'http') throw new Error('Select a request in Traffic first');
  const e = await load(target), url = r.pattern && (/^\/.+\/$/.test(r.pattern) ? new RegExp(r.pattern.slice(1, -1), 'i').test(e.url) : e.url.includes(r.pattern)), steps = [[`Method ${r.method || 'any'}`, !r.method || r.method === e.method], r.pattern && [`URL contains ${r.pattern}`, url], r.header && [`Header ${r.header}`, Object.entries(e.request.headers).some(([k, v]) => `${k}: ${v}`.toLowerCase().includes(r.header.toLowerCase()))], r.bodyMatch && [`Body contains ${r.bodyMatch}`, (e.request.text ?? '').includes(r.bodyMatch)], r.when && [explain(r.when), evaluate(r.when, { method: e.method, url: e.url, headers: e.request.headers, body: e.request.text, source: target.from, status: e.status, resHeaders: e.response?.headers, resBody: e.response?.text }, { answered: true })]].filter(Boolean), ok = steps.every(([, x]) => x);
  openDialog('Test rule', [el('p', { className: 'mono wrap-any', textContent: `${e.method} ${e.url}` }), ...steps.map(([t, x]) => el('p', { className: x ? 'ok' : 'bad' }, icon(x ? 'okay' : 'x'), ` ${t}`)), el('strong', { textContent: ok ? 'This rule acts on this request.' : 'This rule leaves this request alone.' }), clashes.has(r.id) && el('p', { className: 'warn', textContent: 'An earlier rule ends such requests first.' }), !r.enabled && el('p', { className: 'dim', textContent: 'The rule is switched off.' })], 'Done', () => {});
}
// Where a dragged rule would land: the group under the pointer and the number of its rules above it.
function placeAt(y, id) {
  const sections = [...list.querySelectorAll('section')], section = sections.find((s) => s.getBoundingClientRect().bottom >= y) ?? sections.at(-1), lines = [...section.querySelectorAll('.line')].filter((l) => l.dataset.id !== id), index = lines.filter((l) => { const b = l.getBoundingClientRect(); return b.top + b.height / 2 < y; }).length;
  return { group: section.dataset.group, index, mark: lines[index] ?? lines.at(-1), after: index >= lines.length };
}
function handleOf(r, i, count, move) {
  const handle = el('button', { type: 'button', className: 'grip', 'aria-label': `Move ${r.name || LABELS[r.action]}. Drag, or use the arrow keys.`, 'data-tip': 'Drag to change the order', onkeydown(e) {
    const to = i + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
    if (to === i) return;
    e.preventDefault();
    if (to >= 0 && to < count) move(i, to).then(() => list.querySelector(`[data-id="${CSS.escape(r.id)}"] .grip`)?.focus()).catch((err) => toast(err.message, { bad: true }));
  } }, icon('grip'));
  let place;
  const clear = () => { for (const l of list.querySelectorAll('.drop-before, .drop-after, .dragging')) l.classList.remove('drop-before', 'drop-after', 'dragging'); };
  drag(handle, (m, start) => {
    if (!place && Math.abs(m.clientY - start.clientY) < 4) return;
    const page = $('rules'), { top, bottom } = page.getBoundingClientRect();
    if (m.clientY < top + 40) page.scrollBy(0, -12); else if (m.clientY > bottom - 40) page.scrollBy(0, 12);
    clear();
    place = placeAt(m.clientY, r.id);
    handle.closest('.line').classList.add('dragging');
    place.mark?.classList.add(place.after ? 'drop-after' : 'drop-before');
  });
  const cancel = (e) => { if (e.key === 'Escape' && place) { e.preventDefault(); e.stopPropagation(); place = undefined; clear(); handle.dispatchEvent(new Event('lostpointercapture')); } };
  handle.addEventListener('pointerdown', () => { place = undefined; addEventListener('keydown', cancel, true); });
  handle.addEventListener('lostpointercapture', () => {
    removeEventListener('keydown', cancel, true);
    clear();
    const to = place;
    place = undefined;
    if (to && handle.isConnected) save(moveRule(rules, r.id, to.group, to.index)).catch((err) => toast(err.message, { bad: true }));
  });
  return handle;
}
function ruleLine(r, i, count, move) {
  const more = iconBtn('more', 'More actions', () => menu([{ label: 'Test with the selected request', icon: 'check', run: () => testRule(r) }, { label: r.action === 'scenario' ? 'Reset count and start over' : 'Reset count', icon: 'resend', run: () => call('POST', 'rules/reset', { id: r.id }).then(refreshState) }, '-', { label: 'Duplicate', icon: 'copy', run: () => save(rules.toSpliced(rules.indexOf(r) + 1, 0, { ...r, id: crypto.randomUUID() })) }, '-', { label: 'Delete', icon: 'trash', danger: true, run: () => removeRule(r) }], undefined, more));
  return el('div', { className: `line ${r.enabled ? '' : 'off'}`, 'data-id': r.id, ondblclick: (e) => { if (!e.target.closest('button, input')) openRule(r); } }, handleOf(r, i, count, move), check(r.enabled, `${r.name || LABELS[r.action]} is active`, (enabled) => patch((x) => x.id === r.id, { enabled }), { ...SWITCH, 'data-tip': r.enabled ? 'Active. Click to turn it off.' : 'Off. Click to turn it on.' }),
    el('div', { className: 'grow' }, el('div', { className: 'bar wraps' }, el('strong', { textContent: r.name || LABELS[r.action] }), r.name && el('span', { className: 'tag', textContent: LABELS[r.action] }), r.delay > 0 && el('span', { className: 'tag', textContent: `${r.delay} ms delay` }), r.responseDelay > 0 && el('span', { className: 'tag', textContent: `${r.responseDelay} ms response delay` }), r.limit > 0 && el('span', { className: 'tag', textContent: `max ${r.limit}×` }), hitTag(r), clashes.has(r.id) && el('span', { className: 'tag warn', title: 'That rule comes first and ends the request', textContent: `Hidden by “${clashes.get(r.id).name || LABELS[clashes.get(r.id).action]}”` }), el('span', { className: 'dim', textContent: describe(r) })),
      el('div', { className: 'mono dim', textContent: [r.method || (r.action.startsWith('ws') ? 'WS' : 'Any'), r.pattern, r.when && `if ${explain(r.when)}`, r.header && `[${r.header}]`, r.bodyMatch && `${r.action.startsWith('ws') ? 'message' : 'body'}: ${r.bodyMatch}`].filter(Boolean).join('  ') })),
    iconBtn('up', 'Move up', () => move(i, i - 1), { disabled: i === 0 }), iconBtn('down', 'Move down', () => move(i, i + 1), { disabled: i === count - 1 }), iconBtn('edit', 'Edit', () => openRule(r)), more);
}

const exportRules = (items, name) => saveFile(`netscope-rules-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, JSON.stringify(items, null, 2));
function importRules() {
  pickJson('.json,application/json', async (json) => {
    if (!Array.isArray(json)) throw new Error('This is not a NetScope rules file');
    // Off at first: a rule from someone else can redirect traffic or serve files from this computer.
    await save([...rules, ...json.map((r) => ({ ...r, id: crypto.randomUUID(), enabled: false }))]);
    toast(`Imported ${json.length} ${json.length === 1 ? 'rule' : 'rules'}, switched off. Check before turning on.`, { ms: 5000 });
  });
}

const MAX_CHANGES = 100, MAX_SHOWN = 20_000, value = (v) => v === undefined ? 'nothing' : typeof v === 'string' ? v : JSON.stringify(v);
// The changes a rule makes to one captured request, with the body that comes out.
function previewView({ part, matches, edited, unreadable, before, after }) {
  const heads = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), [v].flat().join(', ')])), a = heads(before.headers), b = heads(after.headers), rows = [['URL', before.url, after.url], ['Status', before.status, after.status], ...[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'content-length').map((k) => [k, a[k], b[k]])].filter(([, x, y]) => x !== y);
  const body = before.body === after.body ? [] : diffBody(before.body, after.body, { dynamic: true, onlyChanges: true }).rows.filter((r) => r.top).map((r) => [r.path || 'Body line', r.old, r.now]), all = [...rows, ...body], text = pretty(after.body);
  return [el('p', { className: matches ? 'ok' : 'warn', textContent: matches ? 'The rule acts on this request.' : 'The rule does not match this request. This is what it would do if it did.' }),
    edited && el('p', { className: 'dim', textContent: 'A rule already changed this request when it was recorded, so “before” is not what the server sent.' }),
    unreadable && el('p', { className: 'warn', textContent: `The ${part} body is not text or was not kept, so its changes can't be shown.` }),
    all.length ? el('div', { className: 'changes' }, all.slice(0, MAX_CHANGES).map(([name, x, y]) => el('div', {}, el('span', { className: 'dim mono', textContent: name }), el('del', { className: 'mono', textContent: value(x).slice(0, 500) }), el('ins', { className: 'mono', textContent: value(y).slice(0, 500) })))) : el('p', { className: 'dim', textContent: 'Nothing changes.' }),
    all.length > MAX_CHANGES && el('p', { className: 'dim', textContent: `${all.length - MAX_CHANGES} more changes` }),
    text && el('details', { open: true }, el('summary', { textContent: `The ${part} body after the rule` }), el('pre', { className: 'result-body mono', tabIndex: 0, textContent: text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}\n…` : text }))].filter(Boolean);
}
const PREVIEWED = ['mock', 'scenario', 'redirect', 'transformRequest', 'transformResponse'];
function previewer(read) {
  const box = el('div', { className: 'form', role: 'status' }), node = el('div', { className: 'form rule-preview' });
  let run = 0, timer, open = false;
  const draw = async () => {
    const mine = ++run;
    let parts;
    try {
      const [target] = picked();
      if (target?.kind !== 'http') throw new Error('Select a request in Traffic first');
      parts = [el('p', { className: 'mono wrap-any dim', textContent: `${target.method} ${target.url}` }), ...previewView(await call('POST', 'rules/preview', { rule: read(), id: target.id }))];
    } catch (e) { parts = [el('p', { className: 'bad', textContent: e.message })]; }
    if (mine === run) box.replaceChildren(...parts);
  };
  node.append(el('div', { className: 'bar' }, btn([icon('view'), 'Preview on the selected request'], () => { open = true; return draw(); })), box);
  return { node, changed() { node.hidden = !PREVIEWED.includes(read().action); if (!open) return; clearTimeout(timer); timer = setTimeout(draw, 300); } };
}

export function openRule(r) {
  const action = select(Object.entries(GROUPS).map(([label, items]) => el('optgroup', { label }, Object.entries(items).map(option)))), direction = select(Object.entries(DIRECTIONS).map(option));
  action.value = r.action ?? 'mock';
  direction.value = r.direction ?? 'both';
  const text = (value, props) => el('input', { className: 'field', value: value ?? '', placeholder: 'Optional', ...props });
  const enabled = el('input', { type: 'checkbox', checked: r.enabled ?? true, ...SWITCH });
  const name = text(r.name), group = text(r.group), method = line(r.method ?? '', { placeholder: 'Any' }), pattern = line(r.pattern ?? '', { placeholder: '/api/v3/user' }), header = line(r.header ?? '', { placeholder: 'x-name: value' });
  group.setAttribute('list', 'groups');
  const bodyMatch = line(r.bodyMatch ?? '', { placeholder: '"side":"sell"' }), delay = line(r.delay ?? 0, { type: 'number', min: 0, max: 120000 }), status = line(r.status ?? 200, { type: 'number', min: 200, max: 599 });
  const headers = area(headersToText(r.headers ?? { 'content-type': 'application/json' }), 3), body = area(r.body ?? '', 9), file = line(r.file ?? '', { placeholder: 'C:\\mocks\\user.json' }), target = line(r.target ?? '', { placeholder: 'https://localhost:8080' });
  const setHeaders = area(headersToText(r.setHeaders), 3), removeHeaders = line((r.removeHeaders ?? []).join(', '), { placeholder: 'etag, x-name' }), find = area(r.find ?? '', 2), replace = area(r.replace ?? '', 2);
  const headerEdits = el('div', { className: 'form' }, field('Set headers (one per line)', setHeaders), field('Remove headers (comma separated)', removeHeaders)), bodyLabel = document.createTextNode(''), methodField = field('Method', method);
  const when = conditionEditor(r.when), edits = editsEditor(r.edits), scenario = scenarioEditor(r.scenario), description = text(r.description), limit = line(String(r.limit ?? 0), { type: 'number', min: 0 }), responseDelay = line(String(r.responseDelay ?? 0), { type: 'number', min: 0, max: 120000 });
  const parts = {
    mock: el('div', { className: 'form' }, field('Status code', status), field('Headers', headers), field('Body', body), field('Or a file on this computer, read on every request (full path)', file)),
    redirect: field('Target host (the path is kept)', target), rewrite: el('div', { className: 'form' }, headerEdits, field('Find in body or message (text or /regex/)', find), field('Replace with', replace)), ws: field('Direction', direction), scenario: el('div', {}, scenario.node), edits: el('div', { className: 'form' }, el('span', { className: 'dim small', textContent: 'Changes' }), edits.node),
  };
  action.onchange = () => {
    const ws = action.value.startsWith('ws'), http = action.value.startsWith('transform');
    parts.mock.hidden = action.value !== 'mock';
    parts.scenario.hidden = action.value !== 'scenario';
    parts.edits.hidden = !http;
    if (http) edits.side(action.value);
    parts.redirect.hidden = action.value !== 'redirect';
    parts.rewrite.hidden = !http && action.value !== 'wsRewrite';
    headerEdits.hidden = !http;
    parts.ws.hidden = !ws;
    methodField.hidden = ws;
    bodyLabel.data = ws ? 'Message contains (or /regex/)' : 'Request body contains (or /regex/)';
  };
  action.onchange();
  const read = () => ({
    id: r.id ?? newId, enabled: enabled.checked, name: name.value.trim(), group: group.value.trim(), action: action.value, method: method.value.trim().toUpperCase(), pattern: pattern.value.trim(), header: header.value.trim(), bodyMatch: bodyMatch.value,
    file: file.value.trim(), delay: Number(delay.value), status: Number(status.value), headers: textToHeaders(headers.value), body: body.value, target: target.value.trim(), setHeaders: textToHeaders(setHeaders.value),
    removeHeaders: removeHeaders.value.split(',').map((h) => h.trim()).filter(Boolean), direction: direction.value, find: find.value, replace: replace.value,
    when: when.value(), edits: action.value.startsWith('transform') ? edits.value() : [], scenario: action.value === 'scenario' ? scenario.value() : undefined, limit: Number(limit.value), responseDelay: Number(responseDelay.value), description: description.value.trim(),
  }), newId = crypto.randomUUID(), preview = previewer(read);
  openDialog(r.id ? 'Edit rule' : 'New rule', [el('label', { className: 'check' }, enabled, 'Active'), field('Action', action), el('div', { className: 'two' }, field('Name', name), field('Group', group)),
    el('datalist', { id: 'groups' }, [...new Set(rules.map((x) => x.group).filter(Boolean))].map((value) => el('option', { value }))), field('URL contains (or /regex/)', pattern),
    el('div', { className: 'two' }, methodField, field('Request header', header)), field(bodyLabel, bodyMatch), Object.values(parts), el('div', { className: 'two' }, field('Delay before the request (ms)', delay), field('Delay before the response (ms)', responseDelay)), field('More conditions', el('div', {}, when.node)), el('div', { className: 'two' }, field('Run at most (0 for no limit)', limit), field('Description', description)), preview.node], 'Save', async () => {
    const rule = read();
    await save(r.id ? rules.map((x) => x.id === r.id ? rule : x) : [...rules, rule]);
    toast(r.id ? 'Rule saved' : 'Rule added');
  });
  // Buttons that add or remove a change or a step count as well. They act before the click gets here.
  const form = preview.node.closest('form');
  for (const type of ['input', 'change', 'click']) form.addEventListener(type, (e) => { if (!preview.node.contains(e.target)) try { preview.changed(); } catch { /* half-typed input */ } });
  preview.changed();
}

const list = el('div', { className: 'stack' }), other = el('div', { className: 'stack' }), switcher = el('div');
export function drawView() {
  switcher.replaceChildren(tabs('Rules', ['Rules', 'Network simulation', 'Log'], view, (v) => { view = v; if (v === 'Rules' || v === 'Log') refreshState().catch((e) => toast(e.message, { bad: true })); else drawView(); }));
  list.hidden = view !== 'Rules';
  other.hidden = view === 'Rules';
  if (view === 'Rules') renderRules(rules);
  if (view === 'Network simulation') other.replaceChildren(drawNetwork());
  if (view === 'Log') other.replaceChildren(state.log.length ? el('div', { className: 'lines' }, state.log.map((x) => el('button', { type: 'button', className: 'line open', onclick: () => { try { reveal(x.entry); } catch (e) { toast(e.message, { bad: true }); } } }, el('span', { className: 'dim mono', textContent: dateTime(x.at).slice(11) }), el('strong', { textContent: x.name || LABELS[rules.find((r) => r.id === x.rule)?.action] || 'Deleted rule' }), el('span', { textContent: LABELS[x.what] ?? x.what }), el('span', { className: 'mono dim cut grow', textContent: `${x.method} ${x.url}` })))) : el('div', { className: 'empty inline' }, icon('clock'), el('strong', { textContent: 'No rule has run yet' }), el('p', { textContent: 'The last 200 runs are listed here.' })));
}
export const currentRules = () => rules;
export const showRules = () => refreshState();
export function openNetwork() { view = 'Network simulation'; showTab('rules'); }
const exportButton = btn('Export', () => exportRules(rules, 'all'), { className: 'btn ghost' });
export function initRules(count) {
  onCount = count;
  $('rules').append(el('div', { className: 'wrapper' }, el('div', { className: 'bar' }, el('h1', { className: 'grow', textContent: 'Rules' }), btn('Enable all', () => patch(() => true, { enabled: true }), { className: 'btn ghost' }), btn('Disable all', () => patch(() => true, { enabled: false }), { className: 'btn ghost' }), btn('Import', importRules, { className: 'btn ghost' }), exportButton, btn([icon('plus'), 'New rule'], () => openRule({}), { className: 'btn primary' })),
    el('p', { className: 'dim', textContent: 'Rules run from top to bottom and several can apply to one request. A mock response or simulated failure ends the request there.' }), switcher, list, other));
  drawView();
}
