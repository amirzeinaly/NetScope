// The frame around every page: title bar, sidebar, theme and status bar.
import { $, copy, el, icon, MAC, menu, number, store, toast } from './ui.js';
import { prefs, remember } from './lib.js';

export const PAGES = {
  traffic: ['activity', 'Traffic', 'Ctrl+1'], insights: ['chart', 'Insights', 'Ctrl+2'], explorer: ['tree', 'API Explorer', 'Ctrl+3'], send: ['send', 'Send', 'Ctrl+4'], rules: ['rules', 'Rules', 'Ctrl+5'], sources: ['phone', 'Devices', 'Ctrl+6'], sessions: ['archive', 'Sessions', 'Ctrl+7'],
  compare: ['split', 'Compare'], logcat: ['terminal', 'Logcat', 'Ctrl+8'], environments: ['globe', 'Environments'], tools: ['tools', 'Data tools'], replay: ['resend', 'Replay requests'], find: ['search', 'Search everything', 'Ctrl+Shift+F'], mcp: ['plug', 'MCP server'], settings: ['settings', 'Settings', 'Ctrl+,'],
};
// Reached from the page menu, the command palette and where they are needed, so the sidebar stays short.
const ASIDE = ['logcat', 'compare', 'environments', 'tools', 'replay', 'find'];
const THEMES = { dark: ['moon', 'Dark'], light: ['sun', 'Light'], system: ['monitor', 'System'] };
const run = (work) => () => Promise.resolve().then(work).catch((err) => toast(err.message, { bad: true }));

function logo() {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 30 20');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', 'M0 20 6.5 1.5C6.9 .6 7.7 0 8.7 0H12l5.5 11.5L21 1.5C21.4 .6 22.2 0 23.2 0H30l-6.5 18.5c-.4 .9-1.2 1.5-2.2 1.5H18L12.5 8.5 9 18.5C8.6 19.4 7.8 20 6.8 20z');
  svg.append(path);
  return svg;
}

/* Theme */
const system = matchMedia('(prefers-color-scheme: dark)');
export const theme = () => store.get('theme') ?? 'system';
const themeButton = el('button', { type: 'button', className: 'nav push', 'data-tip': 'Theme', 'aria-label': 'Theme', onclick: () => menu(Object.entries(THEMES).map(([id, [name, label]]) => ({ label, icon: name, checked: theme() === id, run: () => setTheme(id) })), undefined, themeButton) });
export function setTheme(id) { store.set('theme', id); drawTheme(); }
export const nextTheme = () => setTheme({ dark: 'light', light: 'system', system: 'dark' }[theme()]);
function drawTheme() {
  const id = theme(), dark = id === 'system' ? system.matches : id === 'dark';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  themeButton.replaceChildren(icon(id === 'system' ? 'monitor' : dark ? 'sun' : 'moon'));
  // The desktop app paints the system's window buttons in this colour.
  document.querySelector('meta[name=theme-color]').content = dark ? '#11141a' : '#f4f6f8';
}

/* Title bar */
const pageName = el('span'), pageButton = el('button', { type: 'button', className: 'pick-title', onclick: () => menu(Object.entries(PAGES).map(([id, [name, label, key]]) => ({ label, icon: name, key, run: () => showTab(id) })), undefined, pageButton) }, pageName, icon('down'));
const sourceDot = el('span', { className: 'dot' }), sourceText = el('span', { className: 'cut' });
const sourceButton = el('button', { type: 'button', className: 'pick-title', onclick: run(() => openSources(sourceButton)) }, icon('phone'), sourceDot, sourceText, icon('down'));
let openSources;
export function setSource(name, state) {
  const [color, text] = { connected: ['ok', 'Connected'], idle: ['muted', 'No device connected'], connecting: ['warn', 'Connecting'], disconnected: ['bad', 'Disconnected from NetScope'], error: ['bad', 'The device needs attention'] }[state];
  sourceText.textContent = name;
  sourceDot.className = `dot ${color}`;
  sourceButton.dataset.tip = `${name}: ${text}`;
  sourceButton.setAttribute('aria-label', `Source: ${name}, ${text}`);
}

/* Sidebar */
const nav = Object.fromEntries(Object.entries(PAGES).map(([id, [name, label, key]]) => [id, el('button', { type: 'button', className: 'nav', 'data-tip': label, 'data-key': key, 'aria-label': label, onclick: () => showTab(id) }, icon(name), el('span', { className: 'count', hidden: true }))]));
const onShow = {};
export function showTab(id) {
  for (const name of Object.keys(PAGES)) {
    $(name).hidden = name !== id;
    if (name === id) nav[name].setAttribute('aria-current', 'page'); else nav[name].removeAttribute('aria-current');
  }
  pageName.textContent = PAGES[id][1];
  document.title = `${PAGES[id][1]} - NetScope`;
  run(() => onShow[id]?.())();
}
export const currentTab = () => Object.keys(PAGES).find((id) => !$(id).hidden);
export function setBadge(id, n, note, { warn = false, plain = false } = {}) {
  const count = nav[id].querySelector('.count');
  count.textContent = n;
  count.hidden = !n;
  count.classList.toggle('attention', warn);
  count.classList.toggle('plain', plain);
  nav[id].setAttribute('aria-label', n ? `${PAGES[id][1]}, ${n} ${note}` : PAGES[id][1]);
}
export function toggleSidebar() { remember({ sidebar: !prefs.sidebar }); document.body.classList.toggle('no-side', !prefs.sidebar); }

/* Status bar. Its parts stay in place and only their text changes, so focus and tooltips survive busy traffic. */
const part = (onclick, tip) => el('button', { type: 'button', onclick: run(onclick), 'data-tip': tip });
const dot = el('span', { className: 'dot' }), stateText = el('span'), handlers = {};
const bar = {
  state: part(() => handlers.toggleRecording(), 'Pause or resume recording'), proxy: part(() => copy(info.proxy, 'Proxy address copied'), 'Copy the proxy address'), total: part(() => handlers.clearFilters(), 'Show all requests'), errors: part(() => { showTab('traffic'); handlers.showErrors(); }, 'Show only errors'),
  selected: el('span', { className: 'item' }), encoding: el('span', { className: 'item', 'data-tip': 'Text encoding of the selected response' }), format: el('span', { className: 'item', 'data-tip': 'Content type of the selected response' }),
};
bar.state.append(dot, stateText);
// Shown all the time, so nobody forgets that production is active or that the network is being slowed down.
const envPart = part(() => menu(handlers.environments(), undefined, envPart), 'Active environment'), netPart = part(() => menu(handlers.network(), undefined, netPart), 'Network simulation');
export function setEnvironment(name, production) { envPart.textContent = name; envPart.className = production ? 'bad' : ''; }
export function setNetwork(name) { netPart.textContent = name ? `Simulating ${name}` : 'Normal network'; netPart.className = name ? 'warn' : ''; }
let info = { connection: 'connecting', recording: true, proxy: '', total: 0, shown: 0, errors: 0, selected: 0 };
export function setStatus(change) {
  info = { ...info, ...change };
  const { connection, recording, total, shown, errors, selected, content } = info, up = connection === 'connected';
  dot.className = `dot ${!up ? (connection === 'connecting' ? 'warn' : 'bad') : recording ? 'ok' : 'orange'}`;
  stateText.textContent = up ? (recording ? 'Proxy running' : 'Recording paused') : connection === 'connecting' ? 'Connecting…' : 'Disconnected';
  bar.proxy.hidden = !info.proxy;
  bar.proxy.textContent = info.proxy;
  bar.total.textContent = shown === total ? `${number(total)} ${total === 1 ? 'request' : 'requests'}` : `${number(shown)} of ${number(total)} requests`;
  bar.errors.textContent = `${number(errors)} ${errors === 1 ? 'error' : 'errors'}`;
  bar.errors.className = errors ? 'bad' : '';
  bar.selected.hidden = selected < 2;
  bar.selected.textContent = `${number(selected)} selected`;
  bar.encoding.hidden = !content?.encoding;
  bar.encoding.textContent = content?.encoding ?? '';
  bar.format.hidden = !content?.format;
  bar.format.textContent = content?.format ?? '';
}

const workspaceButton = el('button', { type: 'button', className: 'pick-title workspace', 'data-tip': 'Workspace' }, icon('box'), el('span', { className: 'cut workspace-name' }), icon('down'));
export function initShell({ sources, palette, shown, workspaces, ...status }) {
  openSources = sources;
  Object.assign(onShow, shown);
  Object.assign(handlers, status);
  $('title').append(el('div', { className: 'left' }, el('span', { className: 'brand' }, logo(), 'NetScope'), el('span', { className: 'sep' }), pageButton, workspaceButton), sourceButton, el('div', { className: 'right' }, el('button', { type: 'button', className: 'palette-key', 'data-tip': 'Commands', onclick: palette }, icon('command'), MAC ? 'K' : 'Ctrl K')));
  const { settings, mcp, ...pages } = nav;
  $('side').append(...Object.entries(pages).filter(([id]) => !ASIDE.includes(id)).map(([, b]) => b), mcp, themeButton, settings);
  mcp.classList.add('push');
  themeButton.classList.remove('push');
  workspaceButton.onclick = () => menu(workspaces(), undefined, workspaceButton);
  $('status').append(bar.state, bar.proxy, bar.total, bar.errors, bar.selected, el('span', { className: 'grow' }), envPart, netPart, bar.encoding, bar.format);
  document.body.classList.toggle('no-side', !prefs.sidebar);
  document.body.classList.toggle('desktop', / Electron\//.test(navigator.userAgent));
  system.onchange = drawTheme;
  drawTheme();
  setStatus({});
  showTab('traffic');
}
