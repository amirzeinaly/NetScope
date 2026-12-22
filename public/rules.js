import { $, btn, el, icon, iconBtn, menu, toast } from './ui.js';
import { area, call, field, headersToText, line, openDialog, pickJson, saveFile, textToHeaders } from './lib.js';

const GROUPS = {
  Respond: { mock: 'Mock response', redirect: 'Redirect to another host' },
  'Pause and edit': { breakRequest: 'Pause on request', breakResponse: 'Pause on response', breakBoth: 'Pause on both' },
  'Rewrite automatically': { transformRequest: 'Rewrite request', transformResponse: 'Rewrite response' },
  'Simulate failure': { close: 'Close connection', reset: 'Reset connection', timeout: 'Never respond' },
  'WebSocket messages': { wsRewrite: 'Rewrite messages', wsBreak: 'Pause on messages', wsDrop: 'Drop messages' },
};
const LABELS = Object.assign({}, ...Object.values(GROUPS));
const DIRECTIONS = { both: 'Both directions', toServer: 'App to server', toClient: 'Server to app' };
const select = (options) => el('select', { className: 'field' }, options);
const option = ([value, textContent]) => el('option', { value, textContent });
let rules = [], onCount;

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
  if (r.action === 'redirect') return `to ${r.target}`;
  return [r.action.startsWith('ws') && DIRECTIONS[r.direction], r.find && `“${r.find}” → “${r.replace}”`, Object.keys(r.setHeaders).length && 'set headers', r.removeHeaders.length && 'remove headers'].filter(Boolean).join(', ');
}
export function renderRules(next) {
  rules = next;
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
function ruleLine(r, i, count, move) {
  const more = iconBtn('more', 'More actions', () => menu([{ label: 'Duplicate', icon: 'copy', run: () => save(rules.toSpliced(rules.indexOf(r) + 1, 0, { ...r, id: crypto.randomUUID() })) }, '-', { label: 'Delete', icon: 'trash', danger: true, run: () => removeRule(r) }], undefined, more));
  return el('div', { className: `line ${r.enabled ? '' : 'off'}`, 'data-id': r.id, ondblclick: (e) => { if (!e.target.closest('button, input')) openRule(r); } }, check(r.enabled, 'Enabled', (enabled) => patch((x) => x.id === r.id, { enabled })),
    el('div', { className: 'grow' }, el('div', { className: 'bar wraps' }, el('strong', { textContent: r.name || LABELS[r.action] }), r.name && el('span', { className: 'tag', textContent: LABELS[r.action] }), r.delay > 0 && el('span', { className: 'tag', textContent: `${r.delay} ms delay` }), el('span', { className: 'dim', textContent: describe(r) })),
      el('div', { className: 'mono dim', textContent: [r.method || (r.action.startsWith('ws') ? 'WS' : 'Any'), r.pattern, r.header && `[${r.header}]`, r.bodyMatch && `${r.action.startsWith('ws') ? 'message' : 'body'}: ${r.bodyMatch}`].filter(Boolean).join('  ') })),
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
  const parts = {
    mock: el('div', { className: 'form' }, field('Status code', status), field('Headers', headers), field('Body', body), field('Or a file on this computer, read on every request (full path)', file)),
    redirect: field('Target host (the path is kept)', target), rewrite: el('div', { className: 'form' }, headerEdits, field('Find in body or message (text or /regex/)', find), field('Replace with', replace)), ws: field('Direction', direction),
  };
  action.onchange = () => {
    const ws = action.value.startsWith('ws'), http = action.value.startsWith('transform');
    parts.mock.hidden = action.value !== 'mock';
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
    el('div', { className: 'two' }, methodField, field('Request header', header)), field(bodyLabel, bodyMatch), Object.values(parts), field('Delay (ms)', delay)], 'Save', async () => {
    const rule = {
      id: r.id ?? crypto.randomUUID(), enabled: r.enabled ?? true, name: name.value.trim(), group: group.value.trim(), action: action.value, method: method.value.trim().toUpperCase(), pattern: pattern.value.trim(), header: header.value.trim(), bodyMatch: bodyMatch.value,
      file: file.value.trim(), delay: Number(delay.value), status: Number(status.value), headers: textToHeaders(headers.value), body: body.value, target: target.value.trim(), setHeaders: textToHeaders(setHeaders.value),
      removeHeaders: removeHeaders.value.split(',').map((h) => h.trim()).filter(Boolean), direction: direction.value, find: find.value, replace: replace.value,
    };
    await save(r.id ? rules.map((x) => x.id === r.id ? rule : x) : [...rules, rule]);
    toast(r.id ? 'Rule saved' : 'Rule added');
  });
}

const list = el('div', { className: 'stack' });
const exportButton = btn('Export', () => exportRules(rules, 'all'), { className: 'btn ghost' });
export function initRules(count) {
  onCount = count;
  $('rules').append(el('div', { className: 'wrapper' }, el('div', { className: 'bar' }, el('h1', { className: 'grow', textContent: 'Rules' }), btn('Import', importRules, { className: 'btn ghost' }), exportButton, btn([icon('plus'), 'New rule'], () => openRule({}), { className: 'btn primary' })),
    el('p', { className: 'dim', textContent: 'Rules run from top to bottom and several can apply to one request. A mock response or simulated failure ends the request there.' }), list));
}
