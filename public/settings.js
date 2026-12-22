import { $, btn, el, icon, iconBtn, toast } from './ui.js';
import { area, call, field, line } from './lib.js';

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
  const dirty = JSON.stringify(collect()) !== JSON.stringify({ passthroughHosts: network.passthroughHosts, upstreamProxy: network.upstreamProxy, noProxy: network.noProxy, extraCAs: network.extraCAs, clientCerts: network.clientCerts.map(({ host, file, passphrase }) => ({ host, file, passphrase })) });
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

const section = (title, text, ...content) => el('section', { className: 'set' }, el('div', {}, el('h2', { textContent: title }), el('p', { textContent: text })), el('div', { className: 'form' }, content));
export function initSettings() {
  const page = el('div', { className: 'wrapper' }, el('div', { className: 'bar sticky' }, el('h1', { className: 'grow', textContent: 'Settings' }), unsaved, saveButton), el('div', {},
    section('Hosts to leave encrypted', 'Traffic to these hosts passes through untouched and can’t be read. Use it for apps with certificate pinning.', field('One host per line, * works as a wildcard', passthrough)),
    section('Upstream proxy', 'Send all traffic onwards through another proxy, such as a VPN client on this computer.', field('Address (http, https, socks4 or socks5)', proxy), field('Hosts to reach directly, one per line', noProxy)),
    section('Extra trusted CAs', 'For servers whose certificate is issued by a private CA.', field('Full path of each PEM file, one per line', extraCAs)),
    section('Client certificates', 'For servers that ask for a certificate. Passphrases are stored as plain text in NetScope’s data folder.', certs, el('div', {}, btn([icon('plus'), 'Add certificate'], () => { certs.append(certRow()); certs.lastChild.querySelector('input').focus(); changed(); })))));
  page.addEventListener('input', changed);
  $('settings').append(page);
}
