import { $, area, button, call, el, fail, field, headersToText, iconButton, line, openDialog, pickJson, saveFile, say, textToHeaders } from './lib.js';

const GROUPS = {
  'Respond': { mock: 'Mock response', redirect: 'Redirect to another host' },
  'Pause and edit': { breakRequest: 'Pause on request', breakResponse: 'Pause on response', breakBoth: 'Pause on both' },
  'Rewrite automatically': { transformRequest: 'Rewrite request', transformResponse: 'Rewrite response' },
  'Simulate failure': { close: 'Close connection', reset: 'Reset connection', timeout: 'Never respond' },
  'WebSocket messages': { wsRewrite: 'Rewrite messages', wsBreak: 'Pause on messages', wsDrop: 'Drop messages' },
};
const LABELS = Object.assign({}, ...Object.values(GROUPS));
const DIRECTIONS = { both: 'Both directions', toServer: 'App to server', toClient: 'Server to app' };
let rules = [];

async function save(next) {
  renderRules(await call('POST', 'rules', flat(groupsOf(next))));
}
function describe(r) {
  if (r.action === 'mock') return `${r.status}${r.file ? ` from ${r.file}` : ''}`;
  if (r.action === 'redirect') return r.target;
  return [r.action.startsWith('ws') && DIRECTIONS[r.direction], r.find && `“${r.find}” → “${r.replace}”`, Object.keys(r.setHeaders).length && 'set headers', r.removeHeaders.length && 'remove headers'].filter(Boolean).join(', ');
}
// Rules of one group are kept together, so the list shows the order in which they really run.
const groupsOf = (all) => [...Map.groupBy(all, (r) => r.group)];
const flat = (groups) => groups.flatMap(([, items]) => items);
const swap = (items, i, to) => items.with(i, items[to]).with(to, items[i]);
const patch = (match, change) => save(rules.map((r) => match(r) ? { ...r, ...change } : r));

export function renderRules(next) {
  rules = next;
  const active = rules.filter((r) => r.enabled).length, groups = groupsOf(rules);
  $('ruleCount').textContent = active;
  $('ruleCount').hidden = !active;
  exportButton.disabled = !rules.length;
  list.replaceChildren(...groups.flatMap(([name, items], g) => {
    const moveRule = (i, to) => save(flat(groups.with(g, [name, swap(items, i, to)])));
    return [groups.length > 1 || name ? groupHead(groups, g) : undefined, ...items.map((r, i) => ruleItem(r, i, items.length, moveRule))].filter(Boolean);
  }));
  if (!rules.length) list.append(el('div', { className: 'empty' }, el('p', { textContent: 'No rules yet. You can also create one from any request in Traffic.' })));
}
function groupHead(groups, g) {
  const [name, items] = groups[g], on = items.filter((r) => r.enabled).length;
  const move = (to) => save(flat(swap(groups, g, to)));
  return el('div', { className: 'bar group' },
    el('input', { type: 'checkbox', checked: on === items.length, indeterminate: on > 0 && on < items.length, ariaLabel: `Enable all rules in ${name || 'Ungrouped'}`,
      onchange: (e) => patch((r) => r.group === name, { enabled: e.target.checked }).catch(fail) }),
    el('h2', { className: 'grow', textContent: name || 'Ungrouped' }),
    iconButton('up', 'Move group up', () => move(g - 1), { hidden: g === 0 }), iconButton('down', 'Move group down', () => move(g + 1), { hidden: g === groups.length - 1 }),
    iconButton('download', 'Export group', () => exportRules(items, name || 'ungrouped')));
}
function ruleItem(r, i, count, move) {
  return el('div', { className: `item ${r.enabled ? '' : 'off'}` },
    el('input', { type: 'checkbox', checked: r.enabled, ariaLabel: 'Enabled', onchange: (e) => patch((x) => x.id === r.id, { enabled: e.target.checked }).catch(fail) }),
    el('div', { className: 'grow' },
      el('div', { className: 'bar' }, el('strong', { textContent: r.name || LABELS[r.action] }), r.name && el('span', { className: 'tag dim', textContent: LABELS[r.action] }),
        r.delay > 0 && el('span', { className: 'tag warn', textContent: `${r.delay} ms delay` }), el('span', { className: 'dim', textContent: describe(r) })),
      el('bdi', { className: 'dim', dir: 'ltr', textContent: [r.method || '*', r.pattern, r.header && `[${r.header}]`, r.bodyMatch && `${r.action.startsWith('ws') ? 'message' : 'body'}: ${r.bodyMatch}`].filter(Boolean).join('  ') })),
    el('div', { className: 'bar' },
      iconButton('up', 'Move up', () => move(i, i - 1), { hidden: i === 0 }), iconButton('down', 'Move down', () => move(i, i + 1), { hidden: i === count - 1 }),
      iconButton('copy', 'Duplicate', () => save(rules.toSpliced(rules.indexOf(r) + 1, 0, { ...r, id: crypto.randomUUID() }))),
      iconButton('edit', 'Edit', () => openRule(r)), iconButton('trash', 'Delete', () => save(rules.filter((x) => x.id !== r.id)))));
}

function exportRules(items, name) {
  saveFile(`netscope-rules-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`, JSON.stringify(items, null, 2));
}
function importRules() {
  pickJson('.json,application/json', async (json) => {
    if (!Array.isArray(json)) throw new Error('This is not a NetScope rules file');
    // Off at first: a rule from someone else can redirect traffic or serve files from this computer.
    await save([...rules, ...json.map((r) => ({ ...r, id: crypto.randomUUID(), enabled: false }))]);
    say(`Imported ${json.length} ${json.length === 1 ? 'rule' : 'rules'}, switched off. Check before turning on.`);
  });
}

export function openRule(r) {
  const action = el('select', {}, ...Object.entries(GROUPS).map(([label, items]) =>
    el('optgroup', { label }, ...Object.entries(items).map(([value, textContent]) => el('option', { value, textContent })))));
  action.value = r.action ?? 'mock';
  const name = el('input', { value: r.name ?? '', placeholder: 'Optional' }), group = el('input', { value: r.group ?? '', placeholder: 'Optional' });
  group.setAttribute('list', 'groups');
  const bodyMatch = line(r.bodyMatch ?? '', { placeholder: '"side":"sell"' }), file = line(r.file ?? '', { placeholder: 'C:\\mocks\\user.json' });
  const method = line(r.method ?? '', { placeholder: 'Any' });
  const pattern = line(r.pattern ?? '', { placeholder: '/api/v3/user' }), header = line(r.header ?? '', { placeholder: 'x-name: value' });
  const delay = line(r.delay ?? 0, { type: 'number', min: 0, max: 120000 }), status = line(r.status ?? 200, { type: 'number', min: 200, max: 599 });
  const headers = area(headersToText(r.headers ?? { 'content-type': 'application/json' }), 3), body = area(r.body ?? '', 9);
  const target = line(r.target ?? '', { placeholder: 'https://localhost:8080' });
  const setHeaders = area(headersToText(r.setHeaders), 3), removeHeaders = line((r.removeHeaders ?? []).join(', '), { placeholder: 'etag, x-name' });
  const find = area(r.find ?? '', 2), replace = area(r.replace ?? '', 2);
  const direction = el('select', {}, ...Object.entries(DIRECTIONS).map(([value, textContent]) => el('option', { value, textContent })));
  direction.value = r.direction ?? 'both';
  const headerEdits = el('div', { className: 'stack' }, field('Set headers (one per line)', setHeaders), field('Remove headers (comma separated)', removeHeaders));
  const methodField = field('Method', method), bodyLabel = document.createTextNode('');
  const sections = {
    mock: el('div', { className: 'stack' }, field('Status code', status), field('Headers', headers), field('Body', body), field('Or a file on this computer, read on every request (full path)', file)),
    redirect: field('Target host (the path is kept)', target),
    rewrite: el('div', { className: 'stack' }, headerEdits, field('Find in body or message (text or /regex/)', find), field('Replace with', replace)),
    ws: field('Direction', direction),
  };
  action.onchange = () => {
    const ws = action.value.startsWith('ws'), http = action.value.startsWith('transform');
    sections.mock.hidden = action.value !== 'mock';
    sections.redirect.hidden = action.value !== 'redirect';
    sections.rewrite.hidden = !http && action.value !== 'wsRewrite';
    headerEdits.hidden = !http;
    sections.ws.hidden = !ws;
    methodField.hidden = ws;
    bodyLabel.data = ws ? 'Message contains (or /regex/)' : 'Request body contains (or /regex/)';
  };
  action.onchange();
  openDialog(r.id ? 'Edit rule' : 'New rule', [
    field('Action', action), el('div', { className: 'two' }, field('Name', name), field('Group', group)),
    el('datalist', { id: 'groups' }, ...new Set(rules.map((x) => x.group).filter(Boolean)).values().map((value) => el('option', { value }))),
    field('URL contains (or /regex/)', pattern),
    el('div', { className: 'two' }, methodField, field('Request header', header)), field(bodyLabel, bodyMatch),
    ...Object.values(sections), field('Delay (ms)', delay),
  ], 'Save', () => {
    const rule = {
      id: r.id ?? crypto.randomUUID(), enabled: r.enabled ?? true, name: name.value.trim(), action: action.value, method: method.value.trim().toUpperCase(), pattern: pattern.value.trim(),
      header: header.value.trim(), group: group.value.trim(), bodyMatch: bodyMatch.value, file: file.value.trim(), delay: Number(delay.value), status: Number(status.value), headers: textToHeaders(headers.value), body: body.value, target: target.value.trim(),
      setHeaders: textToHeaders(setHeaders.value), removeHeaders: removeHeaders.value.split(',').map((h) => h.trim()).filter(Boolean), direction: direction.value, find: find.value, replace: replace.value,
    };
    return save(r.id ? rules.map((x) => x.id === r.id ? rule : x) : [...rules, rule]);
  });
}

const list = el('div', { className: 'items' });
const exportButton = button('Export', () => exportRules(rules, 'all'));
export function initRules() {
  $('rules').append(el('div', { className: 'page' },
    el('div', { className: 'bar top' }, el('h1', { className: 'grow', textContent: 'Rules' }), button('Import', importRules), exportButton, button('New rule', () => openRule({}), { className: 'primary' })),
    el('p', { className: 'dim', textContent: 'Rules run from top to bottom and several can apply to one request. Mock responses and simulated failures end the request there.' }), list));
}
