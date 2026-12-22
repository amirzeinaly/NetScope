import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { Readable } from 'node:stream';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createAndroid } from './android.js';
import { loadCA } from './ca.js';
import { createComputer } from './computer.js';
import { checkNetwork, networkOptions } from './network.js';
import { createPorts, createTunnel } from './ports.js';
import { createProxy } from './proxy.js';
import { checkRules } from './rules.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.NETSCOPE_DATA || join(root, 'data');
const UI_PORT = Number(process.env.UI_PORT || 45456);
const PROXY_PORT = Number(process.env.PROXY_PORT || 8877);
const rulesFile = join(dataDir, 'rules.json');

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
const proxy = await createProxy({ ca, network, port: PROXY_PORT, onEvent: broadcast, canHold: () => wss.clients.size > 0, sourceOf: ports.sourceOf }).catch(portTaken);
const android = createAndroid({
  dataDir, caCert: ca.cert, port: PROXY_PORT, proxyPort: PROXY_PORT, tunnelPort: await createTunnel(), openPort: ports.open,
  // adb can't read inside the desktop app's archive, so this file is kept next to it.
  helperApk: join(root.replace(/app\.asar$/, 'app.asar.unpacked'), 'companion', 'netscope-helper.apk'),
});

// Well away from the proxy port, whose next numbers are used on devices.
const computer = await createComputer({ dataDir, caCert: ca.cert, openPort: ports.open, proxyPort: PROXY_PORT, firstPort: PROXY_PORT + 100 });

let rules = checkRules(existsSync(rulesFile) ? JSON.parse(readFileSync(rulesFile, 'utf8')) : []);
proxy.setRules(rules);

const api = {
  'GET /api/state': () => ({ entries: proxy.list(), rules, network, proxyPort: PROXY_PORT, paused: proxy.isPaused() }),
  'GET /api/entry': (_, query) => proxy.detail(query.get('id')) ?? null,
  'GET /api/devices': () => android.devices(),
  'GET /api/computer': () => computer.info(),
  'POST /api/browser': ({ id }) => computer.openBrowser(id),
  'POST /api/terminal': () => computer.openTerminal(),
  'GET /api/packages': (_, query) => android.packages(query.get('serial')),
  'POST /api/connect': ({ serial, packages }) => android.connect(serial, packages),
  'POST /api/disconnect': ({ serial }) => android.disconnect(serial),
  'POST /api/clear': () => proxy.clear(),
  'POST /api/remove': ({ ids }) => { for (const id of ids) proxy.remove(id); },
  'POST /api/pin': ({ id, pinned }) => proxy.pin(id, !!pinned),
  'POST /api/search': (terms) => proxy.search(terms),
  'POST /api/har': ({ ids }) => proxy.har(ids),
  'POST /api/import': (har) => proxy.importHar(har),
  'POST /api/pause': ({ paused }) => proxy.setPaused(!!paused),
  'POST /api/resume': ({ id, edit }) => ({ ok: proxy.resume(id, edit) }),
  'POST /api/message': ({ id, edit }) => ({ ok: proxy.resumeMessage(id, edit) }),
  'POST /api/network': async (input) => {
    network = await proxy.setNetwork(input);
    // May hold client certificate passphrases.
    writeFileSync(settingsFile, JSON.stringify(network, null, 2), { mode: 0o600 });
    return network;
  },
  'POST /api/send': (request) => proxy.send(request),
  'POST /api/rules': (input) => {
    rules = checkRules(input);
    proxy.setRules(rules);
    writeFileSync(rulesFile, JSON.stringify(rules, null, 2));
    return rules;
  },
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const publicFiles = readdirSync(join(root, 'public'));
// Captured bytes are always sent as an opaque download: with their own type they could run as a page of this origin.
const downloads = {
  '/api/body': (query) => [proxy.body(query.get('id'), query.get('part')), 'body.bin'],
  '/api/har': () => [Readable.from(proxy.harChunks()), 'netscope.har'],
};

// Captured traffic holds login tokens: only this machine's own page may read it (blocks other sites and DNS rebinding).
const hosts = [`127.0.0.1:${UI_PORT}`, `localhost:${UI_PORT}`];
const allowed = (req, originRequired) =>
  hosts.includes(req.headers.host) &&
  (req.headers.origin ? hosts.some((h) => req.headers.origin === `http://${h}`) : !originRequired);

const ui = http.createServer(async (req, res) => {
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
    const [content, name] = downloads[pathname](searchParams);
    if (content === undefined) return res.writeHead(404).end();
    res.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` });
    return content instanceof Readable ? content.pipe(res) : res.end(content);
  }
  if (req.method === 'GET' && pathname === '/api/preview') {
    // Captured pages are shown without scripts, network access or this page's origin.
    const html = proxy.body(searchParams.get('id'), 'response');
    if (!html) return res.writeHead(404).end();
    return res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:" }).end(html);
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
  })();
  return restoring;
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => restoreDevices().finally(() => process.exit(0)));
