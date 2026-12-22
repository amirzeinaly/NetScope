// Entry point: tabs, theme and the live event stream.
import { $, call, fail, icon, say } from './lib.js';
import { initDevices, renderDevices } from './devices.js';
import { initRules, renderRules } from './rules.js';
import { initSend } from './send.js';
import { initSettings, renderSettings } from './settings.js';
import { initTraffic, remove, reset, setPaused, update } from './traffic.js';

const tabs = document.querySelectorAll('[data-tab]');
export function showTab(name) {
  for (const main of document.querySelectorAll('main')) main.hidden = main.id !== name;
  for (const b of tabs) b.toggleAttribute('aria-current', b.dataset.tab === name);
  if (name === 'devices') renderDevices().catch(fail);
}

const dark = matchMedia('(prefers-color-scheme: dark)');
function setTheme(theme) {
  document.documentElement.style.colorScheme = theme;
  $('theme').firstElementChild.replaceWith(icon(theme === 'dark' ? 'sun' : 'moon'));
}
const theme = () => localStorage.theme ?? (dark.matches ? 'dark' : 'light');

const events = {
  entry: (e) => update(e.entry),
  removed: (e) => remove(e.id),
  paused: (e) => setPaused(e.paused),
};
let lost = false;
function connect() {
  const ws = new WebSocket(`ws://${location.host}/`);
  ws.onopen = async () => {
    try {
      const state = await call('GET', 'state');
      reset(state.entries);
      renderRules(state.rules);
      renderSettings(state.network);
      setPaused(state.paused);
      if (lost) say('Reconnected');
      lost = false;
    } catch (err) { fail(err); }
  };
  ws.onmessage = ({ data }) => {
    const event = JSON.parse(data);
    events[event.type](event);
  };
  ws.onclose = () => {
    if (!lost) say('Lost connection to NetScope. Start it again with npm start.', true);
    lost = true;
    setTimeout(connect, 1500);
  };
}

for (const b of document.querySelectorAll('[data-icon]')) b.prepend(icon(b.dataset.icon));
for (const b of tabs) b.onclick = () => showTab(b.dataset.tab);
$('theme').onclick = () => setTheme(localStorage.theme = theme() === 'dark' ? 'light' : 'dark');
dark.onchange = () => setTheme(theme());
setTheme(theme());
initTraffic();
initRules();
initSend();
initDevices();
initSettings();
showTab('traffic');
connect();
