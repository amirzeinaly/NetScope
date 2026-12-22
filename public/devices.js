import { computerSources } from './computer.js';
import { $, button, call, el, fail, openDialog, say } from './lib.js';

const list = el('div', { className: 'stack' });

function certState(d) {
  if (!d.connected) return el('span', { className: 'tag dim', textContent: 'Not connected' });
  return d.cert === 'system' ? el('span', { className: 'tag ok', textContent: 'Connected, certificate installed' }) : el('span', { className: 'tag warn', textContent: 'Connected, install the certificate manually' });
}
const manual = () => el('ol', { className: 'steps' },
  el('li', { textContent: 'NetScope could not get root access. Search for “CA certificate” in the device settings.' }),
  el('li', {}, 'Tap Install anyway and choose this file: ', el('bdi', { dir: 'ltr', textContent: 'Download/netscope-ca.crt' })),
  el('li', { textContent: 'Force stop the app and reopen it. Only apps that trust user certificates can be read, such as debug builds.' }),
  el('li', { textContent: 'If the device has Magisk, grant root to Shell and reconnect to install the certificate automatically.' }));

async function connect(d, packages) {
  say(packages?.length ? 'Setting up the chosen apps. If the device asks to allow a VPN, accept it there.' : 'Installing the certificate and setting the proxy…');
  const { cert } = await call('POST', 'connect', { serial: d.serial, packages });
  say(cert === 'system' ? 'Connected. Force stop your app and reopen it.' : 'Connected, but the certificate must be installed manually', cert !== 'system');
  await renderDevices();
}
async function chooseApps(d) {
  const packages = await call('GET', `packages?serial=${encodeURIComponent(d.serial)}`), chosen = new Set(d.apps);
  const rows = packages.map((p) => el('label', { className: 'pick' }, el('input', { type: 'checkbox', checked: chosen.has(p.name),
    onchange(e) { if (e.target.checked) chosen.add(p.name); else chosen.delete(p.name); } }), el('span', { className: 'ltr grow', textContent: p.name }), p.system && el('span', { className: 'tag dim', textContent: 'System' })));
  const search = el('input', { type: 'search', placeholder: 'Search apps', ariaLabel: 'Search apps',
    oninput() { rows.forEach((row, i) => { row.hidden = !packages[i].name.toLowerCase().includes(search.value.trim().toLowerCase()); }); } });
  openDialog(`Capture only some apps on ${d.model.replaceAll('_', ' ')}`, [
    el('p', { className: 'dim', textContent: 'With root this also catches apps that ignore the system proxy. Without root, a small helper app is installed on the device and asks to set up a VPN.' }),
    search, el('div', { className: 'picks' }, ...rows),
  ], 'Connect', async () => {
    if (!chosen.size) throw new Error('Choose at least one app');
    await connect(d, [...chosen]);
  });
}

export async function renderDevices() {
  const devices = await call('GET', 'devices');
  const connected = devices.filter((d) => d.connected);
  $('deviceDot').hidden = !connected.length;
  $('deviceDot').className = connected.some((d) => d.cert !== 'system') ? 'dot warn' : 'dot';
  list.replaceChildren(...devices.map((d) => el('div', { className: 'item' },
    el('div', { className: 'grow' },
      el('div', { className: 'bar' }, el('strong', { textContent: d.model.replaceAll('_', ' ') }), certState(d)),
      el('bdi', { className: 'dim', textContent: d.status === 'device' ? d.serial : `${d.serial} (${d.status})` }),
      d.connected && el('div', { className: 'bar' }, d.apps.length ? d.apps.map((name) => el('span', { className: 'tag dim ltr', textContent: name })) : el('span', { className: 'dim', textContent: 'All apps' })),
      d.connected && d.cert !== 'system' && manual()),
    button(d.connected ? 'Change apps…' : 'Choose apps…', () => chooseApps(d), { disabled: d.status !== 'device' }),
    d.connected
      ? button('Disconnect', async () => { await call('POST', 'disconnect', { serial: d.serial }); say('Disconnected. Traffic takes its normal route again.'); await renderDevices(); })
      : button('Connect', () => connect(d), { className: 'primary', disabled: d.status !== 'device' }))));
  if (!devices.length) list.append(el('div', { className: 'empty' }, el('p', { textContent: 'No devices found. Turn on USB debugging and refresh.' })));
}
export function initDevices() {
  $('devices').append(el('div', { className: 'page' },
    el('div', { className: 'bar top' }, el('h1', { textContent: 'Sources' })),
    el('div', { className: 'items' },
      el('h2', { textContent: 'This computer' }), computerSources(),
      el('div', { className: 'bar' }, el('h2', { className: 'grow', textContent: 'Android devices' }), button('Refresh', renderDevices)),
      el('p', { className: 'dim', textContent: 'Connect captures the whole device, Choose apps only what you pick. Disconnect when you are done.' }), list)));
  renderDevices().catch(fail);
}
