// Entry point: navigation, theme, status bar, shortcuts and the live event stream.
import { $, copy, el, icon, iconBtn, store, toast } from './ui.js';
import { call, prefs } from './lib.js';
import { initDevices, renderDevices } from './devices.js';
import { closeInspector, current, openTabAt } from './inspector.js';
import { initRules, renderRules } from './rules.js';
import { editAndResend, resend } from './actions.js';
import { initSend } from './send.js';
import { initSettings, renderSettings } from './settings.js';
import { clearFilters, copyUrls, deleteEntries, focusSearch, initTraffic, picked, remove, reset, setConnected, setPaused, showErrors, toggleRecording, togglePin, update } from './traffic.js';

const TABS = { traffic: ['activity', 'Traffic'], rules: ['rules', 'Rules'], send: ['send', 'Send'], sources: ['sources', 'Sources'], settings: ['settings', 'Settings'] };
const nav = Object.fromEntries(Object.entries(TABS).map(([id, [name, label]]) => [id, el('button', { type: 'button', className: `nav ${id === 'settings' ? 'push' : ''}`, 'data-tip': label, 'aria-label': label, onclick: () => showTab(id) }, icon(name), el('span', { className: 'count', hidden: true }))]));
export function showTab(id) {
  for (const name of Object.keys(TABS)) {
    $(name).hidden = name !== id;
    if (name === id) nav[name].setAttribute('aria-current', 'page'); else nav[name].removeAttribute('aria-current');
  }
  if (id === 'sources') renderDevices().catch((err) => toast(err.message, { bad: true }));
}
function badge(id, n, note, warn = false) {
  const count = nav[id].querySelector('.count');
  count.textContent = n;
  count.hidden = !n;
  count.classList.toggle('attention', warn);
  nav[id].setAttribute('aria-label', n ? `${TABS[id][1]}, ${n} ${note}` : TABS[id][1]);
}

/* Theme */
const dark = matchMedia('(prefers-color-scheme: dark)'), theme = () => store.get('theme') ?? (dark.matches ? 'dark' : 'light');
const themeButton = el('button', { type: 'button', className: 'nav', onclick() { store.set('theme', theme() === 'dark' ? 'light' : 'dark'); drawTheme(); } });
function drawTheme() {
  const other = theme() === 'dark' ? 'Light theme' : 'Dark theme';
  document.documentElement.style.colorScheme = theme();
  themeButton.replaceChildren(icon(theme() === 'dark' ? 'sun' : 'moon'));
  themeButton.dataset.tip = other;
  themeButton.setAttribute('aria-label', other);
}

/* Status bar. Its buttons stay in place and only their text changes, so focus and tooltips survive busy traffic. */
const run = (work) => () => Promise.resolve().then(work).catch((err) => toast(err.message, { bad: true }));
const item = (onclick, tip, cls = '') => el('button', { type: 'button', className: cls, onclick: run(onclick), 'data-tip': tip });
const bar = {
  state: item(() => toggleRecording(), 'Pause or resume recording', 'state'), proxy: item(() => copy(proxyAddress, 'Proxy address copied'), 'Copy address'), devices: item(() => showTab('sources'), 'Open Sources'),
  selected: el('span', { className: 'part' }), total: item(() => clearFilters(), 'Show all'), errors: item(() => { showTab('traffic'); showErrors(); }, 'Show only errors'),
};
let connected = false, lost = false, counts = { total: 0, shown: 0, errors: 0, selected: 0, recording: true }, proxyAddress = '';
const number = (n) => n.toLocaleString('en');
function drawStatus() {
  const { total, shown, errors, selected, recording } = counts;
  bar.state.textContent = !connected ? (lost ? 'Disconnected' : 'Connecting…') : recording ? 'Recording' : 'Paused';
  bar.state.className = `state ${!connected ? (lost ? 'bad' : 'warn') : recording ? 'ok' : 'warn'}`;
  bar.proxy.hidden = !proxyAddress;
  bar.proxy.textContent = `Proxy ${proxyAddress}`;
  bar.selected.hidden = selected < 2;
  bar.selected.textContent = `${number(selected)} selected`;
  bar.total.textContent = shown === total ? `${number(total)} ${total === 1 ? 'request' : 'requests'}` : `${number(shown)} of ${number(total)} requests`;
  bar.errors.replaceChildren(icon('alert'), `${number(errors)} ${errors === 1 ? 'error' : 'errors'}`);
  bar.errors.className = errors ? 'bad' : '';
}

/* Shortcuts */
const KEYS = { 'Ctrl F': 'Filter requests, or search the body when it has focus', '↑ ↓': 'Move through requests', 'Shift ↑ ↓': 'Select several', Enter: 'Go to the details', Esc: 'Close the details', 'Ctrl C': 'Copy URL', R: 'Resend', E: 'Edit and resend', P: 'Pin or unpin', Del: 'Delete', '1 2 3': 'Overview, Request, Response', 'Ctrl Enter': 'Send, on the Send page', '?': 'This list' };
function showShortcuts() {
  $('dialog').replaceChildren(el('div', { className: 'bar' }, el('h1', { className: 'grow', textContent: 'Keyboard shortcuts' }), iconBtn('x', 'Close', () => $('dialog').close())), el('dl', { className: 'facts keys' }, Object.entries(KEYS).flatMap(([key, text]) => [el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: text })])));
  $('dialog').showModal();
}
addEventListener('keydown', (e) => {
  const full = document.querySelector('.pane.full'), ctrl = e.ctrlKey || e.metaKey, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.defaultPrevented || $('dialog').open) return;
  if (e.key === 'Escape' && full) return full.classList.remove('full');
  if (e.key === 'f' && ctrl) {
    e.preventDefault();
    const find = document.activeElement.closest?.('.pane')?.querySelector('.find');
    if (find) { find.focus(); find.select(); } else { showTab('traffic'); focusSearch(); }
    return;
  }
  if (typing) return;
  if (e.key === '?') return showShortcuts();
  if ($('traffic').hidden) return;
  const list = picked(), one = list[0];
  if (e.key === 'Escape' && current() && !prefs.solo) return closeInspector();
  if (!one) return;
  if (e.key === 'c' && ctrl) { if (!getSelection().toString()) copyUrls(list); return; }
  if (ctrl || e.altKey) return;
  if (e.key === 'Delete') deleteEntries(list, (n) => `${n} deleted`);
  else if (e.key === 'p') run(() => togglePin(list))();
  else if (e.key === 'r' && one.kind === 'http' && !one.held) run(() => resend(one))();
  else if (e.key === 'e' && one.kind === 'http' && !one.held) { e.preventDefault(); run(() => editAndResend(one))(); }
  else if ('123'.includes(e.key)) openTabAt(e.key - 1);
});

/* Live events */
const events = { entry: (e) => update(e.entry), removed: (e) => remove(e.id), paused: (e) => setPaused(e.paused) };
function connect() {
  const ws = new WebSocket(`ws://${location.host}/`);
  ws.onopen = async () => {
    try {
      const state = await call('GET', 'state');
      connected = true;
      proxyAddress = `127.0.0.1:${state.proxyPort}`;
      reset(state.entries);
      renderRules(state.rules);
      renderSettings(state.network);
      setPaused(state.paused);
      setConnected(true);
      if (lost) toast('Reconnected');
      lost = false;
      drawStatus();
    } catch (err) { toast(err.message, { bad: true }); }
  };
  ws.onmessage = ({ data }) => { const event = JSON.parse(data); events[event.type](event); };
  ws.onclose = () => {
    if (!lost) toast('Lost connection to NetScope. Trying again…', { bad: true });
    connected = false;
    lost = true;
    drawStatus();
    setTimeout(connect, 1500);
  };
}

$('side').append(el('div', { className: 'logo' }, icon('logo')), ...Object.values(nav), themeButton);
$('status').append(bar.state, bar.proxy, bar.devices, el('span', { className: 'grow' }), bar.selected, bar.total, bar.errors, el('button', { type: 'button', 'data-tip': 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: showShortcuts }, icon('keyboard')));
bar.devices.textContent = 'No devices';
dark.onchange = drawTheme;
drawTheme();
drawStatus();
initTraffic({ counts(next) { counts = next; drawStatus(); }, sources: () => showTab('sources') });
initRules((n) => badge('rules', n, 'active'));
initSend();
initDevices((n, warn) => { badge('sources', n, 'connected', warn); bar.devices.textContent = n ? `${n} ${n === 1 ? 'device' : 'devices'}` : 'No devices'; });
initSettings();
showTab('traffic');
connect();
