import { createReadStream, createWriteStream, existsSync, readdirSync, readFileSync, unlink, writeFileSync } from 'node:fs';
import http from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createAndroid } from './android.js';
import { loadCA } from './ca.js';
import { createComputer } from './computer.js';
import { checkNetwork, networkOptions } from './network.js';
import { describeProtobuf } from './protobuf.js';
import { createDns, createPorts, createTunnel } from './ports.js';
import { createProxy } from './proxy.js';
import { createDevice } from './device.js';
import { createMcp } from './mcp.js';
import { shapesOf } from './shapes.js';
import { createWorkspaces } from './workspace.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.NETSCOPE_DATA || join(root, 'data');
const UI_PORT = Number(process.env.UI_PORT || 45456);
const PROXY_PORT = Number(process.env.PROXY_PORT || 8877);

const ca = await loadCA(dataDir);
const ports = createPorts();
const wss = new WebSocketServer({ noServer: true });
// Busy traffic changes thousands of times a second. The page gets the latest state of each request a few times a second.
const BATCH_MS = 60;
let changedEntries = new Map(), removedIds = [], flushing;
const publish = (event) => {
  const text = JSON.stringify(event);
  for (const client of wss.clients) client.send(text);
};
function flush() {
  flushing = undefined;
  const event = { type: 'batch', entries: [...changedEntries.values()], removed: removedIds };
  changedEntries = new Map();
  removedIds = [];
  publish(event);
}
function broadcast(event) {
  if (event.type === 'entry') changedEntries.set(event.entry.id, event.entry);
  else if (event.type === 'removed') { changedEntries.delete(event.id); removedIds.push(event.id); }
  else return publish(event);
  flushing ??= setTimeout(flush, BATCH_MS);
}
const settingsFile = join(dataDir, 'settings.json');
let network = checkNetwork(existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {});
try {
  networkOptions(network);
} catch (e) {
  // Such as a moved certificate file. Start anyway, so it can be fixed in Settings.
  console.warn(`Network settings were not applied: ${e.message}`);
  network = checkNetwork({});
}
// Without this the usual cause, a second copy, ends in a bare stack trace.
function portTaken(error) {
  if (error.code !== 'EADDRINUSE') throw error;
  const message = `Port ${error.port} is in use. NetScope is probably already running: open http://127.0.0.1:${UI_PORT}, or stop the other copy first.`;
  // The desktop app shows this in a dialog.
  if (process.versions.electron) throw new Error(message);
  console.error(message);
  process.exit(1);
}
let spaces;
const problem = (e) => broadcast({ type: 'notice', text: e.message, bad: true });
const proxy = await createProxy({ ca, network, port: PROXY_PORT, onEvent: broadcast, canHold: () => wss.clients.size > 0, sourceOf: ports.sourceOf, onSave: (e, describe) => spaces?.store.save(e, describe, (e.response?.size ?? 0) + (e.request?.size ?? 0)), expand: (text, url) => spaces?.expand(text, url) ?? text, onDelete: (ids) => { spaces?.store.remove(ids).catch(problem); } }).catch(portTaken);
const android = createAndroid({
  dataDir, caCert: ca.cert, port: PROXY_PORT, proxyPort: PROXY_PORT, tunnelPort: await createTunnel(), dnsPort: await createDns(), openPort: ports.open,
  // adb can't read inside the desktop app's archive, so this file is kept next to it.
  helperApk: join(root.replace(/app\.asar$/, 'app.asar.unpacked'), 'companion', 'netscope-helper.apk'),
});

// Well away from the proxy port, whose next numbers are used on devices.
const computer = await createComputer({ dataDir, caCert: ca.cert, openPort: ports.open, proxyPort: PROXY_PORT, firstPort: PROXY_PORT + 100 });

spaces = await createWorkspaces({ dataDir, proxy, broadcast });
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const device = createDevice({ onEvent: broadcast, temp: spaces.temp, addEvents: (events) => spaces.addEvents(events) });
if (spaces.adb()) await device.useAdb(spaces.adb()).catch((e) => console.warn(`The chosen adb was not used: ${e.message}`));
const mcp = createMcp({ spaces, proxy, android, version, token: spaces.token });

const api = {
  'GET /api/state': () => ({ entries: proxy.list(), ...spaces.state(), network, proxyPort: PROXY_PORT, paused: proxy.isPaused() }),
  'GET /api/entry': async (_, query) => await spaces.detail(query.get('id')) ?? null,
  'GET /api/protobuf': async (_, query) => {
    const id = query.get('id'), entry = await spaces.detail(id);
    if (!entry) throw new Error('This request is gone');
    return describeProtobuf(entry, (part) => proxy.body(id, part), spaces.docs.protobuf);
  },
  'GET /api/devices': () => android.devices(),
  'GET /api/computer': () => computer.info(),
  'POST /api/browser': ({ id }) => computer.openBrowser(id),
  'POST /api/terminal': () => computer.openTerminal(),
  'GET /api/packages': (_, query) => android.packages(query.get('serial')),
  'POST /api/connect': ({ serial, packages }) => android.connect(serial, packages),
  'POST /api/disconnect': ({ serial }) => android.disconnect(serial),
  'POST /api/clear': () => proxy.clear(),
  'POST /api/remove': ({ ids }) => proxy.remove(ids),
  'POST /api/pin': ({ id, pinned }) => proxy.pin(id, !!pinned),
  'POST /api/search': (terms) => searchAll(terms),
  'POST /api/har': async ({ ids }) => { for (const id of ids) await spaces.restore(id); return proxy.har(ids); },
  'POST /api/import': (har) => proxy.importHar(har),
  'POST /api/pause': ({ paused }) => spaces.setPaused(!!paused),
  'POST /api/resume': ({ id, edit }) => ({ ok: proxy.resume(id, edit) }),
  'POST /api/message': ({ id, edit }) => ({ ok: proxy.resumeMessage(id, edit) }),
  'POST /api/network': async (input) => {
    network = await proxy.setNetwork(input);
    // May hold client certificate passphrases.
    writeFileSync(settingsFile, JSON.stringify(network, null, 2), { mode: 0o600 });
    return network;
  },
  'POST /api/send': (r) => { const url = spaces.expand(r.url, r.url), fill = (t) => spaces.expand(t, url); if (!URL.canParse(url)) throw new Error(`This is not a full URL: ${url}`); return proxy.send({ ...r, url, headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(fill) : fill(v)])), body: fill(r.body) }); },
  'POST /api/globals': (vars) => spaces.setGlobals(vars),
  'POST /api/secret': (change) => spaces.setSecret(change),
  'POST /api/rules': (input) => spaces.setRules(input),
  'GET /api/device/info': (_, query) => device.info(query.get('serial')),
  'GET /api/device/apps': (_, query) => device.apps(query.get('serial'), query.get('system') === '1'),
  'GET /api/device/status': () => device.status(),
  'GET /api/device/adb': () => device.tool(),
  'POST /api/device/adb': async ({ path }) => { const tool = await device.useAdb(String(path ?? '').trim()); spaces.setAdb(String(path ?? '').trim()); return tool; },
  'POST /api/device/screenshot': ({ serial }) => device.screenshot(serial),
  'POST /api/device/record': ({ serial, on }) => on ? device.startRecording(serial) : device.stopRecording(serial),
  'POST /api/device/launch': ({ serial, app }) => device.launch(serial, app),
  'POST /api/device/restart': ({ serial, app }) => device.restart(serial, app),
  'POST /api/device/clear': ({ serial, app, confirmed }) => device.clearData(serial, app, confirmed),
  'POST /api/device/link': ({ serial, link, app }) => device.openLink(serial, link, app),
  'POST /api/device/settings': ({ serial }) => device.settings(serial),
  'POST /api/device/pair': ({ address, code }) => device.pair(address, code),
  'POST /api/device/connect': ({ address }) => device.connectTo(address),
  'POST /api/device/disconnect': ({ address }) => device.disconnectFrom(address),
  'POST /api/logcat': ({ serial, on }) => on ? device.startLog(serial) : device.stopLog(serial),
  'GET /api/logcat': (_, query) => device.lines(query.get('serial')),
  'GET /api/mcp': () => ({ settings: mcp.settings(), tools: mcp.names, url: `${address}/mcp`, token: spaces.token(), log: mcp.log() }),
  'POST /api/mcp/token': () => spaces.newToken(),
  'GET /api/rules/state': () => proxy.ruleState(),
  'POST /api/rules/preview': async ({ rule, id }) => { await spaces.restore(id); return proxy.previewRule(rule, id, spaces.fillPlain); },
  'POST /api/rules/reset': ({ id }) => proxy.resetRule(id),
  'POST /api/doc': ({ key, value }) => spaces.setDoc(key, value),
  'GET /api/sessions': () => spaces.sessions(),
  'GET /api/session/sources': (_, query) => spaces.sessionSources(query.get('id')),
  'POST /api/session/new': (options) => spaces.newSession(options),
  'POST /api/session/open': ({ id }) => spaces.openSession(id),
  'POST /api/session/update': (change) => spaces.updateSession(change),
  'POST /api/session/duplicate': (target) => spaces.duplicateSession(target),
  'POST /api/session/delete': (target) => spaces.deleteSession(target),
  'GET /api/session/summaries': async (_, query) => { await spaces.store.flush(); return spaces.store.call('summaries', query.get('id')); },
  'GET /api/session/entry': (_, query) => savedEntry(query.get('session'), query.get('id')),
  'GET /api/events': (_, query) => spaces.store.call('events', { session: query.get('session') || spaces.session.id, kinds: query.get('kinds')?.split(','), from: Number(query.get('from') || 0), to: Number(query.get('to') || Number.MAX_SAFE_INTEGER) }),
  'POST /api/event': async ({ kind, text, at }) => { if (!['marker', 'note'].includes(kind) || !String(text ?? '').trim()) throw new Error('Enter a text'); const [id] = await spaces.addEvents([{ at: Number(at) || Date.now(), kind, data: { text: String(text).trim().slice(0, 2000) } }]); return { id }; },
  'POST /api/event/delete': async ({ id }) => { await spaces.store.call('deleteEvent', id); broadcast({ type: 'events', session: spaces.session.id }); },
  'GET /api/storage': () => spaces.usage(),
  'POST /api/storage': (settings) => spaces.setStorage(settings),
  'POST /api/storage/cleanup': (options) => spaces.cleanup(options),
  'POST /api/workspace/create': (options) => spaces.createWorkspace(options),
  'POST /api/workspace/update': (change) => spaces.updateWorkspace(change),
  'POST /api/workspace/delete': (target) => spaces.deleteWorkspace(target),
  'POST /api/workspace/switch': ({ id }) => spaces.switchTo(id),
  'POST /api/shapes': async ({ ids, session }) => shapesOf(ids, session && session !== spaces.session.id ? async (id) => { const row = await spaces.store.call('entry', { session, id }); if (!row) return undefined; const d = JSON.parse(row.detail), body = (part) => d[part] && { ...d[part], body: row.bodies[part] && Buffer.from(row.bodies[part]) }; return { ...JSON.parse(row.summary), request: body('request'), response: body('response') }; } : async (id) => { await spaces.restore(id); return proxy.get(id); }),
  'POST /api/find': (query) => spaces.store.find(query),
};

// Requests in memory are searched there. Those whose body was moved to disk are searched on disk.
async function searchAll(terms) {
  const found = await proxy.search(terms), part = terms.response ? 'response' : terms.request ? 'request' : undefined;
  if (found.cancelled || !part) return found;
  const away = (terms.ids ?? proxy.ids()).filter((id) => proxy.missing(id).includes(part));
  if (away.length) found.ids.push(...await spaces.store.call('search', { session: spaces.session.id, part, text: terms[part], ids: away }));
  return found;
}
// A request of another session, in the same form as one of the current session.
async function savedEntry(session, id) {
  if (session === spaces.session.id) return await spaces.detail(id) ?? null;
  const row = await spaces.store.call('entry', { session, id });
  return row ? proxy.viewSaved(row) : null;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const publicFiles = readdirSync(join(root, 'public'));
// Files made for one download are gone after it.
const sendOnce = ({ path, name }) => [createReadStream(path).on('close', () => unlink(path, () => {})), name];
// Captured bytes are always sent as an opaque download: with their own type they could run as a page of this origin.
const downloads = {
  '/api/body': async (query) => { await spaces.restore(query.get('id')); return [proxy.body(query.get('id'), query.get('part')), 'body.bin']; },
  '/api/session/export': async (query) => sendOnce(await spaces.exportSession(query.get('id'), query.get('redact') !== '0')),
  '/api/workspace/export': async (query) => sendOnce(await spaces.exportWorkspace({ sessions: query.get('sessions') !== '0', redacted: query.get('redact') !== '0' })),
  '/api/event/file': async (query) => { const r = await spaces.store.call('eventFile', Number(query.get('id'))); return [r?.file && Buffer.from(r.file), JSON.parse(r?.data ?? '{}').name ?? 'file.bin']; },
  '/api/har': () => [Readable.from(proxy.harChunks(spaces.restore)), 'netscope.har'],
};

// Captured traffic holds login tokens: only this machine's own page may read it (blocks other sites and DNS rebinding).
const hosts = [`127.0.0.1:${UI_PORT}`, `localhost:${UI_PORT}`];
const allowed = (req, originRequired) =>
  hosts.includes(req.headers.host) &&
  (req.headers.origin ? hosts.some((h) => req.headers.origin === `http://${h}`) : !originRequired);

const ui = http.createServer(async (req, res) => {
  // Has its own rules: only for programs on this computer that know the token.
  if (hosts.includes(req.headers.host) && req.url.split('?')[0] === '/mcp') return mcp.handle(req, res).catch((e) => { if (res.headersSent) res.end(); else res.writeHead(500).end(); console.warn(`MCP: ${e.message}`); });
  if (!allowed(req, req.method !== 'GET')) return res.writeHead(403).end();
  // A bare "//" is not a valid URL; an uncaught throw here would kill the proxy.
  const parsed = URL.parse(req.url, `http://${req.headers.host}`);
  if (!parsed) return res.writeHead(400).end();
  const { pathname, searchParams } = parsed;
  const headers = { 'content-security-policy': "default-src 'self'; img-src 'self' blob:", 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (req.method === 'GET' && publicFiles.includes(file)) {
    return res.writeHead(200, { ...headers, 'content-type': `${TYPES[extname(file)]}; charset=utf-8` }).end(readFileSync(join(root, 'public', file)));
  }
  if (req.method === 'GET' && Object.hasOwn(downloads, pathname)) {
    const [content, name] = await Promise.resolve().then(() => downloads[pathname](searchParams)).catch(() => []);
    if (content === undefined || content === null) return res.writeHead(404).end();
    res.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
    return content instanceof Readable ? content.pipe(res) : res.end(content);
  }
  if (req.method === 'GET' && pathname === '/api/image') {
    // Screenshots and recordings are made by NetScope itself, so their type is known.
    const row = await spaces.store.call('eventFile', Number(searchParams.get('id'))).catch(() => undefined), type = { screenshot: 'image/png', recording: 'video/mp4' }[row?.kind];
    if (!row?.file || !type) return res.writeHead(404).end();
    return res.writeHead(200, { ...headers, 'content-type': type }).end(Buffer.from(row.file));
  }
  if (req.method === 'GET' && pathname === '/api/device/stream') return device.stream(searchParams.get('serial'), res, headers).catch((e) => { if (!res.headersSent) res.writeHead(502, { ...headers, 'content-type': 'text/plain' }).end(e.message.slice(0, 300)); else res.end(); });
  if (req.method === 'GET' && pathname === '/api/device/frame') {
    const frame = await device.frame(searchParams.get('serial')).catch((e) => e);
    return frame instanceof Error ? res.writeHead(502, { ...headers, 'content-type': 'text/plain' }).end(frame.message.slice(0, 300)) : res.writeHead(200, { ...headers, 'content-type': 'image/png' }).end(frame);
  }
  if (req.method === 'GET' && pathname === '/api/preview') {
    // Captured pages are shown without scripts, network access or this page's origin.
    await spaces.restore(searchParams.get('id'));
    const html = proxy.body(searchParams.get('id'), 'response');
    if (!html) return res.writeHead(404).end();
    return res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:" }).end(html);
  }
  if (req.method === 'POST' && pathname === '/api/device/install') {
    const path = spaces.temp('app.apk'), done = await pipeline(req, createWriteStream(path)).then(() => device.install(searchParams.get('serial'), path)).then(() => [200, {}], (e) => [400, { error: e.message }]);
    unlink(path, () => {});
    return res.writeHead(done[0], { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(done[1]));
  }
  if (req.method === 'POST' && ['/api/session/import', '/api/workspace/import'].includes(pathname)) {
    const path = spaces.temp('import.netscope'), read = pathname.includes('workspace') ? spaces.importWorkspace : spaces.importSession;
    const answer = await pipeline(req, createWriteStream(path)).then(() => read(path)).then((made) => [200, made], (e) => [400, { error: e.message }]);
    return res.writeHead(answer[0], { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(answer[1]));
  }
  const key = `${req.method} ${pathname}`;
  if (!Object.hasOwn(api, key)) return res.writeHead(404).end();
  const reply = (status, data) => res.writeHead(status, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(data ?? {}));
  try {
    const chunks = await Array.fromAsync(req);
    reply(200, await api[key](chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}, searchParams));
  } catch (e) {
    reply(400, { error: e.stderr?.trim() || e.message });
  }
});
ui.on('upgrade', (req, socket, head) => {
  if (!allowed(req, true)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on('close', () => { if (wss.clients.size === 0) proxy.releaseAll(); });
  });
});

const failed = await android.restoreAll();
if (failed.length) console.warn(`Could not restore the proxy on these devices from the last run (unplugged?): ${failed.join(', ')}`);

await new Promise((resolve, reject) => ui.once('error', reject).listen(UI_PORT, '127.0.0.1', resolve)).catch(portTaken);
export const address = `http://127.0.0.1:${UI_PORT}`;
console.log(`NetScope: ${address}  (proxy 127.0.0.1:${PROXY_PORT})`);

let restoring;
export function restoreDevices() {
  restoring ??= (async () => {
    console.log('Restoring device proxies…');
    const left = await android.restoreAll();
    if (left.length) console.warn(`Not restored: ${left.join(', ')}. The next start will try again.`);
    device.close();
    await spaces.close();
  })();
  return restoring;
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => restoreDevices().finally(() => process.exit(0)));
