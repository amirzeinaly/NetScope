import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { checkCondition, evaluate, explain } from '../public/conditions.js';
import { loadCA } from '../src/ca.js';
import { createProxy } from '../src/proxy.js';
import { checkRules } from '../src/rules.js';
import { moveRule } from '../public/order.js';
import { checkScenario, nextStep } from '../src/scenario.js';
import { checkSimulation, createSimulation, PROFILES } from '../src/simulate.js';

let proxy, server, dir;
const events = [];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'netscope-rules-'));
  server = http.createServer(async (req, res) => { const body = Buffer.concat(await Array.fromAsync(req)).toString(); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ url: req.url, body, balance: 5, list: [1, 2] })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // Ports of its own: test files run at the same time, and two servers can end up on one port.
  proxy = await createProxy({ ca: await loadCA(dir), port: { startPort: 22000, endPort: 22999 }, onEvent: (e) => events.push(e) });
});
after(async () => { await proxy.stop(); server.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { proxy.setRules([]); proxy.setSimulation(); });
const use = (...rules) => proxy.setRules(checkRules(rules.map((r, i) => ({ id: `r${i}${Math.random()}`, enabled: true, ...r }))));
const send = (path, { method = 'GET', body, headers } = {}) => new Promise((resolve, reject) => { const req = http.request({ host: '127.0.0.1', port: proxy.port, method, headers, agent: false, path: `http://127.0.0.1:${server.address().port}${path}` }, async (res) => { try { resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(await Array.fromAsync(res)).toString() }); } catch (e) { reject(e); } }); req.on('error', reject); req.end(body); });

test('conditions combine with all, any and not', () => {
  const m = { method: 'POST', url: 'https://api.test:8443/a/b?x=1', headers: { 'X-A': '5' }, body: '{"a":{"n":1.50}}', source: 'App · Phone' }, is = (c) => evaluate(checkCondition(c), m);
  assert.equal(is({ all: [{ field: 'method', op: 'equals', value: 'post' }, { any: [{ field: 'port', op: 'equals', value: '1' }, { field: 'reqHeader', name: 'x-a', op: 'greater', value: '4' }] }, { not: { field: 'query', name: 'y', op: 'exists' } }] }), true);
  assert.equal(is({ field: 'reqJson', name: '$.a.n', op: 'equals', value: '1.50' }), true);
  assert.equal(is({ field: 'path', op: 'regex', value: '^/b' }), false);
  assert.equal(is({ all: [{ field: 'method', op: 'equals', value: 'POST' }, { field: 'status', op: 'equals', value: '200' }] }), undefined);
  assert.equal(explain({ any: [{ field: 'host', op: 'starts', value: 'a' }, { field: 'query', name: 'y', op: 'exists' }] }), 'host starts with “a” or query parameter y exists');
  assert.throws(() => checkCondition({ all: [] }), /empty/);
  assert.throws(() => checkCondition({ field: 'url', op: 'regex', value: '(' }), /Invalid regex/);
  assert.throws(() => checkRules([{ id: '1', action: 'mock', when: { field: 'status', op: 'equals', value: '1' } }]), /only work with actions on the response/);
});
test('a rule acts on what the answer says', async () => {
  use({ action: 'transformResponse', when: { all: [{ field: 'resJson', name: '$.balance', op: 'less', value: '10' }, { field: 'path', op: 'equals', value: '/x' }] }, edits: [{ type: 'setStatus', value: '418' }, { type: 'jsonSet', name: '$.balance', value: '12345678901234567890' }, { type: 'jsonRemove', name: '$.list[0]' }] });
  const hit = await send('/x'), miss = await send('/y');
  assert.deepEqual([hit.status, miss.status], [418, 200]);
  assert.match(hit.text, /"balance":12345678901234567890,"list":\[2\]/);
  assert.equal(Number(hit.headers['content-length'] ?? hit.text.length), hit.text.length);
  assert.equal(Object.values(proxy.ruleState().hits).at(-1).count, 1);
});
test('changes the query and JSON of a request, and stops at its limit', async () => {
  use({ action: 'transformRequest', limit: 1, when: { field: 'reqJson', name: '$.a', op: 'exists' }, edits: [{ type: 'setQuery', name: 'page', value: '۲' }, { type: 'jsonSet', name: '$.b', value: '{"c":1.10}' }] });
  const post = () => send('/q?z=1', { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' } }), first = JSON.parse((await post()).text), second = JSON.parse((await post()).text);
  assert.equal(first.url, `/q?z=1&page=${encodeURIComponent('۲')}`);
  assert.equal(first.body, '{"a":1,"b":{"c":1.10}}');
  assert.equal(second.body, '{"a":1}');
});
test('plays a scenario step by step, and counts each run once', async () => {
  use({ pattern: '/s', action: 'scenario', scenario: { mode: 'sequential', steps: [{ status: 500, repeat: 2 }, { status: 503, body: 'busy' }, { kind: 'pass' }] } });
  const got = [];
  for (let i = 0; i < 5; i++) got.push((await send('/s')).status);
  assert.deepEqual(got, [500, 500, 503, 200, 200]);
  const { hits, log } = proxy.ruleState(), id = log[0].rule;
  assert.deepEqual([hits[id].count, log[0].what], [5, 'Finished, passed through']);
  proxy.resetRule(id);
  assert.equal((await send('/s')).status, 500);
});
test('scenario modes', () => {
  const play = (mode, n, steps = [{ status: 200 }, { status: 201 }]) => { const s = checkScenario({ mode, steps }), state = {}; return Array.from({ length: n }, () => nextStep(s, state, () => 0.99)?.status); };
  assert.deepEqual(play('loop', 5), [200, 201, 200, 201, 200]);
  assert.deepEqual(play('repeatLast', 4), [200, 201, 201, 201]);
  assert.deepEqual(play('stop', 3), [200, 201, undefined]);
  assert.deepEqual(play('random', 2), [201, 201]);
  assert.deepEqual(play('loop', 3, [{ status: 200, stop: true }]), [200, undefined, undefined]);
  assert.throws(() => checkScenario({ steps: [{ repeat: 0.5 }] }), /repeat/);
});
test('network simulation delays, limits speed, fails and only where asked', async () => {
  const on = (p, scope) => proxy.setSimulation(checkSimulation({ active: 'mine', profiles: { mine: { name: 'Mine', ...p } }, scope }));
  on({ latency: 200 });
  let t = performance.now();
  assert.equal((await send('/n')).status, 200);
  assert.ok(performance.now() - t >= 190);
  on({ offline: true }, { kind: 'endpoint', value: `127.0.0.1:${server.address().port}/only` });
  await assert.rejects(send('/only'));
  assert.equal((await send('/other')).status, 200);
  proxy.setSimulation(checkSimulation({}));
  t = performance.now();
  await send('/n');
  assert.ok(performance.now() - t < 150);
  assert.ok(events.some((e) => e.entry?.simulated === 'Mine'));
});
test('speeds and rates are what the profile says', () => {
  const s = createSimulation({ active: 'slow-3g' }, () => 0);
  assert.equal(Math.round(s.after(50_000, 0).wait), 1200);
  assert.deepEqual(createSimulation({ active: 'offline' }).before(1), { fail: true });
  assert.equal(createSimulation({ active: 'unstable' }, () => 0.05).before(0).fail, true);
  assert.equal(createSimulation({ active: 'unstable' }, () => 0.5).before(0).fail, undefined);
  assert.equal(createSimulation({ active: 'gone' }), undefined);
  assert.throws(() => checkSimulation({ profiles: { a: { name: 'x', failRate: 101 } } }), /between 0 and 100/);
  assert.ok(Object.values(PROFILES).every((p) => p.name));
});

test('moves a rule inside its group, to another group and past the end', () => {
  const all = [['a', ''], ['b', ''], ['c', ''], ['d', 'G'], ['e', 'G']].map(([id, group]) => ({ id, group })), ids = (l) => l.map((r) => r.id + r.group).join(' ');
  assert.equal(ids(moveRule(all, 'a', '', 2)), 'b c a dG eG');
  assert.equal(ids(moveRule(all, 'c', '', 0)), 'c a b dG eG');
  assert.equal(ids(moveRule(all, 'b', 'G', 1)), 'a c dG bG eG');
  assert.equal(ids(moveRule(all, 'e', '', 3)), 'a b c e dG');
  assert.equal(moveRule(all, 'gone', '', 0), all);
  assert.equal(ids(all), 'a b c dG eG');
});
