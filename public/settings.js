import { $, area, button, call, el, fail, field, iconButton, line, say } from './lib.js';

let network = {};
const lines = (input) => input.value.split('\n').map((s) => s.trim()).filter(Boolean);
const passthrough = area('', 4), proxy = line('', { placeholder: 'socks5://127.0.0.1:1080' }), noProxy = area('', 3), extraCAs = area('', 3), certs = el('div', { className: 'stack' });
passthrough.placeholder = '*.googleapis.com';
extraCAs.placeholder = 'C:\\certs\\staging-ca.pem';

function certRow({ host = '', file = '', passphrase = '' } = {}) {
  const row = el('div', { className: 'bar cert' }, line(host, { placeholder: 'api.example.com', ariaLabel: 'Host' }), line(file, { placeholder: 'C:\\certs\\client.p12', ariaLabel: 'Certificate file' }),
    line(passphrase, { type: 'password', placeholder: 'Passphrase', ariaLabel: 'Passphrase' }), iconButton('trash', 'Remove certificate', () => row.remove()));
  return row;
}
export function renderSettings(next) {
  network = next;
  passthrough.value = network.passthroughHosts.join('\n');
  proxy.value = network.upstreamProxy;
  noProxy.value = network.noProxy.join('\n');
  extraCAs.value = network.extraCAs.join('\n');
  certs.replaceChildren(...network.clientCerts.map(certRow));
}
async function save(next) {
  renderSettings(await call('POST', 'network', next));
}
export async function passHostThrough(host) {
  await save({ ...network, passthroughHosts: [...new Set([...network.passthroughHosts, host])] });
  say(`${host} is no longer decrypted. Reopen the app if it stays offline.`);
}

const section = (title, ...content) => el('section', { className: 'card' }, el('div', { className: 'head', textContent: title }), el('div', { className: 'in stack' }, ...content));
const note = (textContent) => el('p', { className: 'dim', textContent });
export function initSettings() {
  $('settings').append(el('div', { className: 'page' },
    el('div', { className: 'bar top' }, el('h1', { textContent: 'Settings' }), button('Save', async () => {
      await save({
        passthroughHosts: lines(passthrough), upstreamProxy: proxy.value, noProxy: lines(noProxy), extraCAs: lines(extraCAs),
        clientCerts: [...certs.children].map((row) => { const [host, file, passphrase] = [...row.querySelectorAll('input')].map((i) => i.value); return { host, file, passphrase }; }),
      });
      say('Saved. Open connections were restarted.');
    }, { className: 'primary' })),
    el('div', { className: 'items' },
      section('Hosts to leave encrypted', note('Traffic to these hosts passes through untouched and can’t be read. Use it for apps with certificate pinning.'), field('One host per line, * works as a wildcard', passthrough)),
      section('Upstream proxy', note('Send all traffic onwards through another proxy, such as a VPN client on this computer.'), field('Proxy address (http, https, socks4 or socks5)', proxy), field('Hosts to reach directly, one per line', noProxy)),
      section('Extra trusted CAs', note('For servers whose certificate is issued by a private CA.'), field('Full path of each PEM file, one per line', extraCAs)),
      section('Client certificates', note('For servers that ask for a certificate. Passphrases are stored as plain text in NetScope’s data folder.'), certs,
        el('div', {}, button('Add certificate', () => { certs.append(certRow()); }))))));
}
