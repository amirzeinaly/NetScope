import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import tls from 'node:tls';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { gunzipSync, gzipSync } from 'node:zlib';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { generateCACertificate, getLocal } from 'mockttp';
import { WebSocket, WebSocketServer } from 'ws';
import { androidCertName } from '../src/ca.js';
import { bashCommand, createComputer, dockerOptions, environment, powershellCommand, terminalScript } from '../src/computer.js';
import { hasCert, parsePackages, readState } from '../src/android.js';
import { applyFirewall } from '../src/firewall.js';
import { answerDns, createPorts, createTunnel } from '../src/ports.js';
import { createProxy } from '../src/proxy.js';
import { checkRules } from '../src/rules.js';
import { SNIPPETS } from '../public/snippets.js';
import { formatJson, formatXml, Lines, prepare } from '../public/json.js';
import { parseQuery } from '../public/query.js';
import { describe } from '../public/entry.js';

let ca, upstreamCA, upstream, proxy, plain, wss;
const waiting = [], ports = createPorts();
const LIMIT = 100_000;

before(async () => {
  ca = await generateCACertificate();
  upstreamCA = await generateCACertificate();
  upstream = getLocal({ https: upstreamCA, http2: false });
  await upstream.start();
  await upstream.forGet('/gzip').always().thenReply(200, gzipSync('zipped'), { 'content-encoding': 'gzip' });
  await upstream.forAnyRequest().always().thenCallback(async (req) => ({
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'x-up': '1' },
    json: { method: req.method, path: req.path, test: req.headers['x-test'], length: req.body.buffer.length, body: (await req.body.getText()).slice(0, 100) },
  }));
  plain = http.createServer();
  wss = new WebSocketServer({ server: plain });
  wss.on('connection', (ws) => ws.on('message', (m) => ws.send(`echo ${m}`)));
  await new Promise((r) => plain.listen(0, '127.0.0.1', r));
  proxy = await createProxy({
    ca, port: undefined, maxBodySize: LIMIT, upstreamCAs: [{ cert: upstreamCA.cert }], sourceOf: ports.sourceOf,
    onEvent: (e) => { if (e.entry?.held) waiting.shift()?.(e.entry); },
  });
});
after(async () => {
  wss.clients.forEach((c) => c.terminate());
  plain.close();
  await proxy.stop();
  await upstream.stop();
});
beforeEach(() => { proxy.setRules([]); proxy.clear(); });

const url = (path) => `https://localhost:${upstream.port}${path}`;
const nextHeld = () => new Promise((r) => waiting.push(r));
const rule = (r) => checkRules([{ id: '1', enabled: true, ...r }])[0];

function send(path, { method = 'GET', headers = {}, body, signal, port = proxy.port } = {}) {
  const at = `http://127.0.0.1:${port}`;
  const agent = new https.Agent({ proxyEnv: { https_proxy: at }, ca: ca.cert });
  return new Promise((resolve, reject) => {
    const req = https.request(url(path), { method, headers, agent, signal }, async (res) => {
      const raw = Buffer.concat(await Array.fromAsync(res));
      const text = (res.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString();
      agent.destroy();
      resolve({ status: res.statusCode, headers: res.headers, text });
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function until(check) {
  for (let i = 0; i < 100; i++) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('timed out');
}
const entry = (path) => until(() => {
  const e = proxy.list().find((x) => x.url.endsWith(path) && x.duration !== undefined);
  return e && proxy.detail(e.id);
});

test('listens on loopback only', () => assert.equal(proxy.address().address, '127.0.0.1'));

test('captures an HTTPS exchange', async () => {
  await send('/capture', { method: 'POST', body: 'hi' });
  const e = await entry('/capture');
  assert.equal(e.request.text, 'hi');
  assert.equal(JSON.parse(e.response.text).body, 'hi');
  assert.equal(e.status, 200);
});

test('forwards bodies over the capture limit in full, with and without a rule', async () => {
  const body = 'x'.repeat(LIMIT * 3);
  assert.equal(JSON.parse((await send('/big', { method: 'POST', body })).text).length, body.length);
  proxy.setRules([rule({ pattern: '/big', action: 'breakRequest' })]);
  const held = nextHeld();
  const response = send('/big', { method: 'POST', body });
  proxy.resume((await held).id);
  assert.equal(JSON.parse((await response).text).length, body.length);
});

test('mocks a response', async () => {
  proxy.setRules([rule({ pattern: '/\\/mock$/', action: 'mock', status: 503, headers: { 'x-mock': 'y' }, body: 'down' })]);
  const res = await send('/mock');
  assert.deepEqual([res.status, res.headers['x-mock'], res.text], [503, 'y', 'down']);
  assert.equal(JSON.parse((await send('/mock/other')).text).path, '/mock/other');
});

test('edits a held request', async () => {
  proxy.setRules([rule({ pattern: '/edit', action: 'breakRequest' })]);
  const held = nextHeld();
  const response = send('/edit', { method: 'POST', body: 'old' });
  const { id } = await held;
  const headers = { ...proxy.detail(id).request.headers, 'x-test': 'yes' };
  proxy.resume(id, { method: 'PUT', url: url('/changed'), headers, body: 'سلام new' });
  const got = JSON.parse((await response).text);
  assert.deepEqual([got.method, got.path, got.test, got.body], ['PUT', '/changed', 'yes', 'سلام new']);
});

test('edits a held response', async () => {
  proxy.setRules([rule({ pattern: '/resp', action: 'breakResponse' })]);
  const held = nextHeld();
  const response = send('/resp');
  const { id } = await held;
  const headers = { ...proxy.detail(id).response.headers, 'x-new': 'z' };
  proxy.resume(id, { status: 418, headers, body: 'changed body' });
  const res = await response;
  assert.deepEqual([res.status, res.text, res.headers['x-new'], res.headers['x-up']], [418, 'changed body', 'z', '1']);
  assert.equal((await entry('/resp')).response.text, 'changed body');
});

test('edits a gzipped response', async () => {
  proxy.setRules([rule({ pattern: '/gzip', action: 'breakResponse' })]);
  const held = nextHeld();
  const response = send('/gzip');
  const { id } = await held;
  assert.equal(proxy.detail(id).response.text, 'zipped');
  proxy.resume(id, { headers: { ...proxy.detail(id).response.headers, 'x-new': 'z' }, body: 'edited' });
  const res = await response;
  assert.deepEqual([res.text, res.headers['content-encoding'], res.headers['x-new']], ['edited', 'gzip', 'z']);
});

test('drops a held request', async () => {
  proxy.setRules([rule({ pattern: '/drop', action: 'breakRequest' })]);
  const held = nextHeld();
  const response = send('/drop');
  response.catch(() => {});
  proxy.resume((await held).id, { close: true });
  await assert.rejects(response);
});

test('sends through the proxy and decodes the response', async () => {
  const res = await proxy.send({ method: 'POST', url: url('/again'), headers: { 'x-test': 'r' }, body: 'b' });
  assert.deepEqual([res.status, JSON.parse(res.text).body], [200, 'b']);
  assert.equal((await proxy.send({ method: 'GET', url: url('/gzip'), headers: { 'accept-encoding': 'gzip' } })).text, 'zipped');
  const got = JSON.parse((await entry('/again')).response.text);
  assert.deepEqual([got.method, got.test, got.body], ['POST', 'r', 'b']);
});

test('transforms requests and responses without touching numbers', async () => {
  proxy.setRules([
    rule({ pattern: '/t', action: 'transformRequest', setHeaders: { 'X-Test': 'set' }, find: 'old', replace: '$& new' }),
    rule({ pattern: '/t', action: 'transformResponse', removeHeaders: ['X-Up'], find: '/"path":"[^"]*"/', replace: '"path":"changed"' }),
  ]);
  const res = await send('/t', { method: 'POST', headers: { 'x-test': 'orig' }, body: '{"price":100.00,"v":"old"}' });
  const got = JSON.parse(res.text);
  assert.deepEqual([got.test, got.body, got.path, res.headers['x-up']], ['set', '{"price":100.00,"v":"$& new"}', 'changed', undefined]);
  assert.equal((await entry('/t')).edited, true);
});

test('redirects to another host', async () => {
  proxy.setRules([rule({ pattern: 'other.invalid', action: 'redirect', target: url('/ignored') })]);
  const res = await proxy.send({ method: 'GET', url: 'https://other.invalid/moved?a=1', headers: {} });
  assert.equal(JSON.parse(res.text).path, '/moved?a=1');
});

test('closes, resets and delays', async () => {
  for (const action of ['close', 'reset']) {
    proxy.setRules([rule({ pattern: '/x', action })]);
    await assert.rejects(send('/x'));
  }
  proxy.setRules([rule({ pattern: '/slow', action: 'mock', delay: 200 })]);
  const start = Date.now();
  await send('/slow');
  assert.ok(Date.now() - start >= 195);
});

test('a timeout rule never answers and is dropped when the client leaves', async () => {
  proxy.setRules([rule({ pattern: '/never', action: 'timeout' })]);
  await assert.rejects(send('/never', { signal: AbortSignal.timeout(300) }));
  assert.equal((await entry('/never')).status, undefined);
});

test('matches on a request header', async () => {
  proxy.setRules([rule({ pattern: '/h', header: 'X-Test: abc', action: 'mock', status: 201 })]);
  assert.equal((await send('/h', { headers: { 'x-test': 'xabcx' } })).status, 201);
  assert.equal((await send('/h', { headers: { 'x-test': 'other' } })).status, 200);
});

test('pauses capture, and keeps pinned entries on clear', async () => {
  await send('/pinned');
  proxy.pin((await entry('/pinned')).id, true);
  proxy.setPaused(true);
  await send('/unseen');
  proxy.setPaused(false);
  await send('/seen');
  await entry('/seen');
  assert.ok(!proxy.list().some((e) => e.url.endsWith('/unseen')));
  proxy.clear();
  assert.deepEqual(proxy.list().map((e) => new URL(e.url).pathname), ['/pinned']);
  proxy.remove(proxy.list()[0].id);
  assert.equal(proxy.list().length, 0);
});

test('exports HAR', async () => {
  await send('/har?q=1', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'data' });
  await entry('/har?q=1');
  const [e] = proxy.har().log.entries;
  assert.deepEqual([e.request.method, e.request.queryString, e.request.postData, e.response.status, JSON.parse(e.response.content.text).body],
    ['POST', [{ name: 'q', value: '1' }], { mimeType: 'text/plain', text: 'data' }, 200, 'data']);
});

test('imports what it exported', async () => {
  await send('/round?a=1', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-two': ['1', '2'] }, body: 'سلام' });
  await entry('/round?a=1');
  const har = JSON.parse(JSON.stringify(proxy.har()));
  proxy.clear();
  assert.deepEqual(proxy.importHar(har), { added: 1, total: 1 });
  assert.deepEqual(proxy.har(), har);
  assert.equal(proxy.list()[0].imported, true);
});

test('imports binary and failed HAR entries, and rejects other files', () => {
  proxy.importHar({ log: { entries: [
    { request: { method: 'GET', url: 'https://a.test/img' }, response: { status: 200, content: { text: '/9j/', encoding: 'base64' } } },
    { request: { method: 'GET', url: 'https://a.test/fail' }, response: { status: 0 } }, { request: { url: 'nonsense' } }, null] } });
  const [img, failed] = proxy.list();
  assert.deepEqual([...proxy.body(img.id, 'response')], [0xff, 0xd8, 0xff]);
  assert.equal(failed.error, 'No response');
  assert.equal(proxy.list().length, 2);
  for (const bad of [{}, [], null, { log: {} }]) assert.throws(() => proxy.importHar(bad), /not a HAR/);
});

test('matches on the request body', async () => {
  proxy.setRules([rule({ pattern: '/b', bodyMatch: '/"side":\\s*"sell"/', action: 'mock', status: 201 })]);
  assert.equal((await send('/b', { method: 'POST', body: '{"side": "sell"}' })).status, 201);
  assert.equal((await send('/b', { method: 'POST', body: '{"side": "buy"}' })).status, 200);
  assert.equal((await send('/b')).status, 200);
});

test('mocks from a file, re-reading it each time', async () => {
  const file = join(tmpdir(), `netscope-${process.pid}.json`);
  proxy.setRules([rule({ pattern: '/f', action: 'mock', file, body: 'unused' })]);
  writeFileSync(file, 'one');
  assert.equal((await send('/f')).text, 'one');
  writeFileSync(file, 'two');
  assert.equal((await send('/f')).text, 'two');
  rmSync(file);
  assert.equal((await send('/f')).status, 502);
});

test('escapes generated code', () => {
  const request = { headers: { host: 'x', 'accept-encoding': 'gzip', 'x-a': "it's" }, text: '{"p":"$5\\n","q":1.00}\f' };
  const e = { method: 'POST', url: 'https://a.test/?q=$x', request };
  const okhttp = SNIPPETS['Kotlin OkHttp'](e), ktor = SNIPPETS['Kotlin Ktor'](e), curl = SNIPPETS.cURL(e);
  const body = '"{\\"p\\":\\"\\$5\\\\n\\",\\"q\\":1.00}\\u000C"';
  assert.ok(okhttp.includes(`${body}.toRequestBody()`), okhttp);
  assert.ok(ktor.includes(`setBody(${body})`), ktor);
  assert.ok(okhttp.includes('.url("https://a.test/?q=\\$x")') && !okhttp.includes('gzip'));
  assert.ok(curl.includes("-H 'x-a: it'\\''s'") && !curl.includes('host'));
  assert.ok(SNIPPETS['Kotlin OkHttp']({ ...e, method: 'GET' }).includes('.method("GET", null)'));
});

test('rejects invalid rules and loads rules saved by the first version', () => {
  for (const bad of [{ pattern: '' }, { pattern: '/(/' }, { pattern: 'a', action: 'nope' }, { pattern: 'a', action: 'redirect', target: 'file:///x' }, { pattern: 'a', action: 'close', delay: -1 }, { pattern: 'a', file: 'relative.json' }, { pattern: 'a', bodyMatch: '/(/' }]) {
    assert.throws(() => rule({ action: 'mock', ...bad }));
  }
  assert.equal(rule({ method: 'GET', pattern: 'a', action: 'mock', status: 200, headers: {}, body: '' }).delay, 0);
});

test('tells certificates with the same name apart', async () => {
  const other = await generateCACertificate();
  assert.ok(hasCert(ca.cert.replaceAll('\n', '\r\n'), ca.cert));
  assert.ok(!hasCert(other.cert, ca.cert));
});

test('passes WebSockets through and records messages', async () => {
  const target = `ws://127.0.0.1:${plain.address().port}/socket`;
  const ws = new WebSocket(`ws://127.0.0.1:${proxy.port}/socket`, { headers: { host: new URL(target).host } });
  const reply = await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send('hey'));
    ws.on('message', (m) => resolve(String(m)));
    ws.on('error', reject);
  });
  assert.equal(reply, 'echo hey');
  const e = await until(() => {
    const found = proxy.list().find((x) => x.kind === 'ws');
    const d = found && proxy.detail(found.id);
    return d?.messages?.length === 2 && d;
  });
  assert.deepEqual(e.messages.map((m) => [m.fromClient, m.text]), [[true, 'hey'], [false, 'echo hey']]);
  const { at, ...last } = e.ws.last;
  assert.deepEqual([e.ws.in, e.ws.out, e.ws.open, last, at > 0], [1, 1, true, { text: 'echo hey', fromClient: false }, true]);
  ws.close();
  await until(() => proxy.list().find((x) => x.id === e.id).duration !== undefined);
  assert.equal(proxy.list().find((x) => x.id === e.id).ws.open, false);
});

async function openSocket() {
  const ws = new WebSocket(`ws://127.0.0.1:${proxy.port}/socket`, { headers: { host: `127.0.0.1:${plain.address().port}` } });
  const got = [];
  ws.on('message', (m) => got.push(String(m)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return { ws, got };
}

test('rewrites and drops WebSocket messages, in order, also on open sockets', async () => {
  const { ws, got } = await openSocket();
  proxy.setRules([
    rule({ pattern: '/socket', action: 'wsDrop', bodyMatch: 'secret', direction: 'toServer' }),
    rule({ pattern: '/socket', action: 'wsRewrite', bodyMatch: 'slow', delay: 100, direction: 'toServer', find: 'slow', replace: 'SLOW' }),
    rule({ pattern: '/socket', action: 'wsRewrite', direction: 'toClient', find: 'echo', replace: 'ECHO' }),
  ]);
  for (const m of ['slow 1.00', 'secret', 'two']) ws.send(m);
  await until(() => got.length === 2);
  assert.deepEqual(got, ['ECHO SLOW 1.00', 'ECHO two']);
  const { messages } = proxy.detail(proxy.list().find((e) => e.kind === 'ws').id);
  assert.deepEqual(messages.filter((m) => m.fromClient).map((m) => [m.text, !!m.edited, !!m.dropped]), [['SLOW 1.00', true, false], ['secret', false, true], ['two', false, false]]);
  ws.close();
});

test('holds WebSocket messages for editing and delivers what is queued before closing', async () => {
  proxy.setRules([rule({ pattern: '/socket', action: 'wsBreak', direction: 'toServer' })]);
  const { ws, got } = await openSocket();
  const socket = () => proxy.list().find((e) => e.kind === 'ws');
  const heldMessage = async (text) => (await until(() => socket()?.held && proxy.detail(socket().id).messages.find((m) => m.held && m.text === text))).id;
  ws.send('one');
  ws.send('two');
  proxy.resumeMessage(await heldMessage('one'), { text: 'uno' });
  proxy.resumeMessage(await heldMessage('two'), { drop: true });
  await until(() => got.length === 1);
  assert.equal(got[0], 'echo uno');
  assert.equal(socket().held, undefined);
  const received = new Promise((r) => { for (const c of wss.clients) c.once('message', (m) => r(String(m))); });
  ws.send('last');
  ws.close();
  assert.equal(await received, 'last');
});

test('WebSocket rules leave plain requests alone', async () => {
  proxy.setRules([rule({ pattern: 'localhost', action: 'wsDrop' })]);
  assert.equal((await send('/plain')).status, 200);
});

test('passes chosen hosts through undecrypted, then goes back', async () => {
  const before = proxy.port;
  await proxy.setNetwork({ passthroughHosts: ['localhost'] });
  assert.equal(proxy.port, before);
  // The client now sees the upstream's own certificate, which it does not trust.
  await assert.rejects(send('/tunnel'), /certificate/);
  await until(() => proxy.list().some((e) => e.kind === 'tunnel' && e.url === 'https://localhost'));
  await proxy.setNetwork({});
  assert.equal((await send('/open')).status, 200);
  await entry('/open');
});

test('uses an upstream proxy, except for excluded hosts', async () => {
  const seen = [];
  const second = http.createServer();
  second.on('connect', (req, socket) => { seen.push(req.url); socket.end('HTTP/1.1 502 No\r\n\r\n'); });
  await new Promise((r) => second.listen(0, '127.0.0.1', r));
  const upstreamProxy = `http://127.0.0.1:${second.address().port}`;
  await proxy.setNetwork({ upstreamProxy });
  await send('/via').catch(() => {});
  assert.deepEqual(seen, [`localhost:${upstream.port}`]);
  await proxy.setNetwork({ upstreamProxy, noProxy: ['localhost'] });
  assert.equal((await send('/direct')).status, 200);
  await proxy.setNetwork({});
  second.close();
});

test('trusts an extra CA and presents a client certificate', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'netscope-'));
  const at = (name) => join(dir, name);
  t.after(() => rmSync(dir, { recursive: true }));
  const openssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore', cwd: dir, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  try {
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k.pem', '-out', 'c.pem', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost');
    openssl('pkcs12', '-export', '-inkey', 'k.pem', '-in', 'c.pem', '-out', 'c.p12', '-certpbe', 'PBE-SHA1-3DES', '-passout', 'pass:pw');
  } catch {
    return t.skip('openssl not available');
  }
  const cert = readFileSync(at('c.pem'));
  const strict = https.createServer({ key: readFileSync(at('k.pem')), cert, ca: cert, requestCert: true, rejectUnauthorized: true }, (req, res) => res.end(req.socket.getPeerCertificate().subject.CN));
  await new Promise((r) => strict.listen(0, '127.0.0.1', r));
  const target = { method: 'GET', url: `https://localhost:${strict.address().port}/mtls`, headers: {} };
  assert.equal((await proxy.send(target)).status, 502);
  await assert.rejects(proxy.setNetwork({ clientCerts: [{ host: 'localhost', file: at('c.p12'), passphrase: 'wrong' }] }), /Could not use/);
  await proxy.setNetwork({ extraCAs: [at('c.pem')], clientCerts: [{ host: 'localhost', file: at('c.p12'), passphrase: 'pw' }] });
  const res = await proxy.send(target);
  assert.deepEqual([res.status, res.text], [200, 'localhost']);
  await proxy.setNetwork({});
  strict.closeAllConnections();
  strict.close();
});

test('rejects invalid network settings', async () => {
  for (const bad of [{ upstreamProxy: 'ftp://x' }, { passthroughHosts: ['a b'] }, { extraCAs: ['relative.pem'] }, { extraCAs: [join(tmpdir(), 'missing.pem')] }]) {
    await assert.rejects(proxy.setNetwork(bad));
  }
  assert.equal((await send('/alive')).status, 200);
});

test('tags traffic by port, also after the proxy restarts', async () => {
  const a = await ports.open(proxy.port, { device: 'A' }), b = await ports.open(proxy.port, { device: 'B', app: 'x.y' });
  await Promise.all([send('/from-a', { port: a.port }), send('/from-b', { port: b.port }), send('/from-pc')]);
  assert.deepEqual([(await entry('/from-a')).source, (await entry('/from-b')).source, (await entry('/from-pc')).source], [{ device: 'A' }, { device: 'B', app: 'x.y' }, undefined]);
  await proxy.setNetwork({});
  await send('/again-b', { port: b.port });
  assert.equal((await entry('/again-b')).source.app, 'x.y');
  a.close();
  b.close();
});

// What a redirected connection looks like: TLS straight away, without a CONNECT request.
const direct = (port, servername, trusted) => new Promise((resolve, reject) => {
  const socket = tls.connect({ port, host: '127.0.0.1', servername, ca: trusted }, () => socket.write(`GET /direct HTTP/1.1\r\nHost: ${servername}\r\nConnection: close\r\n\r\n`));
  let text = '';
  socket.on('data', (d) => { text += d; }).on('end', () => resolve(text)).on('error', reject);
});
test('captures connections that skip the proxy handshake', async () => {
  const relay = await ports.open(proxy.port, { app: 'direct.app' });
  proxy.setRules([rule({ pattern: 'https://shop.test/direct', action: 'mock', body: 'caught' })]);
  assert.match(await direct(relay.port, 'shop.test', ca.cert), /caught/);
  assert.equal((await entry('/direct')).source.app, 'direct.app');
  await proxy.setNetwork({ passthroughHosts: ['shop.test'] });
  assert.doesNotMatch(await direct(relay.port, 'shop.test', ca.cert).catch(() => ''), /caught/);
  assert.equal((await until(() => proxy.list().find((e) => e.kind === 'tunnel'))).source.app, 'direct.app');
  await proxy.setNetwork({});
  relay.close();
});

test('tunnels other apps without decrypting or recording', async () => {
  const port = await createTunnel();
  const site = http.createServer((req, res) => res.writeHead(202).end());
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  await assert.rejects(send('/private', { port }), /certificate/);
  const text = await new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: `http://127.0.0.1:${site.address().port}/x`, agent: false }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject).end();
  });
  assert.equal(text, 202);
  site.close();
  assert.equal(proxy.list().length, 0);
});

test('answers name lookups of an emulator', async () => {
  const ask = (type) => Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 97, 4, 116, 101, 115, 116, 0, 0, type, 0, 1, 0, 0, 41]);
  const names = [], found = async (name) => { names.push(name); return ['10.1.2.3']; };
  const answer = await answerDns(ask(1), found);
  assert.deepEqual([names, answer.readUInt16BE(0), answer.readUInt16BE(6), answer.readUInt16BE(10), [...answer.subarray(-4)]], [['a.test'], 0x1234, 1, 0, [10, 1, 2, 3]]);
  assert.equal((await answerDns(ask(28), found)).readUInt16BE(6), 0);
  assert.equal((await answerDns(ask(1), async () => { throw new Error('unknown'); }))[3] & 15, 3);
  assert.equal(await answerDns(Buffer.from([1, 2, 3]), found), null);
  assert.equal(await answerDns(Buffer.concat([ask(1).subarray(0, 12), Buffer.alloc(8, 200)]), found), null);
});

test('builds firewall rules from numbers only, and reads packages and old state', () => {
  const script = applyFirewall([{ uid: 10229, port: 8878 }], 8877);
  assert.match(script, /--uid-owner 10229 -d 127\.0\.0\.1 --dport 8877 -j REDIRECT --to-ports 8878/);
  assert.match(applyFirewall([{ uid: 10000, last: 19999, port: 8877 }], 8877), /--uid-owner 10000-19999 ! -d 127\.0\.0\.0\/8 --dport 443 -j REDIRECT --to-ports 8877/);
  assert.ok(!applyFirewall([{ uid: '1; reboot', port: 1 }], 1).includes('reboot'));
  assert.deepEqual(parsePackages('package:cash.bit24.stage uid:10229\r\npackage:android uid:1000\npackage:a.b uid:10300,1010300\n'),
    [{ name: 'cash.bit24.stage', uid: 10229 }, { name: 'a.b', uid: 10300 }]);
  assert.deepEqual([readState(null), readState('10.0.0.1:80')], [{ previous: null }, { previous: '10.0.0.1:80' }]);
});

test('captures command-line tools through the environment', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'net scope-'));
  const computer = await createComputer({ dataDir: dir, caCert: ca.cert, openPort: ports.open, proxyPort: proxy.port, firstPort: 0 });
  t.after(() => { computer.close(); rmSync(dir, { recursive: true }); });
  proxy.setRules([rule({ pattern: 'https://tool.test/', action: 'mock', body: 'caught' })]);
  const vars = Object.fromEntries([...computer.info().bash.matchAll(/(\w+)='([^']*)'/g)].map(([, k, v]) => [k, v]));
  const run = (file, ...args) => promisify(execFile)(file, args, { env: { ...process.env, ...vars }, timeout: 12_000 });
  assert.equal((await run(process.execPath, '-e', "fetch('https://tool.test/node').then(r=>r.text()).then(console.log)")).stdout.trim(), 'caught');
  assert.deepEqual((await entry('/node')).source, { device: 'This computer', app: 'Terminal' });
  const java = process.env.JAVA_HOME && join(process.env.JAVA_HOME, 'bin', 'java');
  if (!java) return t.diagnostic('JAVA_HOME not set, Java not checked');
  const source = join(dir, 'Get.java');
  writeFileSync(source, 'public class Get { public static void main(String[] a) throws Exception { System.out.print(new String(new java.net.URL("https://tool.test/java").openStream().readAllBytes())); } }');
  assert.equal((await run(java, source)).stdout, 'caught');
});

test('quotes shell commands, and never mounts the private key into containers', () => {
  const env = environment({ port: 1, caFile: "C:\\it's\\ca.pem", bundleFile: 'b', trustStore: 't' });
  assert.ok(powershellCommand(env).includes("$env:NODE_EXTRA_CA_CERTS = 'C:\\it''s\\ca.pem'"));
  assert.ok(!powershellCommand(env).includes('$env:http_proxy'));
  assert.ok(bashCommand(env).includes("NODE_EXTRA_CA_CERTS='C:\\it'\\''s\\ca.pem'"));
  assert.ok(terminalScript({ HTTP_PROXY: "it's" }).startsWith("#!/bin/bash\nexport HTTP_PROXY='it'\\''s'\n"));
  const mounts = dockerOptions({ port: 1, dataDir: '/d' }).match(/-v "[^"]*"/g);
  assert.equal(mounts.length, 3);
  assert.ok(mounts.every((m) => /(ca\.pem|bundle\.pem|truststore\.jks):ro"$/.test(m)));
});

test('reports real phases and leaves out what it cannot measure', async () => {
  proxy.setRules([rule({ pattern: '/phases', action: 'transformRequest', delay: 150 })]);
  await send('/phases');
  const { phases, duration, protocol, statusText } = await entry('/phases'), sum = Object.values(phases).reduce((a, b) => a + (b ?? 0), 0);
  assert.ok(phases.held >= 150 && phases.wait >= 0 && phases.receive >= 0, JSON.stringify(phases));
  assert.ok(Math.abs(sum - duration) < 60, `${sum} against ${duration}`);
  assert.deepEqual([phases.dns, protocol, statusText], [undefined, 'HTTP/1.1', 'OK']);
});

test('keeps HAR phases, header case and duplicates', async () => {
  const headers = [{ name: 'X-Multi', value: '1' }, { name: 'X-Multi', value: '2' }];
  proxy.importHar({ log: { entries: [{ startedDateTime: '2026-01-01T00:00:00Z', time: 100, timings: { blocked: -1, dns: 5, connect: 30, ssl: 20, send: 1, wait: 60, receive: 4 }, request: { method: 'GET', url: 'https://a.test/', headers }, response: { status: 200, headers, content: { size: 9000 } } }] } });
  const e = proxy.detail(proxy.list()[0].id);
  assert.deepEqual([e.phases.dns, e.phases.connect, e.phases.tls, e.phases.blocked], [5, 10, 20, undefined]);
  assert.deepEqual(e.request.raw, [['X-Multi', '1'], ['X-Multi', '2']]);
  assert.deepEqual([e.response.unavailable, e.response.size], [true, 9000]);
  const [out] = JSON.parse((await Array.fromAsync(proxy.harChunks())).join('')).log.entries;
  assert.deepEqual([out.timings.connect, out.timings.ssl, out.timings.blocked, out.request.headers], [30, 20, -1, headers]);
});

test('searches headers and bodies', async () => {
  await send('/s1', { method: 'POST', headers: { 'x-test': 'Findme' }, body: 'NEEDLE one' });
  await send('/s2', { method: 'POST', body: 'two' });
  const [one, two] = [(await entry('/s1')).id, (await entry('/s2')).id], ids = async (q) => (await proxy.search(q)).ids;
  assert.deepEqual([await ids({ header: 'findme' }), await ids({ request: 'needle' }), await ids({ response: '/s2' }), await ids({ request: 'two', response: '/s1' })], [[one], [one], [two], []]);
  assert.deepEqual(await ids({ request: 'needle', ids: [two] }), []);
});

test('drops the oldest bodies first, then the oldest requests', async () => {
  const small = await createProxy({ ca, port: undefined, maxStoredBytes: 1000, maxEntries: 5 });
  const har = (i, text) => ({ request: { method: 'GET', url: `https://a.test/${i}` }, response: { status: 200, content: { text } } });
  small.importHar({ log: { entries: [1, 2, 3].map((i) => har(i, 'x'.repeat(400))) } });
  assert.deepEqual(small.list().map((e) => small.detail(e.id).response.unavailable), [true, undefined, undefined]);
  small.importHar({ log: { entries: [4, 5, 6, 7].map((i) => har(i, 'y')) } });
  assert.deepEqual(small.list().map((e) => [e.n, new URL(e.url).pathname]), [[3, '/3'], [4, '/4'], [5, '/5'], [6, '/6'], [7, '/7']]);
  await small.stop();
});

test('shows JSON exactly as sent, with paths and blocks', () => {
  const source = '{"price":100.00,"id":12345678901234567890,"a b":[{"x":"},{"},1e-7],"empty":{},"نام":"سلام, دنیا"}', { text, index, format } = prepare(source, 'json'), lines = new Lines(text, index);
  const at = (part) => { for (let i = 0; i < lines.length; i++) if (lines.at(i).includes(part)) return i; };
  for (const exact of ['100.00', '12345678901234567890', '1e-7']) assert.ok(text.includes(exact));
  assert.equal(format, 'json');
  assert.equal(Array.from({ length: lines.length }, (_, i) => lines.at(i)).join('\n'), text);
  assert.deepEqual(['100.00', '"x"', '1e-7', 'سلام'].map((p) => lines.path(at(p))), ['$.price', '$["a b"][0].x', '$["a b"][1]', '$["نام"]']);
  assert.deepEqual([lines.parts(at('سلام')).value, lines.parts(at('"empty"')).value, lines.end(at('"empty"'))], ['"سلام, دنیا"', '{}', -1]);
  assert.deepEqual([lines.end(0), lines.children(0), lines.children(at('"a b"')), lines.start(lines.length - 1)], [lines.length - 1, 5, 2, 0]);
  assert.equal(lines.start(lines.end(at('"a b"'))), at('"a b"'));
  assert.equal(formatJson(lines.value(at('"a b"'))), formatJson('[{"x":"},{"},1e-7]'));
  assert.equal(lines.value(at('سلام')), 'سلام, دنیا');
  assert.equal(formatJson('not json'), undefined);
});

test('falls back to plain text, keeps every character and formats XML', () => {
  const broken = `{"a": 1,\n${'x'.repeat(4500)}\n`, { text, index, format } = prepare(broken, 'json'), lines = new Lines(text, index);
  assert.deepEqual([format, text, lines.length], ['text', broken, 5]);
  assert.equal(lines.at(1).length, 2000);
  assert.equal(formatXml('<a><b k="1">سلام</b><c/><d></d></a>'), '<a>\n  <b k="1">سلام</b>\n  <c/>\n  <d></d>\n</a>');
  assert.equal(formatXml('plain'), undefined);
});

test('understands the search language', () => {
  const e = (o) => describe({ id: 'x', kind: 'http', method: 'GET', url: 'https://api.bit24.test/wallet/total?coin=btc', status: 200, duration: 1500, size: 200_000, type: 'application/json', source: { device: 'Android 15' }, ...o });
  const ok = (q, o, answers) => parseQuery(q).test(e(o), answers);
  for (const q of ['', 'wallet btc', '-errors', 'method:get', 'status:200', 'status:2xx', 'status:>=200', 'host:bit24', 'path:/wallet', 'query:coin=btc', 'type:json', 'duration:>1000ms', 'duration:>1.2s', 'size:>100kb', 'source:android', '-is:failed', '-is:tls', 'is:slow', 'host:"api.bit24"', '200']) assert.ok(ok(q), q);
  for (const q of ['-wallet', 'method:post', 'status:4xx', 'duration:<1s', 'size:>1mb', 'is:failed', 'is:nonsense', 'localhost:8080']) assert.ok(!ok(q), q);
  assert.ok(ok('localhost:8080', { url: 'http://localhost:8080/a' }));
  assert.ok(ok('is:failed status:5xx', { status: 503 }) && ok('is:tls', { kind: 'tls', status: undefined }));
  const answers = new Map([['response:needle', new Set(['x'])]]);
  assert.ok(ok('body:needle', {}, answers) && !ok('-body:needle', {}, answers) && !ok('header:needle', {}, answers));
  assert.deepEqual(parseQuery('body:Needle wallet').remote[0].keys.map((k) => k.where), ['request', 'response']);
});

test('android certificate name matches openssl', (t) => {
  let out;
  try {
    out = execFileSync('openssl', ['x509', '-noout', '-subject_hash_old'], { input: ca.cert, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch {
    return t.skip('openssl not available');
  }
  assert.equal(androidCertName(ca.cert), `${String(out).trim()}.0`);
});

test('previews a rule as it would really run, without sending or changing anything', async () => {
  await send('/wallet?coin=btc', { method: 'POST', body: '{"a":1}' });
  const [{ id }] = proxy.list(), fill = (t) => String(t ?? '').replace('{{plain}}', 'P'), before = JSON.stringify(proxy.detail(id));
  const look = (r) => proxy.previewRule({ id: '1', enabled: false, pattern: '/wallet', ...r }, id, fill);
  const change = { action: 'transformResponse', edits: [{ type: 'jsonSet', name: '$.length', value: '12345678901234567890' }, { type: 'setStatus', value: '201' }], find: 'POST', replace: '{{plain}}-{{secret}}', setHeaders: { 'x-new': '{{plain}}' }, removeHeaders: ['x-up'] };
  const seen = await look(change);
  assert.deepEqual([seen.matches, seen.part, seen.edited, seen.after.status, seen.after.headers['x-new'], seen.after.headers['x-up'], proxy.list().length], [true, 'response', false, 201, 'P', undefined, 1]);
  assert.match(seen.after.body, /"method":"P-\{\{secret\}\}".*"length":12345678901234567890/);
  assert.equal(JSON.stringify(proxy.detail(id)), before);
  proxy.setRules([rule({ pattern: '/wallet', ...change, replace: 'P-{{secret}}', setHeaders: { 'x-new': 'P' } })]);
  const real = await send('/wallet?coin=btc', { method: 'POST', body: '{"a":1}' });
  assert.deepEqual([real.status, real.text, real.headers['x-new']], [201, seen.after.body, 'P']);
  assert.match((await look({ action: 'transformRequest', edits: [{ type: 'setQuery', name: 'coin', value: 'eth' }] })).after.url, /coin=eth$/);
  assert.equal((await look({ action: 'redirect', target: 'http://a.test:1' })).after.url, 'http://a.test:1/wallet?coin=btc');
  assert.deepEqual((await look({ pattern: '/other', action: 'mock', status: 404, body: '{{plain}}' })).after.body, 'P');
  assert.equal((await look({ pattern: '/other', action: 'mock', body: '' })).matches, false);
  await assert.rejects(look({ action: 'close' }), /changes no content/);
  await assert.rejects(look({ action: 'transformResponse', edits: [{ type: 'jsonSet', name: '$.a', value: 'oops' }] }), /as JSON/);
});
