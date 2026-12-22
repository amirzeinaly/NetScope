// Entry point: puts the pages into the shell and keeps them up to date with NetScope.
import { menu, toast } from './ui.js';
import { call } from './lib.js';
import { initKeys, openPalette } from './commands.js';
import { deviceList, initDevices, renderDevices } from './devices.js';
import { openTabAt } from './inspector.js';
import { initRules, renderRules } from './rules.js';
import { initSend } from './send.js';
import { drawAppearance, initSettings, renderSettings } from './settings.js';
import { initShell, setBadge, setSource, setStatus, showTab } from './shell.js';
import { applyChanges, chooseSource, chosenSource, clearFilters, initTraffic, reset, seenSources, setConnected, setPaused, showErrors, toggleRecording } from './traffic.js';
import { applyFont } from './viewer.js';

let connection = 'connecting';
const name = (device) => device.model.replaceAll('_', ' ').trim();
function drawSource() {
  const chosen = chosenSource(), devices = deviceList().filter((d) => d.connected), device = devices.find((d) => name(d) === chosen);
  const state = connection !== 'connected' ? connection : (device ? [device] : devices).some((d) => d.status !== 'device') ? 'error' : devices.length ? 'connected' : 'idle';
  setSource(chosen ?? 'All Sources', state);
}
async function pickSource(button) {
  await renderDevices().catch(() => {});
  const chosen = chosenSource(), devices = deviceList().filter((d) => d.connected).map(name), others = [...seenSources()].filter((s) => !devices.includes(s)).sort(), choice = (label) => ({ label, checked: chosen === label, run: () => chooseSource(label) });
  menu([{ label: 'All Sources', checked: !chosen, run: () => chooseSource() }, devices.length > 0 && { title: 'Connected devices' }, ...devices.map(choice), others.length > 0 && { title: 'Seen in traffic' }, ...others.map(choice), '-', { label: 'Manage sources', icon: 'phone', run: () => showTab('sources') }], undefined, button);
}

const events = { batch: (e) => applyChanges(e.entries, e.removed), paused: (e) => setPaused(e.paused) };
const RETRY_MS = 1500;
function connect() {
  const ws = new WebSocket(`ws://${location.host}/`);
  let early = [];
  const deliver = (event) => events[event.type](event);
  ws.onopen = async () => {
    try {
      const state = await call('GET', 'state'), again = connection === 'disconnected';
      connection = 'connected';
      setConnected(true);
      reset(state.entries);
      renderRules(state.rules);
      renderSettings(state.network);
      setPaused(state.paused);
      setStatus({ connection, proxy: `127.0.0.1:${state.proxyPort}` });
      early.forEach(deliver);
      early = undefined;
      drawSource();
      if (again) toast('Reconnected');
    } catch (err) { toast(err.message, { bad: true }); }
  };
  // What arrives while the list is loading waits for it.
  ws.onmessage = ({ data }) => { const event = JSON.parse(data); if (early) early.push(event); else deliver(event); };
  ws.onclose = () => {
    if (connection !== 'disconnected') toast('Lost connection to NetScope. Trying again…', { bad: true });
    connection = 'disconnected';
    setStatus({ connection });
    setConnected(false);
    drawSource();
    setTimeout(connect, RETRY_MS);
  };
}

initShell({ sources: pickSource, palette: openPalette, shown: { sources: renderDevices, settings: drawAppearance }, toggleRecording, clearFilters, showErrors });
applyFont();
initTraffic({ report: setStatus, sources: () => showTab('sources'), sourcesChanged: drawSource, });
initRules((n) => setBadge('rules', n, 'active'));
initSend();
initDevices((n, warn) => { setBadge('sources', n, 'connected', { warn, plain: true }); drawSource(); });
initSettings();
initKeys({ openTabAt });
drawSource();
connect();
