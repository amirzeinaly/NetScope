// Entry point: puts the pages into the shell and keeps them up to date with NetScope.
import { menu, store, toast } from './ui.js';
import { call } from './lib.js';
import { initKeys, openPalette } from './commands.js';
import { deviceList, initDevices, renderDevices } from './devices.js';
import { inspect, openTabAt } from './inspector.js';
import { drawView, initRules, renderRules, ruleHit, showRules } from './rules.js';
import { environmentItems, initEnvironments, setVariables, showEnvironments } from './environments.js';
import { showFind } from './find.js';
import { addLogs, logsEnded, openLogcat } from './logcat.js';
import { showMcp } from './mcp-page.js';
import { recordingChanged } from './preview.js';
import { showReplay } from './replay.js';
import { activeProfile, profileItems } from './simulation.js';
import { initSend } from './send.js';
import { drawAppearance, initSettings, renderSettings } from './settings.js';
import { initShell, setBadge, setNetwork, setSource, setStatus, showTab } from './shell.js';
import { applyChanges, byId, chooseSource, chosenSource, clearFilters, initTraffic, reset, seenSources, setConnected, setPaused, showErrors, toggleRecording } from './traffic.js';
import { applyFont } from './viewer.js';
import { initCompare } from './compare.js';
import { docChanged, onDoc, saveDoc, setDocs } from './docs.js';
import { connectExtensions } from './extensions.js';
import { initExplorer, showExplorer } from './explorer.js';
import { initInsights, showInsights } from './insights.js';
import { setSessions, showSessions, workspaceItems } from './sessions.js';
import { showTools } from './tools.js';

// A window with just one request, opened from the inspector.
const alone = new URLSearchParams(location.search).get('inspect');
if (alone) { document.body.classList.add('alone'); if (top === window) addEventListener('pagehide', () => store.set('detached', { w: innerWidth, h: innerHeight, x: screenX, y: screenY })); }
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

async function reload() {
  const state = await call('GET', 'state');
  setDocs(state.docs);
  reset(state.entries);
  renderRules(state.rules);
  setPaused(state.paused);
  setSessions(state);
  setVariables(state);
}
const events = { reload: () => reload().catch((e) => toast(e.message, { bad: true })), doc: docChanged, notice: (e) => toast(e.text, { bad: e.bad, ms: 8000 }), workspaces: (e) => setSessions({ workspace: e }), events: () => {}, logs: addLogs, logsEnded, recording: recordingChanged, ruleHit, ruleStep: () => {}, batch: (e) => applyChanges(e.entries, e.removed), paused: (e) => setPaused(e.paused) };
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
      setDocs(state.docs);
      reset(state.entries);
      renderRules(state.rules);
      setSessions(state);
      setVariables(state);
      renderSettings(state.network);
      setPaused(state.paused);
      setStatus({ connection, proxy: `127.0.0.1:${state.proxyPort}` });
      early.forEach(deliver);
      early = undefined;
      drawSource();
      if (again) toast('Reconnected');
      if (alone) { const e = byId(alone); document.title = e ? `${e.method} ${e.path} - NetScope` : 'NetScope'; inspect(e); }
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

initShell({ sources: pickSource, palette: openPalette, workspaces: workspaceItems, environments: environmentItems, network: profileItems, shown: { logcat: openLogcat, mcp: showMcp, rules: showRules, environments: showEnvironments, replay: showReplay, find: showFind, sources: renderDevices, settings: drawAppearance, insights: showInsights, explorer: showExplorer, sessions: showSessions, tools: showTools }, toggleRecording, clearFilters, showErrors });
applyFont();
initTraffic({ report: setStatus, sources: () => showTab('sources'), sourcesChanged: drawSource });
connectExtensions(saveDoc);
initCompare();
initEnvironments();
onDoc('simulation', () => { setNetwork(activeProfile()?.name); drawView(); });
initExplorer();
initInsights();
initRules((n) => setBadge('rules', n, 'active'));
initSend();
initDevices((n, warn) => { setBadge('sources', n, 'connected', { warn, plain: true }); drawSource(); });
initSettings();
initKeys({ openTabAt });
drawSource();
connect();
