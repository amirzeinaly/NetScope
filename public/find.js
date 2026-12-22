// Global search: everything saved in this workspace, read from disk a page at a time.
import { $, btn, el, icon, toast } from './ui.js';
import { call, prefs, remember } from './lib.js';
import { check, dateTime, empty, loading, pick } from './kit.js';
import { docs } from './docs.js';

import { currentRules } from './rules.js';
import { activeSession } from './sessions.js';
import { reveal } from './traffic.js';
import { showTab } from './shell.js';

const WHERE = { url: 'URL', headers: 'Headers', request: 'Request body', response: 'Response body', messages: 'WebSocket', events: 'Logs, markers, notes' }, DAY = 86_400_000, PAGE = 50;
let text = '', results = [], more = false, run = 0, timer;
const o = () => ({ regex: false, matchCase: false, scope: 'workspace', time: '', where: Object.keys(WHERE), ...prefs.find });
// Notes, bookmarks and rules live in memory, so they are looked through at once.
function local(test) {
  const hit = (place, content, open) => { const m = test(content); return m && { place, at: undefined, ...m, open }; };
  return [...Object.entries(docs.notes ?? {}).map(([id, n]) => hit('Note', `${n.text ?? ''} ${(n.tags ?? []).join(' ')} ${n.url ?? ''}`, () => reveal(id))), ...Object.entries(docs.explorer ?? {}).map(([id, n]) => hit('API Explorer', `${id} ${n.notes ?? ''} ${(n.tags ?? []).join(' ')}`, () => showTab('explorer'))), ...(docs.searches ?? []).map((s) => hit('Saved search', `${s.name}: ${s.query}`, () => showTab('traffic'))), ...currentRules().map((r) => hit('Rule', [r.name, r.pattern, r.body, r.find, r.replace].filter(Boolean).join(' '), () => showTab('rules')))].filter(Boolean);
}
const tester = (q, { regex, matchCase }) => { const r = new RegExp(regex ? q : q.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), matchCase ? 'u' : 'iu'); return (s) => { const m = r.exec(s); return m && { before: s.slice(Math.max(0, m.index - 60), m.index), match: m[0].slice(0, 200), after: s.slice(m.index + m[0].length, m.index + m[0].length + 90) }; }; };
async function search(next = false) {
  const mine = ++run, box = $('find').querySelector('.found'), opts = o();
  if (!text.trim()) { results = []; more = false; return draw(); }
  if (!next) { results = []; box.replaceChildren(loading('Searching…')); }
  try {
    const own = next ? [] : local(tester(text, opts)), got = await call('POST', 'find', { text, regex: opts.regex, matchCase: opts.matchCase, where: opts.where, limit: PAGE, offset: next ? results.filter((r) => !r.open).length : 0, from: opts.time ? Date.now() - Number(opts.time) * DAY : 0, sessions: opts.scope === 'session' ? [activeSession().id] : undefined });
    if (mine !== run || got.cancelled) return;
    results = [...results, ...own, ...got.results];
    more = got.more;
    remember({ findHistory: [text, ...(prefs.findHistory ?? []).filter((h) => h !== text)].slice(0, 10) });
  } catch (e) { if (mine !== run) return; box.replaceChildren(empty('alert', 'Could not search', e.message)); return; }
  draw();
}
async function openResult(r) { if (r.open) return r.open(); if (r.session !== activeSession().id) { await call('POST', 'session/open', { id: r.session }); toast('The session with this result was opened'); await new Promise((d) => setTimeout(d, 700)); } if (r.event) return showTab('sessions'); reveal(r.id); }
function draw() {
  const box = $('find').querySelector('.found');
  if (!text.trim()) return box.replaceChildren(empty('search', 'Search everything in this workspace', 'URLs, headers, bodies, WebSocket messages, logs, notes, rules and endpoints, in all saved sessions.'), el('div', { className: 'bar center wrap' }, (prefs.findHistory ?? []).map((h) => btn(h, () => { text = h; showFind(); search(); }, { className: 'btn small' }))));
  if (!results.length) return box.replaceChildren(empty('search', 'Nothing found', 'Try fewer words, another place or all sessions.'));
  box.replaceChildren(...results.map((r) => el('button', { type: 'button', className: 'hit', onclick: () => openResult(r).catch?.((e) => toast(e.message, { bad: true })) }, el('span', { className: 'hit-head' }, el('span', { className: 'tag', textContent: r.place }), r.method && el('span', { className: `verb ${r.method}`, textContent: r.method }), el('span', { className: 'mono cut', textContent: r.url ?? '' }), el('span', { className: 'dim small', textContent: r.at ? dateTime(r.at) : '' })), el('span', { className: 'mono snippet', dir: 'auto' }, r.before, el('mark', { textContent: r.match }), r.after))), ...more ? [el('div', { className: 'bar center' }, btn('Show more', () => search(true)))] : []);
}
export function showFind() {
  const opts = o(), set = (change) => { remember({ find: { ...prefs.find, ...change } }); search(); }, input = el('input', { className: 'field grow', type: 'search', value: text, placeholder: 'Search all sessions', 'aria-label': 'Search everything', oninput(e) { text = e.target.value; clearTimeout(timer); timer = setTimeout(search, 300); }, onkeydown(e) { if (e.key === 'Enter') { clearTimeout(timer); search(); } } });
  $('find').replaceChildren(el('div', { className: 'toolbar2' }, icon('search'), input, check('Match case', opts.matchCase, (v) => set({ matchCase: v })), check('Regex', opts.regex, (v) => set({ regex: v })), pick('Scope', [['workspace', 'All sessions'], ['session', 'This session']], opts.scope, (v) => set({ scope: v })), pick('Time', [['', 'Any time'], ['1', 'Last day'], ['7', 'Last week'], ['30', 'Last month']], opts.time, (v) => set({ time: v }))), el('div', { className: 'options' }, Object.entries(WHERE).map(([k, label]) => check(label, opts.where.includes(k), (v) => set({ where: v ? [...opts.where, k] : opts.where.filter((x) => x !== k) })))), el('div', { className: 'found', tabIndex: -1 }));
  draw();
  input.focus();
  input.select();
}
