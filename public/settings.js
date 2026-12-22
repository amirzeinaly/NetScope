import { $, btn, el, icon, iconBtn, toast } from './ui.js';
import { area, call, field, forgetPreferences, line, openDialog, prefs } from './lib.js';
import { COMMANDS, OTHER_KEYS } from './commands.js';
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
export function initSettings() {
  const keys = [...COMMANDS.filter((c) => c.key).map((c) => [c.key, c.title]), ...Object.entries(OTHER_KEYS)], names = ['Appearance', 'Network', 'Proxy', 'Certificates', 'Shortcuts', 'Advanced'];
  const page = el('div', { className: 'wrapper' }, el('div', { className: 'bar sticky' }, el('h1', { textContent: 'Settings' }), el('div', { className: 'setnav grow' }, names.map((n) => btn(n, () => $(`set-${n.toLowerCase()}`).scrollIntoView({ block: 'center' }), { className: 'btn ghost small' }))), unsaved, saveButton), el('div', {},
    section('Appearance', '', appearance),
    section('Network', 'Traffic to these hosts passes through untouched and can’t be read. Use it for apps with certificate pinning.', field('Hosts to leave encrypted, one per line, * works as a wildcard', passthrough)),
    section('Proxy', 'Send all traffic onwards through another proxy, such as a VPN client on this computer.', field('Address (http, https, socks4 or socks5)', proxy), field('Hosts to reach directly, one per line', noProxy)),
    section('Certificates', 'For servers with a private CA, and servers that ask for a client certificate. Passphrases are stored as plain text in NetScope’s data folder.', field('Extra trusted CAs, full path of each PEM file, one per line', extraCAs), el('span', { className: 'dim small', textContent: 'Client certificates' }), certs, el('div', {}, btn([icon('plus'), 'Add certificate'], () => { certs.append(certRow()); certs.lastChild.querySelector('input').focus(); changed(); }))),
    section('Shortcuts', '', el('dl', { className: 'facts keys' }, keys.flatMap(([key, text]) => [el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: text })]))),
    section('Advanced', 'Theme, layout, columns, filters and text size go back to how they were at first. Rules, network settings and traffic stay.', el('div', {}, btn('Reset interface settings', () => openDialog('Reset interface settings?', [el('p', { textContent: 'NetScope reloads with its original look. Rules, network settings and traffic are not touched.' })], 'Reset', forgetPreferences))))));
  page.addEventListener('input', changed);
  $('settings').append(page);
  drawAppearance();
}
