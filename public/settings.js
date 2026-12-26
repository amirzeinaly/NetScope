import { check, pick as select } from './kit.js';
import { docs, onDoc, saveDoc } from './docs.js';
import { checkManifest, configure, errors, install, installed, setEnabled, uninstall } from './extensions.js';
import { createRedactor, KINDS, REDACTION } from './redact.js';
import { $, btn, el, icon, iconBtn, keyLabel, toast } from './ui.js';
import { area, call, field, forgetPreferences, line, openDialog, pickJson, prefs } from './lib.js';
import { COMMANDS, nameOf, OTHER_KEYS, resetKeys, setKey } from './commands.js';
import { setTheme, theme, toggleSidebar } from './shell.js';
import { density, setDensity, setFollow } from './traffic.js';
import { zoom } from './viewer.js';

let network = {};
const lines = (input) => input.value.split('\n').map((s) => s.trim()).filter(Boolean);
const passthrough = area('', 3, { placeholder: '*.googleapis.com' }), proxy = line('', { placeholder: 'socks5://127.0.0.1:1080' }), noProxy = area('', 2), extraCAs = area('', 2, { placeholder: 'C:\\certs\\staging-ca.pem' }), certs = el('div', { className: 'form' });

function certRow({ host = '', file = '', passphrase = '' } = {}) {
  const row = el('div', { className: 'bar cert' }, line(host, { placeholder: 'api.example.com', 'aria-label': 'Host' }), line(file, { placeholder: 'C:\\certs\\client.p12', 'aria-label': 'Certificate file' }),
    line(passphrase, { type: 'password', placeholder: 'Passphrase', 'aria-label': 'Passphrase' }), iconBtn('trash', 'Remove certificate', () => { row.remove(); changed(); }));
  return row;
}
const collect = () => ({
  passthroughHosts: lines(passthrough), upstreamProxy: proxy.value.trim(), noProxy: lines(noProxy), extraCAs: lines(extraCAs),
  clientCerts: [...certs.children].map((row) => { const [host, file, passphrase] = [...row.querySelectorAll('input')].map((i) => i.value); return { host, file, passphrase }; }),
});
const saveButton = btn('Save changes', async () => { await save(collect()); toast('Saved. Open connections were restarted.'); }, { className: 'btn primary', disabled: true });
const unsaved = el('span', { className: 'dim small', textContent: 'Unsaved changes', hidden: true });
function changed() {
  const { passthroughHosts, upstreamProxy, noProxy: direct, extraCAs: cas, clientCerts } = network;
  const dirty = JSON.stringify(collect()) !== JSON.stringify({ passthroughHosts, upstreamProxy, noProxy: direct, extraCAs: cas, clientCerts: clientCerts.map(({ host, file, passphrase }) => ({ host, file, passphrase })) });
  saveButton.disabled = !dirty;
  unsaved.hidden = !dirty;
}
export function renderSettings(next) {
  network = next;
  passthrough.value = network.passthroughHosts.join('\n');
  proxy.value = network.upstreamProxy;
  noProxy.value = network.noProxy.join('\n');
  extraCAs.value = network.extraCAs.join('\n');
  certs.replaceChildren(...network.clientCerts.map(certRow));
  changed();
}
const save = async (next) => renderSettings(await call('POST', 'network', next));
export async function passHostThrough(host) {
  await save({ ...network, passthroughHosts: [...new Set([...network.passthroughHosts, host])] });
  toast(`${host} is no longer decrypted. Reopen the app if it stays offline.`, { ms: 5000 });
}

const section = (title, text, ...content) => el('section', { className: 'set', id: `set-${title.toLowerCase()}` }, el('div', {}, el('h2', { textContent: title }), text && el('p', { textContent: text })), el('div', { className: 'form' }, content));
const choice = (label, control) => el('div', { className: 'choice' }, el('span', { textContent: label }), control);
const pick = (label, options, value, change) => choice(label, el('select', { className: 'field', 'aria-label': label, value, onchange: (e) => change(e.target.value) }, options.map(([v, text]) => el('option', { value: v, textContent: text, selected: v === value }))));
const toggle = (label, on, change) => choice(label, el('input', { type: 'checkbox', 'aria-label': label, checked: on, onchange: change }));
const appearance = el('div', { className: 'form' });
// Drawn whenever the page opens, because the same choices can change elsewhere.
export function drawAppearance() {
  const text = el('span', { className: 'dim', textContent: `${prefs.textSize} px` }), step = (n) => () => { zoom(n); text.textContent = `${prefs.textSize} px`; };
  appearance.replaceChildren(pick('Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], theme(), setTheme), pick('Row height', [['compact', 'Compact'], ['comfortable', 'Comfortable']], density(), setDensity),
    choice('Text size in the viewer', el('div', { className: 'bar' }, iconBtn('minus', 'Smaller', step(-1)), text, iconBtn('plus', 'Larger', step(1)))), toggle('Show the sidebar', prefs.sidebar, toggleSidebar), toggle('Follow new requests', prefs.follow, (e) => setFollow(e.target.checked)));
}
const shortcuts = el('div', { className: 'form' });
function drawShortcuts() {
  const ask = (c) => { const b = el('button', { type: 'button', className: 'btn small', textContent: keyLabel(c.key ?? 'None'), 'aria-label': `${c.title}: ${keyLabel(c.key ?? 'none')}`, onclick: () => { b.textContent = 'Press keys…'; }, onblur: drawShortcuts, onkeydown: (e) => { if (e.key === 'Tab') return; e.preventDefault(); e.stopPropagation(); if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; if (e.key === 'Escape') return drawShortcuts(); try { setKey(c.id, e.key === 'Backspace' ? '' : nameOf(e)); toast('Shortcut changed'); } catch (err) { toast(err.message, { bad: true }); } drawShortcuts(); } }); return b; };
  shortcuts.replaceChildren(el('dl', { className: 'facts keys' }, [...COMMANDS].map((c) => [el('dt', {}, ask(c)), el('dd', { textContent: c.title })]), Object.entries(OTHER_KEYS).map(([key, text]) => [el('dt', {}, el('kbd', { textContent: keyLabel(key) })), el('dd', { textContent: `${text} (fixed)` })])), el('div', {}, btn('Reset all shortcuts', () => { resetKeys(); drawShortcuts(); toast('Shortcuts reset'); })));
}
const privacy = el('div', { className: 'form' }), extensionList = el('div', { className: 'form' });
function drawPrivacy() {
  const s = { ...REDACTION, ...docs.redaction }, save = (change) => saveDoc('redaction', { ...s, ...change }), list = (v) => v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean), headers = line(s.headers.join(', '), { placeholder: 'x-user-id' }), paths = area(s.paths.join('\n'), 3, { placeholder: '$.data.customer.name\n..address' }), sample = area('{"token":"abc123","email":"user@example.com","card":"6037991234567893","amount":1500}', 3, { 'aria-label': 'Sample' }), out = el('pre', { className: 'mono sample' });
  const show = () => { try { out.textContent = createRedactor({ ...s, headers: list(headers.value), paths: list(paths.value) }).text(sample.value); } catch (e) { out.textContent = e.message; } };
  sample.oninput = show;
  privacy.replaceChildren(...Object.entries(KINDS).map(([k, label]) => check(label, s.kinds.includes(k), (on) => save({ kinds: on ? [...s.kinds, k] : s.kinds.filter((x) => x !== k) }))), field('Style', select('Style', [['full', 'Hide everything (••••••)'], ['partial', 'Keep the first and last two characters']], s.style, (style) => save({ style }))), field('More headers to hide', headers), field('JSON paths to hide, one per line', paths), el('div', { className: 'bar' }, btn('Save', () => save({ headers: list(headers.value), paths: list(paths.value) }).then(() => toast('Saved')), { className: 'btn primary' })), field('Try it', sample), out);
  for (const f of [headers, paths, sample]) f.addEventListener('input', (e) => e.stopPropagation());
  show();
}
function drawExtensions() {
  extensionList.replaceChildren(...installed().map((x) => el('div', { className: 'ext' }, check(x.name, x.enabled, (on) => setEnabled(x, on)), el('span', { className: 'dim small', textContent: `${x.version} · ${x.author} · ${x.permissions.length ? `can read ${x.permissions.join(', ')}` : 'reads no headers or bodies'}` }), el('p', { className: 'dim', textContent: x.description }), !x.builtIn && el('div', { className: 'bar' }, btn('Settings…', () => { const v = area(JSON.stringify(x.settings, null, 2), 6); openDialog(`${x.name} settings`, field('JSON, available as {{settings.name}}', v), 'Save', () => configure(x, JSON.parse(v.value))); }, { className: 'btn small' }), btn('Uninstall', () => uninstall(x), { className: 'btn small danger' })))), el('div', { className: 'bar' }, btn('Install from a file…', () => pickJson('.json', async (m) => { const x = checkManifest(m); openDialog(`Install ${x.name}?`, [el('p', { textContent: x.description }), el('p', { className: 'dim', textContent: `${x.author} · ${x.version} · ${x.entry.type}` }), el('p', { textContent: x.permissions.length ? `It can read: ${x.permissions.join(', ')}.` : 'It reads no headers or bodies.' })], 'Install', () => install(m)); }))), errors.length > 0 && el('details', {}, el('summary', { textContent: `Problems (${errors.length})` }), errors.slice(0, 20).map((e) => el('p', { className: 'bad small', textContent: `${e.id}: ${e.message}` }))) || '');
}
export function initSettings() {
  drawShortcuts();
  drawPrivacy();
  drawExtensions();
  const names = ['Appearance', 'Network', 'Proxy', 'Certificates', 'Privacy', 'Extensions', 'Shortcuts', 'Advanced'];
  const page = el('div', { className: 'wrapper' }, el('div', { className: 'bar sticky' }, el('h1', { textContent: 'Settings' }), el('div', { className: 'setnav grow' }, names.map((n) => btn(n, () => $(`set-${n.toLowerCase()}`).scrollIntoView({ block: 'center' }), { className: 'btn ghost small' }))), unsaved, saveButton), el('div', {},
    section('Appearance', '', appearance),
    section('Network', 'Traffic to these hosts passes through untouched and can’t be read. Use it for apps with certificate pinning.', field('Hosts to leave encrypted, one per line, * works as a wildcard', passthrough)),
    section('Proxy', 'Send all traffic onwards through another proxy, such as a VPN client on this computer.', field('Address (http, https, socks4 or socks5)', proxy), field('Hosts to reach directly, one per line', noProxy)),
    section('Certificates', 'For servers with a private CA, and servers that ask for a client certificate. Passphrases are stored as plain text in NetScope’s data folder.', field('Extra trusted CAs, full path of each PEM file, one per line', extraCAs), el('span', { className: 'dim small', textContent: 'Client certificates' }), certs, el('div', {}, btn([icon('plus'), 'Add certificate'], () => { certs.append(certRow()); certs.lastChild.querySelector('input').focus(); changed(); }))),
    section('Shortcuts', 'Click a shortcut and press the new keys. Backspace removes it.', shortcuts),
    section('Privacy', 'Hidden in exports, generated code, bug reports and for connected tools. What was captured never changes, and you still see everything here.', privacy),
    section('Extensions', 'Extensions describe what to do as data. They cannot run code, open files or use the network.', extensionList),
    section('Advanced', 'Theme, layout, columns, filters and text size go back to how they were at first. Rules, network settings and traffic stay.', el('div', {}, btn('Reset interface settings', () => openDialog('Reset interface settings?', [el('p', { textContent: 'NetScope reloads with its original look. Rules, network settings and traffic are not touched.' })], 'Reset', forgetPreferences))))));
  page.addEventListener('input', changed);
  $('settings').append(page);
  drawAppearance();
  for (const key of ['redaction', 'extensions']) onDoc(key, () => { drawPrivacy(); drawExtensions(); });
}
