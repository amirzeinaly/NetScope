import { adbTool, deviceActions, wireless } from './center.js';
import { computerSources, sourceLine } from './computer.js';
import { $, btn, el, icon, toast, menu } from './ui.js';
import { call, openDialog } from './lib.js';

const list = el('div', { className: 'lines' });
let onCount, known = [];
export const deviceList = () => known;
const state = (color, name, text) => el('span', { className: `state ${color}` }, icon(name), text);
const manual = () => el('ol', { className: 'steps' }, el('li', { textContent: 'NetScope could not get root access. Search for “CA certificate” in the device settings.' }),
  el('li', {}, 'Tap Install anyway and choose this file: ', el('span', { className: 'mono', textContent: 'Download/netscope-ca.crt' })), el('li', { textContent: 'Force stop the app and reopen it. Only apps that trust user certificates can be read, such as debug builds.' }),
  el('li', { textContent: 'If the device has Magisk, grant root to Shell and reconnect to install the certificate automatically.' }));

// Said for as long as it is true: otherwise a missing socket looks like a fault of the app.
const hiddenSockets = (d) => el('div', { className: 'form' }, el('strong', { className: 'warn', textContent: 'Sockets of some apps are not captured' }), el('p', { className: 'dim', textContent: 'Apps that ignore the system proxy, such as Ktor CIO or Flutter, connect directly and pass NetScope by. Choose your app to catch them: no root needed, the device asks once to allow a VPN.' }),
  el('div', { className: 'bar' }, btn('Choose apps', () => chooseApps(d), { className: 'btn primary' })), el('p', { className: 'dim small', textContent: 'With root the whole device works too. In Magisk, allow Shell under Superuser, then connect again.' }));

async function connect(d, packages) {
  toast(packages?.length ? 'Setting up the chosen apps. If the device asks to allow a VPN, accept it there.' : 'Installing the certificate and setting the proxy…', { ms: 5000 });
  const { cert, direct } = await call('POST', 'connect', { serial: d.serial, packages });
  toast(cert === 'system' ? 'Connected. Force stop your app and reopen it.' : 'Connected, but the certificate must be installed by hand', { bad: cert !== 'system', ms: 5000 });
  if (!direct) toast('Some sockets stay hidden this way. See the device in Sources.', { bad: true, ms: 9000 });
  await renderDevices();
}
async function chooseApps(d) {
  const packages = await call('GET', `packages?serial=${encodeURIComponent(d.serial)}`), chosen = new Set(d.apps);
  const rows = packages.map((p) => el('label', { className: 'pick' }, el('input', { type: 'checkbox', checked: chosen.has(p.name), onchange(e) { if (e.target.checked) chosen.add(p.name); else chosen.delete(p.name); } }), el('span', { className: 'mono grow', textContent: p.name }), p.system && el('span', { className: 'tag', textContent: 'System' })));
  const nothing = el('p', { className: 'dim none', textContent: 'No matching apps', hidden: true });
  const search = el('input', { type: 'search', className: 'field', placeholder: 'Search apps', 'aria-label': 'Search apps', oninput() {
    rows.forEach((row, i) => { row.hidden = !packages[i].name.toLowerCase().includes(search.value.trim().toLowerCase()); });
    nothing.hidden = rows.some((r) => !r.hidden);
  } });
  openDialog(`Capture only some apps on ${d.model.replaceAll('_', ' ')}`, [el('p', { className: 'dim', textContent: 'This also catches apps that ignore the system proxy, such as sockets of Ktor CIO. Without root, a small helper app is installed on the device and asks to set up a VPN. It replaces another VPN while connected.' }), search, el('div', { className: 'picks' }, rows, nothing)], 'Connect', async () => {
    if (!chosen.size) throw new Error('Choose at least one app');
    await connect(d, [...chosen]);
  });
}

export async function renderDevices() {
  const [devices, status] = await Promise.all([call('GET', 'devices'), call('GET', 'device/status')]), connected = devices.filter((d) => d.connected), ready = (d) => d.status === 'device';
  known = devices;
  onCount(connected.length, connected.some((d) => d.cert !== 'system'));
  list.replaceChildren(...devices.map((d) => sourceLine('phone', d.model.replaceAll('_', ' '), [el('span', { className: 'mono', textContent: ready(d) ? d.serial : `${d.serial} (${d.status})` }), d.connected && el('span', { className: 'small', textContent: `  ${d.apps.length ? d.apps.join(', ') : 'All apps'}` }), d.connected && d.cert !== 'system' && manual(), d.connected && d.direct === false && hiddenSockets(d)],
    d.connected && (d.cert === 'system' ? state('ok', 'check', 'Connected') : state('warn', 'alert', 'Install the certificate')),
    btn('Actions', (e) => menu(deviceActions(d, status), undefined, e.currentTarget), { disabled: !ready(d) }), btn(d.connected ? 'Change apps' : 'Choose apps', () => chooseApps(d), { disabled: !ready(d) }),
    d.connected ? btn('Disconnect', async () => { await call('POST', 'disconnect', { serial: d.serial }); toast('Disconnected. Traffic takes its normal route again.'); await renderDevices(); }) : btn('Connect', () => connect(d), { className: 'btn primary', disabled: !ready(d) }))));
  if (!devices.length) list.append(el('div', { className: 'empty' }, icon('phone'), el('strong', { textContent: 'No devices found' }), el('p', { textContent: 'Turn on USB debugging, connect the device and refresh.' })));
}
export function initDevices(count) {
  onCount = count;
  $('sources').append(el('div', { className: 'wrapper' }, el('h1', { textContent: 'Devices and sources' }),
    el('section', {}, el('div', { className: 'bar grouphead' }, el('h2', { className: 'grow', textContent: 'Android devices' }), btn('adb', adbTool, { className: 'btn ghost', 'data-tip': 'Android Debug Bridge' }), btn('Wi-Fi…', () => wireless(renderDevices), { className: 'btn ghost' }), btn([icon('resend'), 'Refresh'], renderDevices, { className: 'btn ghost' })), list, el('p', { className: 'dim small', textContent: 'Connect captures the whole device, Choose apps only what you pick. Disconnect when you are done.' })),
    el('section', {}, el('div', { className: 'bar grouphead' }, el('h2', { textContent: 'This computer' })), computerSources())));
  renderDevices().catch((err) => list.replaceChildren(el('div', { className: 'empty' }, icon('alert'), el('strong', { textContent: 'Could not list the devices' }), el('p', { textContent: err.message }), btn('Try again', renderDevices))));
}
