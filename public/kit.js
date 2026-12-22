// Pieces the pages are built from: page heads, tables, tabs, numbers and empty states.
import { btn, el, icon, menu, number, size, time } from './ui.js';

export const na = (v, show = String) => v === undefined || v === null || Number.isNaN(v) ? 'N/A' : show(v);
export const percent = (v) => na(v, (x) => `${(x * 100).toFixed(x && x < 0.1 ? 1 : 0)}%`);
export const ms = (v) => na(v, time), bytes = (v) => na(v, size), count = (v) => na(v, number);
export const dateTime = (at) => at ? `${new Date(at).toLocaleDateString('en-CA')} ${new Date(at).toTimeString().slice(0, 8)}` : '';
export const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;
export const head = (title, note, ...actions) => el('header', { className: 'page-head' }, el('div', {}, el('h1', { textContent: title }), note && el('p', { className: 'dim', textContent: note })), el('div', { className: 'bar' }, actions));
export const empty = (name, title, text, action) => el('div', { className: 'empty inline' }, icon(name), el('strong', { textContent: title }), text && el('p', { textContent: text }), action);
export const loading = (text = 'Loading…') => el('p', { className: 'dim loading', role: 'status', textContent: text });
export const pick = (label, options, value, onChange) => el('select', { className: 'field', 'aria-label': label, 'data-tip': label, onchange: (e) => onChange(e.target.value) }, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return el('option', { value: v, textContent: t, selected: String(v) === String(value) }); }));
export const check = (label, on, onChange, tip) => el('label', { className: 'check', 'data-tip': tip }, el('input', { type: 'checkbox', checked: on, onchange: (e) => onChange(e.target.checked) }), label);
export const tabs = (label, items, active, choose) => el('div', { className: 'segments', role: 'tablist', 'aria-label': label }, items.map((o) => { const [id, text] = Array.isArray(o) ? o : [o, o]; return el('button', { type: 'button', className: 'seg', role: 'tab', 'aria-selected': String(id === active), textContent: text, onclick: () => choose(id) }); }));
export const more = (items, label = 'More actions') => { const b = el('button', { type: 'button', className: 'btn icon ghost', 'aria-label': label, 'data-tip': label, onclick: (e) => { e.stopPropagation(); menu(items(), undefined, b); } }, icon('more')); return b; };
const PAGE = 200;
// A sortable table. Columns: { id, label, value, show, num, cls }. Rows are added a page at a time.
export function table({ label, columns, rows, sort = {}, onSort = () => {}, onOpen, actions, none = 'Nothing here' }) {
  let state = { ...sort }, shown = PAGE;
  const body = el('tbody'), node = el('div', { className: 'table-box' });
  const draw = () => {
    const c = columns.find((x) => x.id === state.id), way = state.down ? -1 : 1, blank = (v) => v === undefined || v === null || v === '';
    const list = c ? rows.toSorted((a, b) => { const x = c.value(a), y = c.value(b); return blank(x) ? blank(y) ? 0 : 1 : blank(y) ? -1 : (x < y ? -1 : x > y ? 1 : 0) * way; }) : rows;
    const open = (r) => (e) => { if (e.target.closest('button,a,input,select')) return; onOpen(r); };
    const table = el('table', { 'aria-label': label }, el('thead', {}, el('tr', {}, columns.map((x) => el('th', { className: x.num ? 'num' : '', scope: 'col', 'aria-sort': state.id === x.id ? state.down ? 'descending' : 'ascending' : 'none' }, x.value ? el('button', { type: 'button', onclick: () => { state = { id: x.id, down: state.id === x.id ? !state.down : !!x.num }; onSort(state); draw(); } }, x.label, state.id === x.id && icon(state.down ? 'down' : 'up')) : x.label)), actions && el('th', {}))), body);
    body.replaceChildren(...list.slice(0, shown).map((r) => el('tr', onOpen ? { className: 'open', tabIndex: 0, onclick: open(r), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(r); } } : {}, columns.map((x) => { const v = x.show ? x.show(r) : x.value(r) ?? ''; return el('td', { className: `${x.num ? 'num' : ''} ${x.cls ?? ''}`, title: typeof v === 'string' ? v : undefined }, v); }), actions && el('td', { className: 'act' }, actions(r)))));
    node.replaceChildren(...rows.length ? [table] : [el('p', { className: 'dim none', textContent: none })], ...list.length > shown ? [el('div', { className: 'bar center' }, btn(`Show ${number(Math.min(PAGE, list.length - shown))} more of ${number(list.length)}`, () => { shown += PAGE; draw(); }))] : []);
  };
  draw();
  return node;
}
