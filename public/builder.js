// The richer parts of a rule: conditions, changes to JSON and queries, and scenarios. Each part gives back plain data.
import { btn, el, icon, iconBtn } from './ui.js';
import { area, field, headersToText, line, textToHeaders } from './lib.js';
import { check, pick } from './kit.js';
import { FIELDS, OPERATORS } from './conditions.js';

const blank = () => ({ field: 'host', op: 'contains', value: '' });
export function conditionEditor(start) {
  let root = start ? structuredClone(start) : undefined;
  const box = el('div', { className: 'conds' }), listOf = (c) => c.all ?? c.any, kind = (c) => c.not ? 'not' : c.all ? 'all' : c.any ? 'any' : 'one';
  // Everything is a group while editing, so there is always a place to add to.
  if (root && !listOf(root)) root = { all: [root] };
  const group = (c, drop, depth) => {
    const inner = c.not ?? c, items = listOf(inner), set = (mode) => { const list = listOf(c.not ?? c); for (const k of Object.keys(c)) delete c[k]; if (mode === 'none') c.not = { any: list }; else c[mode] = list; draw(); };
    return el('div', { className: 'cond-group' }, el('div', { className: 'bar' }, pick('How conditions combine', [['all', 'All of these'], ['any', 'Any of these'], ['none', 'None of these']], c.not ? 'none' : kind(c), set), el('span', { className: 'grow' }), drop && iconBtn('x', 'Remove group', drop)), items.map((x, i) => { const remove = () => { items.splice(i, 1); if (!items.length && drop) drop(); else draw(); }; return listOf(x) || x.not ? group(x.not && !listOf(x.not) ? Object.assign(x, { not: { any: [x.not] } }) : x, remove, depth + 1) : single(x, remove); }), el('div', { className: 'bar' }, btn([icon('plus'), 'Condition'], () => { items.push(blank()); draw(); }, { className: 'btn small' }), depth < 4 && btn([icon('plus'), 'Group'], () => { items.push({ any: [blank()] }); draw(); }, { className: 'btn small' })));
  };
  const single = (c, drop) => {
    const [, extra] = FIELDS[c.field], name = extra && line(c.name ?? '', { placeholder: extra === 'path' ? '$.data.id' : 'name', 'aria-label': extra, oninput: (e) => { c.name = e.target.value; } }), needs = !['exists', 'missing'].includes(c.op);
    return el('div', { className: 'cond' }, pick('Field', Object.entries(FIELDS).map(([k, [t]]) => [k, t]), c.field, (v) => { c.field = v; draw(); }), name, pick('Operator', Object.entries(OPERATORS), c.op, (v) => { c.op = v; draw(); }), needs && line(c.value ?? '', { placeholder: 'value', 'aria-label': 'Value', oninput: (e) => { c.value = e.target.value; } }), iconBtn('x', 'Remove condition', drop));
  };
  function draw() { if (root && !listOf(root.not ?? root).length) root = undefined; box.replaceChildren(root ? group(root, undefined, 0) : btn([icon('plus'), 'Add condition'], () => { root = { all: [blank()] }; draw(); }, { className: 'btn small' })); }
  draw();
  return { node: box, value: () => root && structuredClone(root) };
}
const EDIT = { setStatus: 'Change status to', setQuery: 'Set query parameter', removeQuery: 'Remove query parameter', jsonSet: 'Set JSON value', jsonRemove: 'Remove JSON field' };
export function editsEditor(start = []) {
  const edits = structuredClone(start), box = el('div', { className: 'form' });
  let side = 'transformResponse';
  const allowed = () => Object.entries(EDIT).filter(([k]) => side === 'transformResponse' ? !/Query/.test(k) : k !== 'setStatus');
  const draw = () => box.replaceChildren(...edits.map((e, i) => el('div', { className: 'cond' }, pick('Change', allowed(), e.type, (v) => { e.type = v; draw(); }), e.type !== 'setStatus' && line(e.name ?? '', { placeholder: /^json/.test(e.type) ? '$.data.balance' : 'name', 'aria-label': 'What', oninput: (x) => { e.name = x.target.value; } }), !/remove/i.test(e.type) && line(e.value ?? '', { placeholder: e.type === 'jsonSet' ? '"text", 12.50, null or {…}' : e.type === 'setStatus' ? '500' : 'value', 'aria-label': 'New value', oninput: (x) => { e.value = x.target.value; } }), iconBtn('x', 'Remove change', () => { edits.splice(i, 1); draw(); }))), btn([icon('plus'), 'Add change'], () => { edits.push({ type: allowed().at(side === 'transformResponse' ? 1 : 0)[0], name: '', value: '' }); draw(); }, { className: 'btn small' }));
  draw();
  return { node: box, value: () => structuredClone(edits), side(next) { side = next; for (const e of [...edits]) if (!allowed().some(([k]) => k === e.type)) edits.splice(edits.indexOf(e), 1); draw(); } };
}
const json = { 'content-type': 'application/json' }, answer = (status, body = '', more = {}) => ({ kind: 'answer', status, headers: json, body, delay: 0, repeat: 1, ...more });
export const TEMPLATES = {
  'Retry then success': { mode: 'sequential', steps: [answer(500, '{"error":"Internal Server Error"}'), answer(503, '{"error":"Service Unavailable"}'), { kind: 'pass', repeat: 1 }] }, 'Temporary server error': { mode: 'sequential', steps: [answer(503, '{"error":"Try again"}', { repeat: 3 }), { kind: 'pass', repeat: 1 }] }, 'Empty response': { mode: 'loop', steps: [answer(200, '')] }, 'Slow response': { mode: 'loop', steps: [{ kind: 'pass', delay: 8000, repeat: 1 }] }, Timeout: { mode: 'loop', steps: [{ kind: 'timeout', repeat: 1 }] },
  Pagination: { mode: 'stop', steps: [answer(200, '{"data":[{"id":1},{"id":2}],"next_page":2}'), answer(200, '{"data":[{"id":3}],"next_page":3}'), answer(200, '{"data":[],"next_page":null}')] }, 'Rate limit': { mode: 'loop', steps: [{ kind: 'pass', repeat: 3 }, answer(429, '{"error":"Too Many Requests"}', { headers: { ...json, 'retry-after': '5' } })] }, 'Partial response': { mode: 'loop', steps: [answer(206, '{"data":[{"id":1}', {})] }, 'Maintenance mode': { mode: 'loop', steps: [answer(503, '{"error":"Down for maintenance"}', { headers: { ...json, 'retry-after': '3600' } })] },
};
const MODES = [['sequential', 'One after the other, then pass through'], ['loop', 'Start again after the last'], ['repeatLast', 'Repeat the last'], ['random', 'Pick one at random'], ['stop', 'Stop after the last']];
export function scenarioEditor(start) {
  let s = structuredClone(start ?? TEMPLATES['Retry then success']);
  const box = el('div', { className: 'form' }), move = (i, to) => { s.steps.splice(to, 0, ...s.steps.splice(i, 1)); draw(); };
  const step = (x, i) => el('div', { className: 'step' }, el('div', { className: 'bar' }, el('b', { textContent: i + 1 }), pick('What happens', [['answer', 'Answer with'], ['pass', 'Pass through'], ['close', 'Close connection'], ['timeout', 'Never answer']], x.kind ?? 'answer', (v) => { x.kind = v; draw(); }), (x.kind ?? 'answer') === 'answer' && line(String(x.status ?? 200), { type: 'number', min: 200, max: 599, 'aria-label': 'Status', className: 'short', oninput: (e) => { x.status = Number(e.target.value); } }), el('label', { className: 'inline' }, 'Delay (ms)', line(String(x.delay ?? 0), { type: 'number', min: 0, className: 'short', oninput: (e) => { x.delay = Number(e.target.value); } })), el('label', { className: 'inline' }, 'Times', line(String(x.repeat ?? 1), { type: 'number', min: 1, className: 'short', oninput: (e) => { x.repeat = Number(e.target.value); } })), check('Then stop', !!x.stop, (v) => { x.stop = v; }), el('span', { className: 'grow' }), iconBtn('up', 'Move up', () => move(i, i - 1), { disabled: !i }), iconBtn('down', 'Move down', () => move(i, i + 1), { disabled: i === s.steps.length - 1 }), iconBtn('x', 'Remove step', () => { s.steps.splice(i, 1); draw(); })),
    (x.kind ?? 'answer') === 'answer' && el('div', { className: 'two' }, field('Headers', area(headersToText(x.headers ?? {}), 2, { oninput: (e) => { x.text = e.target.value; } })), field('Body', area(x.body ?? '', 2, { oninput: (e) => { x.body = e.target.value; } }))));
  function draw() { box.replaceChildren(el('div', { className: 'bar wrap' }, pick('Template', [['', 'Start from a template…'], ...Object.keys(TEMPLATES)], '', (v) => { if (v) { s = structuredClone(TEMPLATES[v]); draw(); } }), pick('Order', MODES, s.mode, (v) => { s.mode = v; }), check('Count each source on its own', !!s.perSource, (v) => { s.perSource = v; })), ...s.steps.map(step), btn([icon('plus'), 'Add step'], () => { s.steps.push(answer(200, '{}')); draw(); }, { className: 'btn small' })); }
  draw();
  return { node: box, value: () => ({ ...s, steps: s.steps.map(({ text, ...x }) => ({ ...x, headers: text === undefined ? x.headers : textToHeaders(text) })) }) };
}
// Two rules clash when an earlier one ends the requests a later one waits for.
const ENDS = ['mock', 'close', 'reset', 'timeout', 'scenario'];
export function conflicts(rules) {
  const on = rules.filter((r) => r.enabled && !r.action.startsWith('ws')), out = new Map();
  on.forEach((r, i) => { const before = on.slice(0, i).find((x) => ENDS.includes(x.action) && !x.limit && !x.when && !x.header && !x.bodyMatch && (!x.method || x.method === r.method) && x.pattern && !/^\/.+\/$/.test(x.pattern) && r.pattern.includes(x.pattern)); if (before) out.set(r.id, before); });
  return out;
}
