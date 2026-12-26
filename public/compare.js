// The Compare page: two requests side by side, or as one list.
import { $, btn, copy, el, icon, iconBtn, keyLabel, menu, number, toast } from './ui.js';
import { call, prefs, remember, saveFile } from './lib.js';
import { bodyText, load } from './actions.js';
import { check, dateTime, empty, head, loading, plural, tabs } from './kit.js';
import { changesOf, compareRequests, diffMarkdown, OPTIONS } from './diff.js';
import { normalizeUrl } from './duplicates.js';
import { templateOf } from './schema.js';
import { showTab } from './shell.js';
import { openDialog, field, line } from './lib.js';

const MAX_BODY = 8 * 1024 * 1024, PAGE = 1500, CONTEXT = 2;
let sides = [], sections = [], at = -1, limits = {}, asked = 0, baseline;
const options = () => ({ ...OPTIONS, ...prefs.compare });
const setOption = (change) => { remember({ compare: { ...prefs.compare, ...change } }); work(); };

async function full(target) {
  const e = target.session ? await call('GET', `session/entry?session=${target.session}&id=${encodeURIComponent(target.id)}`) : await load(target);
  if (!e?.id) throw new Error('This request is no longer available');
  for (const part of ['request', 'response']) if (e[part]?.large && !target.session) { if (e[part].size > MAX_BODY) throw new Error('Bodies over 8 MB can’t be compared'); e[part].text = await bodyText(e, part, e[part]); }
  return { ...e, session: target.session };
}
export async function compare(a, b) {
  if (a.kind !== 'http' || b.kind !== 'http') throw new Error('Only HTTP requests can be compared');
  showTab('compare');
  const run = ++asked;
  $('compare').replaceChildren(loading('Comparing…'));
  try { const pair = await Promise.all([full(a), full(b)]); if (run !== asked) return; sides = pair; work(); } catch (e) { if (run === asked) { sides = []; draw(); } throw e; }
}
export const setBaseline = (e) => { baseline = e; toast('Baseline set. Right-click another request to compare with it.'); };
export const getBaseline = () => baseline;
// The request before this one to the same endpoint, by what the caller asks for.
export function findPartner(e, list, test = () => true) {
  const key = (x) => { const u = URL.parse(x.url); return u && `${x.method} ${u.host}${templateOf(u.pathname)}`; }, exact = normalizeUrl(e.url), wanted = key(e), found = list.filter((x) => x.kind === 'http' && x.id !== e.id && x.n < e.n && key(x) === wanted && test(x));
  return found.findLast((x) => normalizeUrl(x.url) === exact) ?? found.at(-1);
}
function work() { if (sides.length < 2) return draw(); sections = compareRequests(sides[0], sides[1], options()); at = -1; limits = {}; draw(); }

const KIND = { added: ['ok', '+', 'Only in B'], removed: ['bad', '−', 'Only in A'], changed: ['warn', '~', 'Changed'], type: ['warn', 'T', 'Changed type'], null: ['warn', '∅', 'Changed to or from null'] };
const cell = (r, v, side, indent) => el('div', { className: `dc ${v === undefined ? 'gone' : ''} ${side}`, style: indent ? `padding-left:${8 + r.depth * 16}px` : '' }, v ?? '');
function bodyRows(section, only) {
  if (!only) return section.rows;
  const keep = new Set();
  section.rows.forEach((r, i) => { if (r.kind) for (let j = Math.max(0, i - CONTEXT); j <= Math.min(section.rows.length - 1, i + CONTEXT); j++) keep.add(j); });
  const out = [];
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) { if (i > last + 1) out.push({ gap: i - last - 1 }); out.push(section.rows[i]); last = i; }
  if (out.length && last < section.rows.length - 1) out.push({ gap: section.rows.length - 1 - last });
  return out;
}
function drawRows(section, unified, only) {
  const list = section.body ? bodyRows(section, only) : section.rows.filter((r) => !only || r.kind), limit = limits[section.name] ?? PAGE;
  const rows = list.slice(0, limit).flatMap((r) => {
    if (r.gap) return el('div', { className: 'dr gap', textContent: `${plural(r.gap, 'equal line')} hidden` });
    const [color, sign, tip] = KIND[r.kind] ?? ['', ''], props = (extra = '') => ({ className: `dr ${r.kind ? `diff ${color}` : ''} ${r.ignored ? 'ignored' : ''} ${extra}`, ...(section.body ? r.top : r.kind) ? { 'data-change': '', tabIndex: -1 } : {}, title: r.ignored ? 'Ignored by your settings' : [tip, r.order && 'Key order differs', r.path].filter(Boolean).join(': ') });
    const mark = el('span', { className: 'sign', textContent: sign }), label = !section.body && el('div', { className: 'dl', textContent: r.label });
    if (!unified) return el('div', props(section.body ? 'code' : ''), mark, label, cell(r, r.a, 'a', section.body), cell(r, r.b, 'b', section.body));
    if (!r.kind || r.a === r.b) return el('div', props(section.body ? 'code one' : 'one'), mark, label, cell(r, r.b ?? r.a, '', section.body));
    return [r.a !== undefined && el('div', { ...props(section.body ? 'code one' : 'one'), className: `dr diff bad one ${section.body ? 'code' : ''}` }, el('span', { className: 'sign', textContent: '−' }), label, cell(r, r.a, '', section.body)), r.b !== undefined && el('div', { className: `dr diff ok one ${section.body ? 'code' : ''}` }, el('span', { className: 'sign', textContent: '+' }), !section.body && el('div', { className: 'dl', textContent: r.label }), cell(r, r.b, '', section.body))].filter(Boolean);
  });
  if (list.length > limit) rows.push(el('div', { className: 'bar center' }, btn(`Show more (${number(list.length - limit)} rows left)`, () => { limits[section.name] = limit + PAGE; draw(); })));
  return rows;
}
function go(step) {
  const all = [...$('compare').querySelectorAll('[data-change]')];
  if (!all.length) return;
  at = (at + step + all.length) % all.length;
  all.forEach((n, i) => n.classList.toggle('now', i === at));
  all[at].scrollIntoView({ block: 'center' });
  $('compare').querySelector('.position').textContent = `${number(at + 1)} of ${number(all.length)}`;
}
const list = (v) => v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
function ignoreDialog() {
  const o = options(), headers = line(o.headers.join(', '), { placeholder: 'date, x-request-id' }), paths = line(o.paths.join(', '), { placeholder: '$.data.updated_at, $.items[*].etag, ..nonce' }), key = line(o.arrayKey, { placeholder: 'id' });
  openDialog('What to ignore', [field('Headers', headers), field('JSON paths', paths), field('Pair array items by this field (empty: by position)', key)], 'Apply', () => { compareRequests(sides[0], sides[1], { ...o, paths: list(paths.value) }); setOption({ headers: list(headers.value), paths: list(paths.value), arrayKey: key.value.trim() }); });
}
const describe = (e, name) => el('div', { className: 'side-head' }, el('span', { className: 'letter', textContent: name }), el('div', { className: 'cut' }, el('strong', { className: 'cut', title: e.url, textContent: `${e.method} ${URL.parse(e.url)?.pathname ?? e.url}` }), el('span', { className: 'dim', textContent: `${e.status ?? e.error ?? 'No answer'} · ${dateTime(e.startedAt)}` })));
function draw() {
  const page = $('compare');
  if (sides.length < 2) return page.replaceChildren(empty('split', 'Compare two requests', keyLabel('Select two requests in Traffic with Ctrl, then right-click and choose Compare selected.'), btn('Go to Traffic', () => showTab('traffic'), { className: 'btn primary' })));
  const o = options(), [a, b] = sides, total = sections.reduce((n, s) => n + s.changes, 0), unified = prefs.compareView === 'unified';
  const toggle = (key, label, tip) => check(label, o[key], (on) => setOption({ [key]: on }), tip);
  const position = el('span', { className: 'dim position', role: 'status', textContent: total ? plural(total, 'difference') : 'No differences' });
  page.replaceChildren(
    el('div', { className: 'toolbar2' }, tabs('View', [['side', 'Side by side'], ['unified', 'Unified']], unified ? 'unified' : 'side', (v) => { remember({ compareView: v }); draw(); }), iconBtn('up', 'Previous difference', () => go(-1), { 'data-key': 'Shift+N' }), iconBtn('down', 'Next difference', () => go(1), { 'data-key': 'N' }), position, el('span', { className: 'grow' }),
      btn([icon('resend'), 'Swap'], () => { sides.reverse(); work(); }), btn('Ignore…', ignoreDialog), el('button', { type: 'button', className: 'btn', onclick(e) { menu([{ label: 'Copy as Markdown', icon: 'copy', run: () => copy(diffMarkdown(a, b, sections), 'Comparison copied') }, { label: 'Save as Markdown', icon: 'download', run: () => saveFile('comparison.md', diffMarkdown(a, b, sections), 'text/markdown') }, { label: 'Save as JSON', icon: 'download', run: () => saveFile('comparison.json', JSON.stringify({ a: a.url, b: b.url, changes: changesOf(sections) }, null, 2)) }], undefined, e.currentTarget); } }, icon('download'), 'Export')),
    el('div', { className: 'options' }, toggle('onlyChanges', 'Only differences'), toggle('ignoreCase', 'Ignore case'), toggle('ignoreSpace', 'Ignore whitespace'), toggle('keyOrder', 'Ignore key order'), toggle('arrayOrder', 'Ignore array order'), toggle('times', 'Ignore timestamps'), toggle('ids', 'Ignore request IDs'), toggle('dynamic', 'Ignore changing values', 'Timestamps, request IDs, nonces, ETags and UUIDs')),
    el('div', { className: `diff-page ${unified ? 'unified' : ''}`, tabIndex: 0 }, el('div', { className: 'sides' }, describe(a, 'A'), describe(b, 'B')), sections.filter((s) => s.rows.length && (!o.onlyChanges || s.changes)).map((s) => el('section', { className: 'diff-part' }, el('h2', {}, s.name, s.changes > 0 && el('span', { className: 'tag', textContent: s.changes })), drawRows(s, unified, o.onlyChanges))), !total && el('p', { className: 'dim none', textContent: 'These requests are the same, apart from what you ignore.' })));
}
export function initCompare() {
  $('compare').addEventListener('keydown', (e) => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.ctrlKey) return; if (e.code === 'KeyN') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } });
  draw();
}
