import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { androidCertName } from './ca.js';
import { applyFirewall, removeFirewall } from './firewall.js';

const exec = promisify(execFile);
// An app started from the desktop may not have the SDK on its PATH, so the usual places are tried as well.
let chosen = '';
export function setAdb(path) { chosen = path; }
export function findAdb() {
  if (chosen) return chosen;
  const { ADB, PATH = '', ANDROID_HOME, ANDROID_SDK_ROOT, LOCALAPPDATA = '' } = process.env;
  const sdks = [ANDROID_HOME, ANDROID_SDK_ROOT, join(LOCALAPPDATA, 'Android', 'Sdk'), join(homedir(), 'Library', 'Android', 'sdk'), join(homedir(), 'Android', 'Sdk')];
  const folders = [...PATH.split(delimiter), ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []), ...sdks.filter(Boolean).map((sdk) => join(sdk, 'platform-tools'))].filter(Boolean);
  return ADB || folders.map((dir) => join(dir, process.platform === 'win32' ? 'adb.exe' : 'adb')).find((file) => existsSync(file)) || 'adb';
}
const SYSTEM = '/system/etc/security/cacerts';
const APEX = '/apex/com.android.conscrypt/cacerts';
const TMP = '/data/local/tmp';
const DONE = 'NETSCOPE_OK';
const HELPER = 'dev.netscope.helper';
const FIRST_APP_UID = 10_000;
// shortcut: apps of the first user only, add the 10xxxxx ranges when a work profile has to be captured.
const LAST_APP_UID = 19_999;
const CONSENT_TIMEOUT = 60_000;

export async function adb(args) {
  try {
    return (await exec(findAdb(), args, { timeout: 60_000, windowsHide: true })).stdout.trim();
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('adb was not found. Install Android SDK Platform-Tools and set ANDROID_HOME, then restart NetScope.');
    throw e;
  }
}

// System certificates live on read-only partitions, so shadow them with a tmpfs copy that includes ours.
// Since Android 14 each process has its own view of the APEX copy, so it is bound inside Zygote (new apps)
// and every running app. All of it disappears on reboot.
const injectScript = (name) => `
set -e
SRC=${SYSTEM}
[ -d ${APEX} ] && SRC=${APEX}
COPY=${TMP}/netscope-cacerts
rm -rf $COPY
mkdir -m 700 $COPY
cp $SRC/* $COPY/
cp ${TMP}/${name} $COPY/${name}
mount -t tmpfs tmpfs ${SYSTEM}
cp $COPY/* ${SYSTEM}/
rm -rf $COPY
chown -R root:root ${SYSTEM}
chmod 755 ${SYSTEM}
chmod 644 ${SYSTEM}/*
chcon -R u:object_r:system_file:s0 ${SYSTEM}
if [ -d ${APEX} ]; then
  mount --bind ${SYSTEM} ${APEX}
  ZYGOTES="$(pidof zygote64 || true) $(pidof zygote || true)"
  for Z in $ZYGOTES; do
    nsenter --mount=/proc/$Z/ns/mnt -- mount --bind ${SYSTEM} ${APEX}
    for P in $(ps -o PID= --ppid $Z 2>/dev/null || ps -o PID= -P $Z); do
      # An app may exit while we iterate.
      nsenter --mount=/proc/$P/ns/mnt -- mount --bind ${SYSTEM} ${APEX} 2>/dev/null || true
    done
  done
fi
`;

// Compares content, not just the file name: every CA this tool generates has the same subject and so the same name.
export const hasCert = (output, pem) => output.replace(/\s/g, '').includes(pem.replace(/\s/g, ''));

// Up to version 1 the state was only the previous proxy, or null.
export const readState = (value) => typeof value === 'object' && value ? value : { previous: value };

// "package:com.example uid:10123" lines. Core system users are left out: redirecting them would break the device.
export function parsePackages(output) {
  return output.split('\n').map((l) => /^package:([\w.]+) uid:(\d+)/.exec(l.trim())).filter((m) => m && Number(m[2]) >= FIRST_APP_UID)
    .map(([, name, uid]) => ({ name, uid: Number(uid) }));
}

export function createAndroid({ dataDir, caCert, port, openPort, proxyPort, tunnelPort, dnsPort, helperApk }) {
  const certName = androidCertName(caCert);
  const certs = new Map(), open = new Map();
  // Remembers how to undo each device's changes on disk, so a killed process can still be undone on the next start.
  const stateFile = join(dataDir, 'devices.json');
  const load = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {});
  const save = (serial, value) => {
    const { [serial]: _, ...others } = load();
    writeFileSync(stateFile, JSON.stringify(value ? { ...others, [serial]: value } : others));
  };
  const shell = (serial, command) => adb(['-s', serial, 'shell', command]);

  async function rootPrefix(serial) {
    for (const prefix of ['', 'su 0 ', 'su -c ']) {
      const out = await shell(serial, `${prefix}id`).catch(() => '');
      if (out.includes('uid=0')) return prefix;
    }
    return undefined;
  }

  async function runAsRoot(serial, root, name, script) {
    const file = `netscope-${name}.sh`, local = join(dataDir, file);
    writeFileSync(local, `${script}\necho ${DONE}\n`);
    await adb(['-s', serial, 'push', local, `${TMP}/${file}`]);
    const out = await shell(serial, `${root}sh ${TMP}/${file} 2>&1`);
    if (!out.includes(DONE)) throw new Error(`The ${name} step failed on the device: ${out}`);
    return out;
  }

  async function installCert(serial, root) {
    const local = join(dataDir, certName);
    writeFileSync(local, caCert);
    if (root === undefined) {
      await adb(['-s', serial, 'push', local, '/sdcard/Download/netscope-ca.crt']);
      return 'user';
    }
    const installed = await runAsRoot(serial, root, 'check', `
Z=$(pidof zygote64 || pidof zygote)
DIR=${SYSTEM}
[ -d ${APEX} ] && DIR=${APEX}
nsenter --mount=/proc/${'$'}{Z%% *}/ns/mnt -- cat $DIR/${certName} 2>/dev/null || true
`);
    if (hasCert(installed, caCert)) return 'system';
    await adb(['-s', serial, 'push', local, `${TMP}/${certName}`]);
    await runAsRoot(serial, root, 'certificate', injectScript(certName));
    return 'system';
  }

  const packages = async (serial, ...filter) => parsePackages(await shell(serial, ['pm list packages -U', ...filter].join(' ')));

  async function startHelper(serial, apps) {
    const install = () => adb(['-s', serial, 'install', '-r', helperApk]);
    await install().catch(async (e) => {
      // A rebuilt helper is signed with another key.
      if (!/UPDATE_INCOMPATIBLE/.test(`${e.stdout}${e.stderr}`)) throw e;
      await adb(['-s', serial, 'uninstall', HELPER]);
      await install();
    });
    await shell(serial, `am start -n ${HELPER}/.StartActivity --es apps ${apps.map((a) => a.name).join(',')} --ei port ${port}`);
    const deadline = Date.now() + CONSENT_TIMEOUT;
    while (!(await shell(serial, `dumpsys activity services ${HELPER}`)).includes('ServiceRecord{')) {
      if (Date.now() > deadline) throw new Error('The VPN request was not accepted on the device');
      await setTimeout(1000);
    }
  }

  async function disconnect(serial) {
    const state = load();
    if (!(serial in state)) return;
    const { previous, devicePorts = [port], firewall, helper } = readState(state[serial]);
    if (helper) {
      await shell(serial, `am force-stop ${HELPER}`);
    } else {
      // Deleting the setting alone does not reset the active proxy; ":0" does.
      await shell(serial, `settings put global http_proxy ${previous ?? ':0'}`);
      if (!previous) await shell(serial, 'settings delete global http_proxy');
    }
    if (firewall) {
      const root = await rootPrefix(serial);
      if (root === undefined) throw new Error('Root access is needed to remove the app selection. Restarting the device removes it too.');
      await runAsRoot(serial, root, 'firewall', removeFirewall);
    }
    for (const devicePort of devicePorts) await adb(['-s', serial, 'reverse', '--remove', `tcp:${devicePort}`]).catch(() => {});
    for (const { close } of open.get(serial) ?? []) close();
    open.delete(serial);
    save(serial);
  }

  // Without `chosen` the whole device is captured, with it only those apps. On a rooted device the firewall also
  // catches apps that ignore the proxy. Without root the helper app does that, for chosen apps only: a whole device's
  // traffic is too much to put through it.
  async function connect(serial, chosen = []) {
    const device = (await this.devices()).find((d) => d.serial === serial && d.status === 'device');
    if (!device) throw new Error('Device not found');
    await disconnect(serial);
    const known = chosen.length ? await packages(serial) : [];
    const apps = chosen.map((name) => known.find((p) => p.name === name) ?? (() => { throw new Error(`App not found: ${name}`); })())
      .filter((app, i, all) => all.findIndex((x) => x.uid === app.uid) === i);
    const root = await rootPrefix(serial), firewall = root !== undefined, helper = apps.length > 0 && !firewall;
    const cert = await installCert(serial, root);
    certs.set(serial, cert);

    const current = await shell(serial, 'settings get global http_proxy');
    const previous = /^[\w.-]+:[1-9]\d*$/.test(current) ? current : null;
    const source = { serial, device: device.model.replaceAll('_', ' ') };
    const routes = [
      { on: port, to: firewall && apps.length ? tunnelPort : proxyPort, source: helper && apps.length === 1 ? { ...source, app: apps[0].name } : source },
      ...(firewall ? apps.map((app, i) => ({ on: port + 1 + i, to: proxyPort, source: { ...source, app: app.name } })) : []),
    ];
    const names = serial.startsWith('emulator-') ? dnsPort : undefined;
    // Saved before anything changes, so that every step below can be undone.
    const undo = { previous, devicePorts: routes.map((r) => r.on), firewall, helper, apps: apps.map((a) => a.name) };
    save(serial, undo);
    try {
      open.set(serial, []);
      for (const { on, to, source: from } of routes) {
        const relay = await openPort(to, from);
        open.get(serial).push(relay);
        await adb(['-s', serial, 'reverse', `tcp:${on}`, `tcp:${relay.port}`]);
      }
      let direct = firewall || helper;
      if (firewall && apps.length) await runAsRoot(serial, root, 'firewall', applyFirewall(apps.map((app, i) => ({ uid: app.uid, port: port + 1 + i })), port, names));
      // The system proxy still catches most apps, so a device whose firewall can't do this is connected without it.
      else if (firewall) {
        await runAsRoot(serial, root, 'firewall', applyFirewall([{ uid: FIRST_APP_UID, last: LAST_APP_UID, port }], port, names)).catch(async () => {
          direct = false;
          await runAsRoot(serial, root, 'firewall', removeFirewall);
        });
      }
      if (helper) await startHelper(serial, apps);
      else await shell(serial, `settings put global http_proxy 127.0.0.1:${port}`);
      save(serial, { ...undo, direct });
      return { cert, helper, direct };
    } catch (e) {
      await disconnect(serial).catch(() => {});
      throw e;
    }
  }

  return {
    async devices() {
      const state = load();
      const out = await adb(['devices', '-l']);
      return out.split('\n').slice(1).map((l) => l.trim()).filter(Boolean).map((line) => {
        const [serial, status] = line.split(/\s+/);
        const connected = serial in state;
        return { serial, status, model: /model:(\S+)/.exec(line)?.[1] ?? serial, connected, cert: certs.get(serial), apps: connected ? readState(state[serial]).apps ?? [] : [], direct: connected ? readState(state[serial]).direct : undefined };
      });
    },
    async packages(serial) {
      const [all, installed] = await Promise.all([packages(serial), packages(serial, '-3')]);
      const own = new Set(installed.map((p) => p.name));
      return all.filter((p) => p.name !== HELPER).map(({ name }) => ({ name, system: !own.has(name) }))
        .sort((a, b) => a.system - b.system || a.name.localeCompare(b.name));
    },
    connect,
    disconnect,
    // Keeps failed devices in the state file, so an unplugged one is restored on a later start.
    async restoreAll() {
      const serials = Object.keys(load());
      const failed = [];
      for (const serial of serials) await disconnect(serial).catch(() => failed.push(serial));
      return failed;
    },
  };
}
