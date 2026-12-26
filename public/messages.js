// The messages of a WebSocket: filter, group by what they name, compare, bookmark and export.
import { btn, clock, copy, el, icon, iconBtn, menu, number, size, liveDot, flash } from './ui.js';
import { saveFile } from './lib.js';
import { check, pick, plural } from './kit.js';
import { messageRate, readMessage } from './protocols.js';
import { diffBody } from './diff.js';

const ROW = 28, TYPES = { text: 'Text', binary: 'Binary', ping: 'Ping', pong: 'Pong', close: 'Close' };
export const typeOfMessage = (m) => m.type ?? (m.bytes !== undefined ? 'binary' : 'text');
const known = new WeakMap(), read = (m) => { if (!known.has(m)) known.set(m, typeOfMessage(m) === 'text' ? readMessage(m.text) : {}); return known.get(m); };
export function hexOf(base64) { const b = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), out = []; for (let i = 0; i < b.length; i += 16) { const row = [...b.subarray(i, i + 16)]; out.push(`${i.toString(16).padStart(8, '0')}  ${row.map((x) => x.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((x) => x > 31 && x < 127 ? String.fromCharCode(x) : '.').join('')}`); } return out.join('\n'); }
const weight = (m) => m.size ?? new Blob([m.text]).size;
export function messageView({ entry, all, show, actions }) {
  const f = { text: '', regex: false, way: '', type: '', channel: '', event: '', symbol: '', marked: false }, marks = new Set(), space = el('div', { className: 'space' }), list = el('div', { className: 'content list', tabIndex: 0, 'aria-label': 'Messages' }, space), head = el('div'), rate = el('div', { className: 'rate', role: 'img', 'aria-label': 'Messages over time' }), facts = el('span', { className: 'dim small' });
  let items = [], source = [], chosen, other, paused = false, last = 0;
  const label = (m) => `${m.fromClient ? 'to server' : 'to app'}`;
  function test() { let words = () => true; if (f.text) { if (f.regex) try { const r = new RegExp(f.text, 'i'); words = (m) => r.test(m.text); } catch { words = () => false; } else { const w = f.text.toLowerCase(); words = (m) => m.text.toLowerCase().includes(w); } } return (m) => !m.held && (!f.way || (f.way === 'out') === m.fromClient) && (!f.type || typeOfMessage(m) === f.type) && (!f.marked || marks.has(m.id)) && ['channel', 'event', 'symbol'].every((k) => !f[k] || read(m)[k] === f[k]) && words(m); }
  const draw = () => {
    const from = Math.max(0, Math.floor(list.scrollTop / ROW) - 5), to = from + Math.ceil(list.clientHeight / ROW) + 10;
    space.style.height = `${items.length * ROW}px`;
    space.replaceChildren(...items.slice(from, to).map((m, n) => { const next = items[from + n + 1], tag = read(m), row = el('button', { type: 'button', className: `msg ${m.id === chosen ? 'sel' : ''} ${m.dropped ? 'gone' : ''}`, 'data-id': m.id }, icon(m.fromClient ? 'out' : 'in'), el('span', { className: 'dim', textContent: label(m) }), el('span', {}, marks.has(m.id) && icon('pin'), typeOfMessage(m) !== 'text' && el('span', { className: 'tag', textContent: TYPES[typeOfMessage(m)] }), tag.event && el('span', { className: 'tag', textContent: tag.event }), m.text.slice(0, 400)), el('span', { className: m.dropped ? 'bad' : m.edited ? 'warn' : 'dim', title: next ? `${number(m.at - next.at)} ms after the one before` : '', textContent: m.dropped ? 'dropped' : m.edited ? 'edited' : clock(m.at) })); row.style.top = `${(from + n) * ROW}px`; return flash(row, m.at); }));
  };
  const values = (k) => [...new Set(source.map((m) => read(m)[k]).filter(Boolean))].sort();
  function controls() {
    const choose = (k, text) => { const v = values(k); return v.length > 1 && v.length <= 300 && pick(text, [['', `All ${text.toLowerCase()}s`], ...v], f[k], (x) => { f[k] = x; update(true); }); };
    head.replaceChildren(el('div', { className: 'sub wsbar' }, el('input', { className: 'field', placeholder: 'Search messages', 'aria-label': 'Search messages', value: f.text, oninput: (e) => { f.text = e.target.value; update(true); } }), check('Regex', f.regex, (v) => { f.regex = v; update(true); }), pick('Direction', [['', 'Both ways'], ['out', 'To server'], ['in', 'To app']], f.way, (v) => { f.way = v; update(true); }), pick('Type', [['', 'All types'], ...Object.entries(TYPES)], f.type, (v) => { f.type = v; update(true); }), choose('channel', 'Channel'), choose('event', 'Event'), choose('symbol', 'Symbol'), iconBtn(paused ? 'play' : 'pause', paused ? 'Resume the list' : 'Pause the list', () => { paused = !paused; controls(); if (!paused) update(true); }),
      iconBtn('more', 'More actions', (e) => menu([{ label: 'Bookmarks only', checked: f.marked, run: () => { f.marked = !f.marked; update(true); } }, { label: 'Save as JSON', icon: 'download', run: () => saveFile('messages.json', JSON.stringify(items.toReversed().map((m) => ({ time: new Date(m.at).toISOString(), direction: m.fromClient ? 'toServer' : 'toClient', type: typeOfMessage(m), text: m.bytes === undefined ? m.text : undefined, base64: m.bytes })), null, 2)) }, '-', ...actions], undefined, e.currentTarget))), el('div', { className: 'bar pad wsfacts' }, facts, rate));
  }
  function numbers() {
    const up = source.filter((m) => m.fromClient), down = source.filter((m) => !m.fromClient), sum = (l) => l.reduce((n, m) => n + weight(m), 0), bars = messageRate(source), top = Math.max(...bars.map((b) => b.count), 1), gone = source.findLast((m) => m.type === 'close'), span = source.length > 1 ? (source.at(-1).at - source[0].at) / 1000 : 0;
    const live = !gone && !!entry().ws?.open;
    facts.replaceChildren(live ? liveDot() : '', el('b', { className: live ? 'ok' : '', textContent: live ? 'Live' : 'Closed' }), ` · ${plural(down.length, 'message')} in, ${size(sum(down))} · ${number(up.length)} out, ${size(sum(up))}${span ? ` · ${(source.length / span).toFixed(1)} per second` : ''}`);
    rate.replaceChildren(...bars.map((b) => el('i', { style: `height:${Math.max(b.count ? 8 : 0, b.count / top * 100)}%`, title: `${clock(b.at)}: ${plural(b.count, 'message')} in ${b.seconds} s` })));
  }
  function update(force) {
    if (paused && !force) return;
    const before = items.length, top = list.scrollTop, had = ['channel', 'event', 'symbol'].map((k) => values(k).length).join();
    source = all().filter((m) => !m.held);
    items = source.filter(test()).toReversed();
    if (force || had !== ['channel', 'event', 'symbol'].map((k) => values(k).length).join()) { const typing = document.activeElement?.closest('.wsbar') && document.activeElement.type === 'text'; if (!typing) controls(); }
    if (performance.now() - last > 500 || force) { last = performance.now(); numbers(); }
    draw();
    if (!force && top > 4) list.scrollTop = top + (items.length - before) * ROW;
  }
  const open = (m) => { chosen = m.id; const older = items.slice(items.indexOf(m) + 1).find((x) => x.fromClient === m.fromClient && typeOfMessage(x) === 'text' && read(x).channel === read(m).channel && read(x).event === read(m).event); other = older; show(m, m.bytes === undefined ? m.text : hexOf(m.bytes), [older && btn('Changes', () => changes(older, m), { className: 'btn small', 'data-tip': 'What changed since the one before it of the same kind' }), iconBtn('pin', 'Bookmark', () => { if (!marks.delete(m.id)) marks.add(m.id); draw(); }), iconBtn('copy', 'Copy message', () => copy(m.text, 'Message copied'))]); draw(); };
  const changes = (a, b) => { const rows = diffBody(a.text, b.text).rows.filter((r) => r.top); show(b, rows.length ? rows.map((r) => `${r.path || 'line'}: ${JSON.stringify(r.old) ?? 'nothing'} → ${JSON.stringify(r.now) ?? 'nothing'}`).join('\n') : 'Nothing changed', [btn('Message', () => open(b), { className: 'btn small' })]); };
  list.addEventListener('scroll', draw, { passive: true });
  list.addEventListener('click', (e) => { const m = items.find((x) => String(x.id) === e.target.closest('.msg')?.dataset.id); if (m) open(m); });
  controls();
  return { head, list, update, draw };
}
