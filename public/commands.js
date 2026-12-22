// Every command once: the palette lists them and the keyboard runs them.
import { $, el, icon, toast } from './ui.js';
import { letter, prefs, remember } from './lib.js';
import { closeInspector, current, currentViewer, toggleInspector, toggleLayout, toggleMaximize, toggleSplit } from './inspector.js';
import { copySnippet, editAndResend, resend } from './actions.js';
import { clearFilters, clearTraffic, copyUrls, deletePicked, exportHar, focusSearch, hasFilters, importHar, isRecording, jumpToLatest, openFilters, picked, resetLayout, saveResponse, selectAll, setFollow, togglePin, toggleRecording } from './traffic.js';
import { currentTab, nextTheme, showTab, toggleSidebar } from './shell.js';
import { openRule } from './rules.js';
import { zoom } from './viewer.js';

const MAC = /Mac/.test(navigator.platform), RECENT = 5;
const one = () => picked().length === 1 ? picked()[0] : undefined, http = () => one()?.kind === 'http' && !one().held, onTraffic = () => currentTab() === 'traffic';
const traffic = (work) => () => { showTab('traffic'); return work(); };
const command = (id, group, title, iconName, run, { key, when = () => true } = {}) => ({ id, group, title, icon: iconName, run, key, when });
export const COMMANDS = [
  command('traffic', 'Go to', 'Go to Traffic', 'activity', () => showTab('traffic'), { key: 'Ctrl+1' }), command('rules', 'Go to', 'Go to Rules', 'rules', () => showTab('rules'), { key: 'Ctrl+2' }), command('send', 'Go to', 'Go to Send', 'send', () => showTab('send'), { key: 'Ctrl+3' }), command('sources', 'Go to', 'Go to Sources', 'phone', () => showTab('sources'), { key: 'Ctrl+4' }), command('settings', 'Go to', 'Open Settings', 'settings', () => showTab('settings'), { key: 'Ctrl+,' }),
  command('start', 'Traffic', 'Start recording', 'play', toggleRecording, { when: () => !isRecording() }), command('pause', 'Traffic', 'Pause recording', 'pause', toggleRecording, { when: isRecording }), command('clear', 'Traffic', 'Clear traffic', 'trash', traffic(clearTraffic), { key: 'Ctrl+L' }), command('find', 'Traffic', 'Focus search', 'search', traffic(focusSearch), { key: 'Ctrl+F' }),
  command('filters', 'Traffic', 'Open filters', 'filter', traffic(openFilters), { key: 'Ctrl+Shift+F' }), command('unfilter', 'Traffic', 'Clear filters', 'x', clearFilters, { when: hasFilters }), command('latest', 'Traffic', 'Jump to latest', 'down', traffic(jumpToLatest)), command('export', 'Traffic', 'Export traffic (HAR)', 'download', () => exportHar()), command('import', 'Traffic', 'Import traffic (HAR)', 'upload', importHar),
  command('resend', 'Request', 'Resend request', 'resend', () => resend(one()), { key: 'Ctrl+Enter', when: () => onTraffic() && http() }), command('edit', 'Request', 'Edit and resend', 'edit', () => editAndResend(one()), { when: http }), command('url', 'Request', 'Copy URL', 'copy', () => copyUrls(picked()), { when: () => picked().length > 0 }), command('curl', 'Request', 'Copy as cURL', 'code', () => copySnippet('cURL', one()), { key: 'Ctrl+Shift+C', when: http }),
  command('save', 'Request', 'Save response', 'download', () => saveResponse(current()), { key: 'Ctrl+S', when: () => current()?.size > 0 }), command('pin', 'Request', 'Pin or unpin', 'pin', () => togglePin(picked()), { key: 'Ctrl+P', when: () => picked().length > 0 }), command('delete', 'Request', 'Delete selected requests', 'trash', deletePicked, { when: () => picked().length > 0 }), command('all', 'Request', 'Select all requests', 'check', traffic(selectAll)), command('rule', 'Request', 'New rule', 'plus', () => openRule({})),
  command('inspector', 'View', 'Toggle inspector', 'side', traffic(toggleInspector)), command('layout', 'View', 'Toggle layout, beside or below', 'bottom', traffic(toggleLayout)), command('max', 'View', 'Maximize inspector', 'max', traffic(toggleMaximize), { when: () => !!current() }), command('split', 'View', 'Request and response side by side', 'split', traffic(toggleSplit), { when: () => !!current() }),
  command('wrap', 'View', 'Toggle word wrap', 'wrap', () => { remember({ wrap: !prefs.wrap }); currentViewer()?.setWrap(prefs.wrap); toast(prefs.wrap ? 'Word wrap on' : 'Word wrap off'); }), command('follow', 'View', 'Toggle following new requests', 'down', () => { setFollow(!prefs.follow); toast(prefs.follow ? 'Following new requests' : 'Not following'); }), command('sidebar', 'View', 'Toggle sidebar', 'side', toggleSidebar, { key: 'Ctrl+B' }), command('theme', 'View', 'Toggle theme', 'sun', nextTheme), command('reset', 'View', 'Reset layout', 'resend', resetLayout),
];
// Shortcuts that are not commands of their own.
export const OTHER_KEYS = { 'Ctrl+K': 'Commands', 'Ctrl+C': 'Copy the URL, or the content in the viewer', 'Ctrl+A': 'Select everything in the list or viewer', 'Ctrl+W': 'Close the inspector', 'Ctrl++': 'Larger text in the viewer', 'Ctrl+-': 'Smaller text in the viewer', 'Ctrl+0': 'Normal text size', 'Up / Down': 'Move through requests', 'Home / End': 'First or last request', 'Shift+Up / Down': 'Select several requests', 'E': 'Edit and resend', 'Del': 'Delete selected requests', '1 to 4': 'Response, Request, Headers, Timing', 'Esc': 'Close what is open', 'F11': 'Full screen, in the desktop app' };
const run = (c) => Promise.resolve().then(c.run).catch((err) => toast(err.message, { bad: true }));

/* Palette */
// Letters in order are enough; matches at word starts and in a row come first.
function fuzzy(text, query) {
  const lower = text.toLowerCase(), hits = [];
  let score = 0, from = 0;
  for (const letter of query.toLowerCase().replaceAll(' ', '')) {
    const at = lower.indexOf(letter, from);
    if (at < 0) return undefined;
    score += at === from && hits.length ? 3 : at === 0 || lower[at - 1] === ' ' ? 2 : -(at - from) / 10;
    hits.push(at);
    from = at + 1;
  }
  return { score, hits };
}
export function openPalette() {
  const dialog = $('palette'), input = el('input', { type: 'text', placeholder: 'Type a command…', 'aria-label': 'Search commands', spellcheck: false, role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'commands' }), list = el('div', { id: 'commands', role: 'listbox' });
  if (dialog.open) return dialog.close();
  let shown = [], at = 0;
  const back = document.activeElement;
  const row = (c, hits = []) => {
    const enabled = c.when(), node = el('div', { className: 'command', role: 'option', id: `command-${c.id}`, 'aria-disabled': String(!enabled), onclick: () => choose(c), onmousemove: () => { const i = shown.findIndex((s) => s.node === node); if (i >= 0 && i !== at) { at = i; mark(); } } }, icon(c.icon), el('span', {}, [...c.title].map((letter, i) => hits.includes(i) ? el('b', { textContent: letter }) : letter)), c.key && el('kbd', { textContent: MAC ? c.key.replace('Ctrl', '⌘') : c.key }));
    if (enabled) shown.push({ c, node });
    return node;
  };
  const mark = () => { shown.forEach(({ node }, i) => node.setAttribute('aria-selected', String(i === at))); const now = shown[at]?.node; now?.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', now?.id ?? ''); };
  const draw = () => {
    shown = [];
    at = 0;
    const recent = prefs.recent.map((id) => COMMANDS.find((c) => c.id === id)).filter((c) => c?.when()), section = (title, items) => items.length ? [el('h2', { textContent: title }), ...items.map((c) => row(c))] : [];
    const found = input.value.trim() && COMMANDS.map((c) => ({ c, match: fuzzy(c.title, input.value) })).filter((f) => f.match).sort((a, b) => b.match.score - a.match.score);
    list.replaceChildren(...(found ? found.map(({ c, match }) => row(c, match.hits)) : [...section('Recent', recent), ...[...Map.groupBy(COMMANDS.filter((c) => !recent.includes(c)), (c) => c.group)].flatMap(([group, items]) => section(group, items))]));
    if (!list.children.length) list.append(el('p', { className: 'dim', style: 'padding:14px', textContent: 'No matching commands' }));
    mark();
  };
  const choose = (c) => { if (!c.when()) return; dialog.close(); remember({ recent: [c.id, ...prefs.recent.filter((id) => id !== c.id)].slice(0, RECENT) }); run(c); };
  input.oninput = draw;
  input.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && shown.length) { e.preventDefault(); at = (at + step + shown.length) % shown.length; mark(); }
    if (e.key === 'Enter' && shown[at]) { e.preventDefault(); e.stopPropagation(); choose(shown[at].c); }
  };
  dialog.replaceChildren(input, list);
  dialog.onclick = (e) => { if (e.target === dialog) dialog.close(); };
  dialog.onclose = () => { if (document.activeElement === document.body) back?.focus?.(); };
  dialog.showModal();
  draw();
  input.focus();
}

/* Keyboard */
const nameOf = (e) => [(MAC ? e.metaKey : e.ctrlKey) && 'Ctrl', e.shiftKey && 'Shift', e.key.length === 1 ? (e.ctrlKey || e.metaKey ? letter(e) : e.key).toUpperCase() : e.key].filter(Boolean).join('+');
export function initKeys({ openTabAt }) {
  addEventListener('keydown', (e) => {
    const key = nameOf(e), ctrl = MAC ? e.metaKey : e.ctrlKey, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName), take = (work) => { e.preventDefault(); return Promise.resolve().then(work).catch((err) => toast(err.message, { bad: true })); };
    if (e.defaultPrevented || e.altKey) return;
    if (key === 'Ctrl+K') return take(openPalette);
    if ($('dialog').open || $('palette').open) return;
    const pane = document.activeElement.closest?.('.pane'), viewer = pane && currentViewer();
    if (key === 'Ctrl+F' && pane) { const strip = pane.querySelector('.findbar'), find = pane.querySelector('.find'); if (strip || find) return take(() => strip ? strip.openFind() : find.focus()); }
    if (viewer && ['Ctrl++', 'Ctrl+=', 'Ctrl+Shift++'].includes(key)) return take(() => zoom(1));
    if (viewer && key === 'Ctrl+-') return take(() => zoom(-1));
    if (viewer && key === 'Ctrl+0') return take(() => zoom(0));
    const full = document.querySelector('.pane.full');
    if (e.key === 'Escape') { if (full) return full.classList.remove('full'); if (onTraffic() && !typing && current() && !prefs.solo) closeInspector(); return; }
    if (key === 'Ctrl+W' && onTraffic()) return take(() => { if (!prefs.solo) closeInspector(); });
    const found = ctrl && COMMANDS.find((c) => c.key === key);
    if (found) { if (found.id === 'resend' && !found.when()) return; return take(() => found.when() ? found.run() : undefined); }
    if (typing || !onTraffic()) return;
    if (key === 'Ctrl+C' && !String(getSelection()) && picked().length && !viewer) return take(() => copyUrls(picked()));
    if (key === 'Ctrl+A' && !pane) return take(selectAll);
    if (ctrl) return;
    if (e.key === 'Delete' && picked().length) take(deletePicked);
    else if (e.key === 'e' && http()) take(() => editAndResend(one()));
    else if ('1234'.includes(e.key) && current()) openTabAt(e.key - 1);
    else if (e.key === '/') take(focusSearch);
  });
}
