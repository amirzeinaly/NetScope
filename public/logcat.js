// Live device log, next to or apart from the traffic.
import { $, btn, copy, el, icon, iconBtn, menu, number, toast } from './ui.js';
import { call, prefs, remember, saveFile } from './lib.js';
import { check, empty, pick } from './kit.js';
import { deviceList } from './devices.js';
import { currentTab, showTab } from './shell.js';

const LEVELS = ['Verbose', 'Debug', 'Info', 'Warn', 'Error', 'Assert'], COLOR = { Verbose: 'muted', Debug: 'dim', Info: '', Warn: 'warn', Error: 'bad', Assert: 'bad' }, KEEP = 50_000, ROW = 20;
const f = { level: 'Verbose', text: '', regex: false, tag: '', app: '', marked: false };
let lines = [], fresh = 0, serial = '', running = false, paused = false, view = [], apps = [], range, marks = new Set(), grid, wrap = prefs.logWrap ?? false, follow = true;
const name = (d) => d.model.replaceAll('_', ' '), stamp = (at) => { const d = new Date(at); return `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}`; }, plain = (l) => `${stamp(l.at)} ${l.level[0]} ${l.tag}: ${l.text}`;
function matcher() {
  let test = () => true;
  if (f.text) { if (f.regex) { try { const r = new RegExp(f.text, 'i'); test = (l) => r.test(`${l.tag}: ${l.text}`); } catch { test = () => false; } } else { const w = f.text.toLowerCase(); test = (l) => `${l.tag}: ${l.text}`.toLowerCase().includes(w); } }
  const min = LEVELS.indexOf(f.level), tag = f.tag.toLowerCase();
  return (l) => LEVELS.indexOf(l.level) >= min && (!tag || l.tag.toLowerCase().includes(tag)) && (!f.app || l.uid === f.app) && (!f.marked || marks.has(l.n)) && (!range || (l.at >= range[0] && l.at <= range[1])) && test(l);
}
export function addLogs({ serial: from, lines: more }) {
  if (from !== serial) return;
  lines.push(...more);
  if (!running) { running = true; if (currentTab() === 'logcat') return showLogcat(); }
  if (lines.length > KEEP + 5000) lines = lines.slice(-KEEP);
  if (paused) { fresh += more.length; const b = $('logcat').querySelector('.waiting'); if (b) b.textContent = `${number(fresh)} new`; return; }
  if (currentTab() === 'logcat' && grid) refresh();
}
export function logsEnded({ serial: from, error }) { if (from !== serial) return; running = false; if (error) toast(`Logcat stopped: ${error}`, { bad: true }); if (currentTab() === 'logcat') showLogcat(); }
let queued;
function refresh() { queued ??= setTimeout(() => { queued = undefined; const m = matcher(); view = lines.filter(m); draw(); if (follow && !range) grid.scrollTop = grid.scrollHeight; }, 120); }
function draw() {
  if (!grid) return;
  const space = grid.firstElementChild, from = wrap ? Math.max(0, view.length - 2000) : Math.max(0, Math.floor(grid.scrollTop / ROW) - 10), to = wrap ? view.length : Math.min(view.length, from + Math.ceil(grid.clientHeight / ROW) + 20);
  space.style.height = wrap ? '' : `${view.length * ROW}px`;
  space.replaceChildren(...view.slice(from, to).map((l, i) => { const row = el('div', { className: `log ${COLOR[l.level]} ${marks.has(l.n) ? 'marked' : ''} ${/^\s+at |^Caused by:/.test(l.text) ? 'trace' : ''}`, 'data-n': l.n }, el('span', { className: 'dim', textContent: stamp(l.at) }), el('b', { textContent: l.level[0] }), el('span', { className: 'cut tagname', textContent: l.tag, title: l.tag }), el('span', { className: 'message', textContent: l.text })); if (!wrap) row.style.top = `${(from + i) * ROW}px`; return row; }));
  $('logcat').querySelector('.amount').textContent = `${number(view.length)} of ${number(lines.length)}`;
}
// The whole exception a line belongs to: lines of the same thread that follow each other.
function trace(l) { const i = lines.indexOf(l), part = (x) => x && x.tag === l.tag && x.tid === l.tid && x.level === l.level, out = [l]; for (let k = i - 1; part(lines[k]) && /^\s+at |^Caused by:|^\s*\.\.\./.test(lines[k + 1].text); k--) out.unshift(lines[k]); for (let k = i + 1; part(lines[k]) && /^\s+at |^Caused by:|^\s*\.\.\./.test(lines[k].text); k++) out.push(lines[k]); return out; }
// The log may have been started before this page was opened.
export async function openLogcat() { const { logs } = await call('GET', 'device/status'); if (!running && !range && logs.length) { serial = logs.includes(serial) ? serial : logs[0]; return start(true); } showLogcat(); }
async function start(on) { if (!serial) throw new Error('Connect a device first'); await call('POST', 'logcat', { serial, on }); running = on; if (on) { lines = await call('GET', `logcat?serial=${encodeURIComponent(serial)}`); apps = await call('GET', `device/apps?serial=${encodeURIComponent(serial)}`).catch(() => []); } showLogcat(); }
export function showLogcat() {
  const devices = deviceList().filter((d) => d.status === 'device');
  if (!devices.some((d) => d.serial === serial)) serial = devices[0]?.serial ?? '';
  const page = $('logcat'), set = (k) => (v) => { f[k] = v; refresh(); };
  if (!serial) { grid = undefined; return page.replaceChildren(empty('phone', 'No device is ready', 'Connect an Android device with USB debugging, or start an emulator.', btn('Go to Devices', () => showTab('sources'), { className: 'btn primary' }))); }
  grid = el('div', { className: `log-list mono ${wrap ? 'wrapped' : ''}`, tabIndex: 0, role: 'log', 'aria-label': 'Device log', onscroll: () => { if (!wrap) draw(); follow = grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 30; } }, el('div', { className: 'space' }));
  grid.oncontextmenu = (e) => { const l = view.find((x) => x.n === Number(e.target.closest('.log')?.dataset.n)); if (!l) return; e.preventDefault(); const all = trace(l); menu([{ label: 'Copy line', icon: 'copy', run: () => copy(plain(l), 'Line copied') }, { label: `Copy whole stack trace (${all.length} lines)`, icon: 'copy', disabled: all.length < 2, run: () => copy(all.map(plain).join('\n'), 'Stack trace copied') }, { label: marks.has(l.n) ? 'Remove bookmark' : 'Bookmark', icon: 'pin', run: () => { if (!marks.delete(l.n)) marks.add(l.n); refresh(); } }, '-', { label: `Only “${l.tag}”`, icon: 'filter', run: () => { f.tag = l.tag; showLogcat(); } }, { label: 'Requests at this time', icon: 'activity', run: async () => { const t = await import('./traffic.js'); t.showOnly(t.allEntries().filter((x) => Math.abs(x.startedAt - l.at) < 3000).map((x) => x.id), `Around ${stamp(l.at)}`); showTab('traffic'); } }], { x: e.clientX, y: e.clientY }); };
  page.replaceChildren(el('div', { className: 'toolbar2' }, pick('Device', devices.map((d) => [d.serial, name(d)]), serial, (v) => { serial = v; lines = []; running = false; showLogcat(); }), running ? btn([icon('stop'), 'Stop'], () => start(false)) : btn([icon('play'), 'Start'], () => start(true), { className: 'btn primary' }), pick('App', [['', 'All processes'], ...apps.map((a) => [a.uid, a.id])], f.app, set('app')), pick('Level', LEVELS, f.level, set('level')), el('input', { className: 'field', placeholder: 'Tag', 'aria-label': 'Tag', value: f.tag, oninput: (e) => set('tag')(e.target.value) }), el('input', { className: 'field grow', placeholder: 'Search the log', 'aria-label': 'Search the log', value: f.text, oninput: (e) => set('text')(e.target.value) }), check('Regex', f.regex, set('regex'))),
    el('div', { className: 'options' }, paused ? el('button', { type: 'button', className: 'btn small waiting', textContent: `${number(fresh)} new`, onclick: () => { paused = false; fresh = 0; showLogcat(); } }) : btn('Pause view', () => { paused = true; fresh = 0; showLogcat(); }, { className: 'btn small' }), btn('Clear view', () => { lines = []; marks = new Set(); refresh(); }, { className: 'btn small' }), check('Word wrap', wrap, (v) => { wrap = v; remember({ logWrap: v }); showLogcat(); }), check('Bookmarks only', f.marked, set('marked')), range && el('span', { className: 'chip' }, el('span', { textContent: `${stamp(range[0])} to ${stamp(range[1])}` }), el('button', { type: 'button', 'aria-label': 'Show all times', onclick: () => { range = undefined; showLogcat(); } }, icon('x'))), el('span', { className: 'grow' }), el('span', { className: 'dim amount' }), iconBtn('copy', 'Copy what is shown', () => copy(view.map(plain).join('\n'), `${number(view.length)} lines copied`)), iconBtn('download', 'Save what is shown', () => saveFile('logcat.txt', view.map(plain).join('\n'), 'text/plain'))), grid);
  if (!lines.length && !running) grid.append(empty('terminal', 'The log is not running', 'Start it here. While it runs, lines are saved with the session and can be found again from a request.'));
  refresh();
}
// Opens the log at the time of a request. Times are corrected for the device's clock.
export async function relatedLogs(e, side = 'around', seconds = 5) {
  const from = side === 'after' ? e.startedAt : e.startedAt - seconds * 1000, to = side === 'before' ? e.startedAt : e.startedAt + (e.duration ?? 0) + seconds * 1000, found = await call('GET', `events?kinds=log&from=${Math.round(from)}&to=${Math.round(to)}`);
  if (!found.length) throw new Error('No log lines were saved at that time. Start Logcat before the request is made.');
  serial = found[0].data.serial;
  lines = found.map((x, i) => ({ at: x.at, n: -i - 1, ...x.data }));
  Object.assign(f, { level: 'Verbose', text: '', tag: '', app: '', marked: false });
  range = [from, to];
  running = false;
  showTab('logcat');
  toast('Close in time does not mean one caused the other', { ms: 4000 });
}
