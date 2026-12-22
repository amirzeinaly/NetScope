import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createStore } from '../src/store.js';

const dir = mkdtempSync(join(tmpdir(), 'netscope-store-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const describe = (e) => ({ id: e.id, n: e.n, started: e.at, summary: JSON.stringify({ id: e.id, method: 'GET', url: e.url, status: e.status }), detail: JSON.stringify({ request: { headers: { authorization: 'Bearer secret-token' } }, response: { headers: {} } }), bodies: e.body ? { response: Buffer.from(e.body) } : {} });
const entry = (n, more) => ({ id: `e${n}`, n, at: 1000 + n, url: `https://api.test/${n}`, status: 200, body: `{"name":"کیف پول ${n}","password":"p${n}"}`, ...more });

test('saves sessions, reads them back and recovers one that was never closed', async () => {
  const path = join(dir, 'a.db'), store = await createStore(path);
  assert.deepEqual(store.recovered, []);
  const s = await store.call('createSession', { name: 'First' });
  await store.use(s.id);
  for (let i = 1; i <= 50; i++) store.save(entry(i), describe);
  store.save(entry(3, { status: 500 }), describe);
  assert.match((await store.body('e2', 'response')).toString(), /کیف پول 2/);
  await store.remove(['e1']);
  const saved = await store.call('session', s.id);
  assert.deepEqual([saved.requests, saved.errors], [49, 1]);
  assert.equal(await store.body('e1', 'response'), undefined);
  assert.deepEqual(await store.call('search', { session: s.id, part: 'response', text: 'پول 49' }), ['e49']);
  await store.close();
  const again = await createStore(path);
  assert.deepEqual(again.recovered, [s.id]);
  assert.equal((await again.call('entries', { session: s.id })).length, 49);
  await again.close();
});
test('edits, copies, marks, finds and deletes sessions', async () => {
  const store = await createStore(join(dir, 'b.db')), s = await store.call('createSession', { name: 'One' });
  await store.use(s.id);
  for (let i = 1; i <= 5; i++) store.save(entry(i), describe);
  await store.flush();
  await store.call('updateSession', { id: s.id, name: 'Renamed', tags: ['a'], favorite: true, ended: 5 });
  await store.call('addEvents', { session: s.id, events: [{ at: 1002, kind: 'marker', data: { text: 'Open wallet' } }, { at: 1003, kind: 'screenshot', file: Buffer.from([1, 2]) }] });
  const copy = await store.call('duplicateSession', { id: s.id, name: 'Copy' }), list = await store.call('sessions');
  assert.deepEqual([copy.requests, copy.favorite, list.length], [5, false, 2]);
  assert.deepEqual(list.find((x) => x.id === s.id).events, { marker: 1, screenshot: 1 });
  const { results } = await store.find({ text: 'open WALLET', sessions: [s.id] });
  assert.deepEqual([results.length, results[0].place, results[0].match], [1, 'Marker', 'Open wallet']);
  const page = await store.find({ text: 'پول \\d', regex: true, limit: 2, offset: 2, sessions: [s.id] });
  assert.deepEqual([page.results.map((r) => r.id), page.more], [['e3', 'e2'], true]);
  assert.deepEqual((await store.call('cleanup', { before: Date.now() + 1 })).map((x) => x.name), ['Copy']);
  await store.call('deleteSession', s.id);
  assert.deepEqual(await store.call('sessions'), []);
  await store.close();
});
test('exports a session, redacted or not, and only imports its own files', async () => {
  const store = await createStore(join(dir, 'c.db')), s = await store.call('createSession', { name: 'Share' });
  await store.use(s.id);
  store.save(entry(1), describe);
  await store.flush();
  await store.call('addEvents', { session: s.id, events: [{ at: 1, kind: 'screenshot', file: Buffer.from([1]) }] });
  for (const redacted of [false, true]) {
    const path = join(dir, `out-${redacted}.netscope`);
    await store.call('exportSession', { id: s.id, path, redaction: redacted ? { settings: undefined, secrets: [] } : undefined });
    const back = await store.call('importSession', { path });
    const { detail, bodies } = await store.call('entry', { session: back.id, id: 'e1' });
    assert.equal(detail.includes('secret-token'), !redacted);
    assert.equal(Buffer.from(bodies.response).toString().includes('"p1"'), !redacted);
    assert.equal((await store.call('events', { session: back.id })).length, redacted ? 0 : 1);
  }
  const bad = join(dir, 'bad.netscope');
  writeFileSync(bad, 'hello, this is not a database at all, just some text');
  await assert.rejects(store.call('importSession', { path: bad }), /not a NetScope session file/);
  const newer = join(dir, 'newer.db');
  const db = new DatabaseSync(newer);
  db.exec('pragma user_version = 99');
  db.close();
  await assert.rejects(createStore(newer), /newer NetScope/);
  await store.close();
});
