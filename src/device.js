// What NetScope can do with a connected Android device beyond capturing: look at it, control its apps and read its log. Always through adb, always for one named device.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { adb, findAdb, setAdb } from './android.js';

const exec = promisify(execFile), PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]), MAX_LINES = 20_000, FLUSH = 250, RECORD_LIMIT = 180, STREAM_SIDE = 1280, STREAM_MIN = 1500;
const LEVELS = { V: 'Verbose', D: 'Debug', I: 'Info', W: 'Warn', E: 'Error', F: 'Assert', A: 'Assert' };
// The device's own shell reads the command again, so every value is quoted for it.
export const quote = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
export function checkSerial(s) { if (!/^[\w.:-]{1,120}$/.test(s ?? '') || s.startsWith('-')) throw new Error('Invalid device'); return s; }
export function checkPackage(p) { if (!/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(p ?? '')) throw new Error('Invalid package name'); return p; }
export function checkLink(u) { const p = URL.parse(u ?? ''); if (!p || /^(javascript|file|content|data):$/.test(p.protocol) || /[\s\0]/.test(u)) throw new Error('Enter a link such as myapp://wallet or https://example.com/app'); return u; }

// `adb logcat -v epoch -v uid`: seconds, user, process, thread, level, tag and text.
export function parseLogLine(line) {
  const m = /^\s*(\d+\.\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s(.*?)\s*:\s?(.*)$/.exec(line);
  return m ? { at: Math.round(Number(m[1]) * 1000), uid: m[2], pid: Number(m[3]), tid: Number(m[4]), level: LEVELS[m[5]], tag: m[6], text: m[7] } : undefined;
}
export function parseProps(out) { return Object.fromEntries([...out.matchAll(/^\[(.+?)\]: \[(.*)\]$/gm)].map((m) => [m[1], m[2]])); }
export function parseVersions(out) { const found = {}; let current; for (const l of out.split('\n')) { const p = /^\s*Package \[([\w.]+)\]/.exec(l); if (p) { current = found[p[1]] ??= {}; continue; } if (!current) continue; const code = /versionCode=(\d+)/.exec(l), name = /versionName=(\S+)/.exec(l); if (code) current.code ??= code[1]; if (name) current.name ??= name[1]; } return found; }

export function createDevice({ onEvent = () => {}, addEvents = async () => [], temp }) {
  const streams = new Set(), logs = new Map(), recordings = new Map(), offsets = new Map(), sh = (serial, command) => adb(['-s', checkSerial(serial), 'shell', command]);
  // How far the device's clock is from this computer's, measured halfway through a round trip.
  async function clock(serial) { const before = Date.now(), out = await sh(serial, 'date +%s%3N'), after = Date.now(), at = Number(out.trim()); const offset = Number.isFinite(at) && at > 1e12 ? Math.round((before + after) / 2 - at) : 0; offsets.set(serial, offset); return offset; }
  const picture = async (serial) => { const { stdout } = await exec(findAdb(), ['-s', checkSerial(serial), 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 15_000, windowsHide: true }), at = stdout.indexOf(PNG); if (at < 0) throw new Error('The device did not send a picture. Its screen may be protected or off.'); return stdout.subarray(at); };

  async function startLog(serial) {
    checkSerial(serial);
    if (logs.has(serial)) return { running: true };
    const offset = await clock(serial), child = spawn(findAdb(), ['-s', serial, 'logcat', '-v', 'epoch', '-v', 'uid', '-T', '200'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), state = { child, lines: [], rest: '', fresh: [], n: 0, offset };
    logs.set(serial, state);
    const flush = () => { state.timer = undefined; const batch = state.fresh; state.fresh = []; if (!batch.length) return; onEvent({ type: 'logs', serial, lines: batch }); addEvents(batch.map((l) => ({ at: l.at, kind: 'log', data: { level: l.level, tag: l.tag, text: l.text, uid: l.uid, pid: l.pid, serial } }))).catch(() => {}); };
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      const rows = (state.rest + chunk).split(/\r?\n/);
      state.rest = rows.pop();
      for (const row of rows) { const l = parseLogLine(row); if (!l) continue; l.at += offset; l.n = ++state.n; state.lines.push(l); state.fresh.push(l); }
      if (state.lines.length > MAX_LINES) state.lines.splice(0, state.lines.length - MAX_LINES);
      state.timer ??= setTimeout(flush, FLUSH);
    });
    let problem = '';
    child.stderr.setEncoding('utf8').on('data', (d) => { problem = (problem + d).slice(-300); });
    child.once('error', (e) => { problem = e.message; });
    child.once('close', () => { flush(); logs.delete(serial); onEvent({ type: 'logsEnded', serial, error: state.stopped ? undefined : problem.trim() || 'The device was disconnected' }); });
    return { running: true };
  }
  function stopLog(serial) { const s = logs.get(serial); if (s) { s.stopped = true; s.child.kill(); } return { running: false }; }
  const device = {
    async info(serial) {
      const [props, size, density, battery, proxy] = await Promise.all([sh(serial, 'getprop'), sh(serial, 'wm size').catch(() => ''), sh(serial, 'wm density').catch(() => ''), sh(serial, 'dumpsys battery').catch(() => ''), sh(serial, 'settings get global http_proxy').catch(() => '')]), p = parseProps(props), pick = (re, t) => re.exec(t)?.[1];
      return { serial, name: p['ro.boot.qemu.avd_name'] || p['ro.kernel.qemu.avd_name'] || p['ro.product.marketname'] || p['ro.product.model'], manufacturer: p['ro.product.manufacturer'], model: p['ro.product.model'], android: p['ro.build.version.release'], api: p['ro.build.version.sdk'], abi: p['ro.product.cpu.abi'], resolution: pick(/Override size: (\S+)/, size) ?? pick(/Physical size: (\S+)/, size), density: pick(/Override density: (\d+)/, density) ?? pick(/Physical density: (\d+)/, density), battery: pick(/level: (\d+)/, battery), connection: /^emulator-/.test(serial) ? 'Emulator' : /:\d+$|_adb-tls-connect/.test(serial) ? 'Wi-Fi' : 'USB', proxy: proxy && proxy !== 'null' && proxy !== ':0' ? proxy : '', clockOffset: await clock(serial).catch(() => undefined) };
    },
    async apps(serial, system) {
      const [list, versions] = await Promise.all([sh(serial, `pm list packages -U ${system ? '-s' : '-3'}`), sh(serial, 'dumpsys package packages')]), found = parseVersions(versions);
      return [...list.matchAll(/^package:(\S+?) uid:(\d+)/gm)].map(([, id, uid]) => ({ id, uid, version: found[id]?.name, code: found[id]?.code })).sort((a, b) => a.id < b.id ? -1 : 1);
    },
    frame: picture,
    // The screen as H.264, for as long as `res` stays open. Android ends a recording after 3 minutes, so another one follows.
    async stream(serial, res, headers) {
      const size = await sh(serial, 'wm size'), [w, h] = (/Override size: (\d+)x(\d+)/.exec(size) ?? /(\d+)x(\d+)/.exec(size) ?? [0, 1080, 1920]).slice(1).map(Number), scale = Math.min(1, STREAM_SIDE / Math.max(w, h)), even = (n) => Math.round(n * scale / 8) * 8;
      let child, pid, stopped = false, sent = false;
      // adb leaves the recorder running on a still screen, so it is ended by its own number and not by name: a recording may run too.
      const stop = () => { stopped = true; streams.delete(stop); child?.kill(); if (pid) sh(serial, `kill -2 ${pid}`).catch(() => {}); };
      streams.add(stop);
      res.on('close', stop);
      while (!stopped) {
        const began = Date.now();
        child = spawn(findAdb(), ['-s', serial, 'exec-out', `echo $$; exec screenrecord --output-format=h264 --size ${even(w)}x${even(h)} --bit-rate 6000000 --time-limit ${RECORD_LIMIT} -`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        const ended = new Promise((r) => { child.once('close', r); child.once('error', r); });
        let first = Buffer.alloc(0);
        const start = (chunk) => {
          first = Buffer.concat([first, chunk]);
          const at = first.indexOf('\n');
          if (at < 0) return;
          pid = Number(first.subarray(0, at)) || undefined;
          child.stdout.off('data', start);
          const video = first.subarray(at + 1), go = (bytes) => { if (!sent) { sent = true; res.writeHead(200, { ...headers, 'content-type': 'application/octet-stream' }); } res.write(bytes); child.stdout.pipe(res, { end: false }); };
          if (video.length) go(video); else child.stdout.once('data', go);
        };
        child.stdout.on('data', start);
        await ended;
        pid = undefined;
        if (!stopped && Date.now() - began < STREAM_MIN) { stop(); if (sent) res.end(); else throw new Error('This device cannot stream its screen. Choose pictures instead.'); }
      }
    },
    async screenshot(serial) { const at = Date.now(), file = await picture(serial), [id] = await addEvents([{ at: Math.round((at + Date.now()) / 2), kind: 'screenshot', data: { name: `screenshot-${serial.replace(/[^\w-]/g, '_')}-${at}.png`, serial }, file }]); return { id, at }; },
    async startRecording(serial) {
      if (recordings.has(serial)) throw new Error('This device is already being recorded');
      const file = `/sdcard/netscope-${randomUUID().slice(0, 8)}.mp4`, at = Date.now(), child = spawn(findAdb(), ['-s', checkSerial(serial), 'shell', `screenrecord --time-limit ${RECORD_LIMIT} ${file}`], { stdio: 'ignore', windowsHide: true }), ended = new Promise((r) => child.once('close', r)), state = { file, at, child, ended };
      recordings.set(serial, state);
      ended.then(() => { if (recordings.get(serial) === state && !state.stopping) device.stopRecording(serial).catch((e) => onEvent({ type: 'notice', text: `The recording was not saved: ${e.message}`, bad: true })); });
      onEvent({ type: 'recording', serial, on: true });
      return { at };
    },
    async stopRecording(serial) {
      const r = recordings.get(serial);
      if (!r) throw new Error('This device is not being recorded');
      r.stopping = true;
      // The video is only complete once screenrecord has closed it itself.
      await sh(serial, 'pkill -2 screenrecord').catch(() => {});
      await Promise.race([r.ended, wait(8000, undefined, { ref: false })]);
      const local = temp('recording.mp4');
      try {
        await wait(300);
        await adb(['-s', serial, 'pull', r.file, local]);
        const file = await readFile(local), [id] = await addEvents([{ at: r.at, kind: 'recording', data: { name: `recording-${r.at}.mp4`, serial, duration: Date.now() - r.at }, file }]);
        return { id, size: file.length };
      } finally { recordings.delete(serial); onEvent({ type: 'recording', serial, on: false }); await unlink(local).catch(() => {}); await sh(serial, `rm -f ${r.file}`).catch(() => {}); }
    },
    launch: async (serial, app) => { const out = await sh(serial, `monkey -p ${quote(checkPackage(app))} -c android.intent.category.LAUNCHER 1`); if (/No activities found/.test(out)) throw new Error('This app has no screen to open'); },
    async restart(serial, app) { await sh(serial, `am force-stop ${quote(checkPackage(app))}`); await device.launch(serial, app); },
    async clearData(serial, app, confirmed) { if (confirmed !== app) throw new Error('Confirm by typing the package name'); const out = await sh(serial, `pm clear ${quote(checkPackage(app))}`); if (!/Success/.test(out)) throw new Error(out || 'The data was not cleared'); },
    async openLink(serial, link, app) { const out = await sh(serial, `am start -a android.intent.action.VIEW -d ${quote(checkLink(link))}${app ? ` ${quote(checkPackage(app))}` : ''}`); if (/Error/.test(out)) throw new Error('No app on the device opens this link'); },
    settings: (serial) => sh(serial, 'am start -a android.settings.SETTINGS').then(() => {}),
    install: async (serial, file) => { const out = await adb(['-s', checkSerial(serial), 'install', '-r', file]).catch((e) => { throw new Error(/\[(INSTALL_\w+)[:\]]/.exec(`${e.stdout}${e.stderr}`)?.[1] ?? e.message); }); if (!/Success/.test(out)) throw new Error(out); },
    async pair(address, code) { if (!/^[\w.-]+:\d+$/.test(address) || address.startsWith('-') || !/^\d{6}$/.test(code)) throw new Error('Enter the address with its port and the six digits shown on the phone'); const out = await adb(['pair', address, code]); if (!/Successfully paired/.test(out)) throw new Error(out || 'Pairing failed'); return { text: out }; },
    async connectTo(address) { if (!/^[\w.-]+:\d+$/.test(address) || address.startsWith('-')) throw new Error('Enter an address with its port'); const out = await adb(['connect', address]); if (!/connected to/.test(out)) throw new Error(out || 'Could not connect'); },
    async disconnectFrom(address) { if (/^emulator-/.test(checkSerial(address)) || !address.includes(':')) throw new Error('Only wireless devices can be disconnected here'); stopLog(address); await adb(['disconnect', address]); },
    async tool() { const path = findAdb(), version = await adb(['version']).catch(() => undefined); return { path, version: version?.split('\n')[0], sdk: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || /^(.*)[\\/]platform-tools[\\/]/.exec(path)?.[1] }; },
    async useAdb(path) { if (path && (!isAbsolute(path) || !/^adb(\.exe)?$/i.test(path.split(/[\\/]/).at(-1)) || !existsSync(path))) throw new Error('Enter the full path of adb'); setAdb(path); return device.tool(); },
    startLog, stopLog, clock,
    lines: (serial, { from = 0, to = Infinity, after = 0, limit = 5000 } = {}) => (logs.get(serial)?.lines ?? []).filter((l) => l.at >= from && l.at <= to && l.n > after).slice(-limit),
    status: () => ({ logs: [...logs.keys()], recordings: [...recordings.keys()], offsets: Object.fromEntries(offsets) }),
    close() { for (const stop of streams) stop(); for (const s of logs.keys()) stopLog(s); for (const [serial, r] of recordings) { r.stopping = true; r.child.kill(); adb(['-s', serial, 'shell', `pkill -2 screenrecord; rm -f ${r.file}`]).catch(() => {}); } },
  };
  return device;
}
