import { $, btn, el, icon, iconBtn, menu, toast } from './ui.js';
import { conditionEditor, conflicts, editsEditor, scenarioEditor } from './builder.js';
import { dateTime, tabs } from './kit.js';
import { drawNetwork } from './simulation.js';
import { showTab } from './shell.js';
import { picked, reveal } from './traffic.js';
import { load } from './actions.js';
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
const select = (options) => el('select', { className: 'field' }, options);
const option = ([value, textContent]) => el('option', { value, textContent });
let rules = [], onCount, view = 'Rules', state = { hits: {}, steps: {}, log: [] }, clashes = new Map();

// Rules of one group are kept together, so the list shows the order in which they really run.
const groupsOf = (all) => [...Map.groupBy(all, (r) => r.group)];
const flat = (groups) => groups.flatMap(([, items]) => items);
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
  list.replaceChildren(...groups.map(([name, items], g) => el('section', {}, (groups.length > 1 || name) && groupHead(groups, g),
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
function ruleLine(r, i, count, move) {
  const more = iconBtn('more', 'More actions', () => menu([{ label: 'Test with the selected request', icon: 'check', run: () => testRule(r) }, { label: r.action === 'scenario' ? 'Reset count and start over' : 'Reset count', icon: 'resend', run: () => call('POST', 'rules/reset', { id: r.id }).then(refreshState) }, '-', { label: 'Duplicate', icon: 'copy', run: () => save(rules.toSpliced(rules.indexOf(r) + 1, 0, { ...r, id: crypto.randomUUID() })) }, '-', { label: 'Delete', icon: 'trash', danger: true, run: () => removeRule(r) }], undefined, more));
  return el('div', { className: `line ${r.enabled ? '' : 'off'}`, 'data-id': r.id, ondblclick: (e) => { if (!e.target.closest('button, input')) openRule(r); } }, check(r.enabled, 'Enabled', (enabled) => patch((x) => x.id === r.id, { enabled })),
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

export function openRule(r) {
  const action = select(Object.entries(GROUPS).map(([label, items]) => el('optgroup', { label }, Object.entries(items).map(option)))), direction = select(Object.entries(DIRECTIONS).map(option));
  action.value = r.action ?? 'mock';
  direction.value = r.direction ?? 'both';
  const text = (value, props) => el('input', { className: 'field', value: value ?? '', placeholder: 'Optional', ...props });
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
  openDialog(r.id ? 'Edit rule' : 'New rule', [field('Action', action), el('div', { className: 'two' }, field('Name', name), field('Group', group)),
    el('datalist', { id: 'groups' }, [...new Set(rules.map((x) => x.group).filter(Boolean))].map((value) => el('option', { value }))), field('URL contains (or /regex/)', pattern),
    el('div', { className: 'two' }, methodField, field('Request header', header)), field(bodyLabel, bodyMatch), Object.values(parts), el('div', { className: 'two' }, field('Delay before the request (ms)', delay), field('Delay before the response (ms)', responseDelay)), field('More conditions', el('div', {}, when.node)), el('div', { className: 'two' }, field('Run at most (0 for no limit)', limit), field('Description', description))], 'Save', async () => {
    const rule = {
      id: r.id ?? crypto.randomUUID(), enabled: r.enabled ?? true, name: name.value.trim(), group: group.value.trim(), action: action.value, method: method.value.trim().toUpperCase(), pattern: pattern.value.trim(), header: header.value.trim(), bodyMatch: bodyMatch.value,
      file: file.value.trim(), delay: Number(delay.value), status: Number(status.value), headers: textToHeaders(headers.value), body: body.value, target: target.value.trim(), setHeaders: textToHeaders(setHeaders.value),
      removeHeaders: removeHeaders.value.split(',').map((h) => h.trim()).filter(Boolean), direction: direction.value, find: find.value, replace: replace.value,
      when: when.value(), edits: action.value.startsWith('transform') ? edits.value() : [], scenario: action.value === 'scenario' ? scenario.value() : undefined, limit: Number(limit.value), responseDelay: Number(responseDelay.value), description: description.value.trim(),
    };
    await save(r.id ? rules.map((x) => x.id === r.id ? rule : x) : [...rules, rule]);
    toast(r.id ? 'Rule saved' : 'Rule added');
  });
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
