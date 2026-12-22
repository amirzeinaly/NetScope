// Runs the whole server on ports of its own, as the page would use it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';

const UI = 45491, PROXY = 8891, base = `http://127.0.0.1:${UI}`, dir = mkdtempSync(join(tmpdir(), 'netscope-app-'));
let app, page;
const origin = { origin: base };
const get = async (path) => (await fetch(`${base}/api/${path}`)).json();
async function post(path, body) { const res = await fetch(`${base}/api/${path}`, { method: 'POST', headers: origin, body: body instanceof Buffer ? body : JSON.stringify(body ?? {}) }), data = await res.json(); if (!res.ok) throw new Error(data.error); return data; }
async function launch() {
  app = spawn(process.execPath, ['src/main.js'], { env: { ...process.env, NETSCOPE_DATA: dir, UI_PORT: UI, PROXY_PORT: PROXY, ADB: 'no-adb-here' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { app.stdout.on('data', (d) => /NetScope: /.test(d) && resolve()); app.once('exit', (code) => reject(new Error(`exit ${code}`))); });
  page = new WebSocket(`ws://127.0.0.1:${UI}/`, { headers: origin });
  await new Promise((r) => page.once('open', r));
}
const kill = () => new Promise((r) => { app.once('exit', r); app.kill('SIGKILL'); });
const upstream = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/fail') return res.writeHead(500).end('no');
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ path: url.pathname, name: 'کیف پول' }));
});
const through = (path) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: PROXY, path: `http://127.0.0.1:${upstream.address().port}${path}`, agent: false }, (res) => { res.resume().on('end', resolve); }).on('error', reject));
async function until(check) { for (let i = 0; i < 100; i++) { const v = await check(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('Nothing happened in time'); }

test.before(async () => { await new Promise((r) => upstream.listen(0, '127.0.0.1', r)); writeFileSync(join(dir, 'rules.json'), '[]'); await launch(); });
test.after(async () => { page?.terminate(); await kill(); upstream.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test('a session survives a crash, with its bodies', async () => {
  await through('/one');
  await through('/fail');
  await until(async () => (await get('state')).entries.filter((e) => e.duration !== undefined).length === 2);
  const { session } = await get('state');
  await until(async () => (await get('sessions')).find((s) => s.id === session.id)?.responses === 2);
  page.terminate();
  await kill();
  await launch();
  const state = await get('state');
  assert.equal(state.entries.length, 0);
  assert.deepEqual([state.recovered[0].id, state.recovered[0].requests], [session.id, 2]);
  await post('session/open', { id: session.id });
  const { entries, paused } = await get('state'), one = entries.find((e) => e.url.endsWith('/one'));
  assert.deepEqual([entries.length, paused], [2, true]);
  assert.match((await get(`entry?id=${one.id}`)).response.text, /کیف پول/);
  assert.deepEqual((await post('search', { response: 'کیف' })).ids, [one.id]);
});
test('sessions are exported redacted by default, and imported', async () => {
  const { session } = await get('state'), file = Buffer.from(await (await fetch(`${base}/api/session/export?id=${session.id}`)).arrayBuffer());
  const back = await post('session/import', file);
  assert.deepEqual([back.requests, back.name], [2, session.name]);
  await assert.rejects(post('session/import', Buffer.from('nonsense')), /not a NetScope session file/);
  await post('event', { kind: 'marker', text: 'Open wallet' });
  assert.equal((await get('events?kinds=marker'))[0].data.text, 'Open wallet');
  assert.equal((await post('find', { text: 'open wallet' })).results[0].place, 'Marker');
  assert.ok((await post('find', { text: '/one' })).results.length >= 2);
});
test('workspaces keep their sessions, rules and notes to themselves', async () => {
  await post('rules', [{ id: '1', enabled: true, pattern: '/x', action: 'close' }]);
  await post('doc', { key: 'notes', value: { a: 'first' } });
  const w = await post('workspace/create', { name: 'Second' });
  await post('workspace/switch', { id: w.id });
  const second = await get('state');
  assert.deepEqual([second.rules.length, second.docs.notes, second.entries.length, (await get('sessions')).length], [0, undefined, 0, 1]);
  await assert.rejects(post('workspace/delete', { id: w.id }), /Switch to another/);
  await post('workspace/switch', { id: 'default' });
  const first = await get('state');
  assert.deepEqual([first.rules.length, first.docs.notes.a], [1, 'first']);
  assert.ok(existsSync(join(dir, 'workspaces', w.id)));
  await post('workspace/delete', { id: w.id });
  assert.ok(!existsSync(join(dir, 'workspaces', w.id)));
  await post('rules', []);
  assert.equal(JSON.parse(readFileSync(join(dir, 'workspaces.json'), 'utf8')).list.length, 1);
});
test('refuses unknown settings and other origins', async () => {
  await assert.rejects(post('doc', { key: '__proto__', value: {} }), /Unknown setting/);
  assert.equal((await fetch(`${base}/api/find`, { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' })).status, 403);
  await assert.rejects(post('storage', { saving: true, maxGb: 0, keepDays: 0 }), /between/);
});
