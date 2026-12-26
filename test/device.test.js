import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLink, checkPackage, checkSerial, parseLogLine, parseProps, parseVersions, quote } from '../src/device.js';

test('reads log lines, properties and versions', () => {
  assert.deepEqual(parseLogLine('  1700000000.123 10123  4321  4400 E OkHttp  : <-- 500 https://a.test: failed'), { at: 1700000000123, uid: '10123', pid: 4321, tid: 4400, level: 'Error', tag: 'OkHttp', text: '<-- 500 https://a.test: failed' });
  assert.equal(parseLogLine('--------- beginning of main'), undefined);
  assert.equal(parseLogLine('1700000000.123 root 1 1 I tag:').text, '');
  assert.deepEqual(parseProps('[a.b]: [c]\n[d]: []'), { 'a.b': 'c', d: '' });
  assert.deepEqual(parseVersions('  Package [a.b] (1):\n    versionCode=12 minSdk=1\n    versionName=1.2\n  Package [c.d] (2):\n    versionName=9'), { 'a.b': { code: '12', name: '1.2' }, 'c.d': { name: '9' } });
});
test('nothing from outside reaches the device shell unchecked', () => {
  for (const bad of ['a.b; rm -rf /', '-x.y', 'a', "a.b'", 'a.b\nid']) assert.throws(() => checkPackage(bad));
  for (const bad of ['-s', 'a b', 'x;y', '']) assert.throws(() => checkSerial(bad));
  for (const bad of ['javascript:alert(1)', 'file:///data', 'my app://x', 'nothing']) assert.throws(() => checkLink(bad));
  assert.equal(checkLink("app://a?x='$(id)'"), "app://a?x='$(id)'");
  assert.equal(quote("a'$(id)"), "'a'\\''$(id)'");
});

test('cuts a video stream into pictures, however it arrives', async () => {
  const { Pictures } = await import('../public/h264.js');
  const nal = (...b) => [0, 0, 0, 1, ...b], sps = [0x67, 0x42, 0xc0, 0x29, 9], pps = [0x68, 1, 2], key = [0x65, 0x88, 5, 0, 0, 3, 1], a = [0x41, 0x9a, 7], b1 = [0x41, 0x9a, 8], b2 = [0x41, 0x22, 9];
  const stream = Uint8Array.from([...nal(...sps), ...nal(...pps), ...nal(...key), ...nal(...a), 0, 0, 1, ...b1, 0, 0, 1, ...b2]);
  const wanted = [[true, [...nal(...sps), ...nal(...pps), ...nal(...key)]], [false, nal(...a)], [false, [...nal(...b1), ...nal(...b2)]]];
  for (const size of [1, 2, 3, 5, 7, 100]) {
    const p = new Pictures(), out = [];
    for (let i = 0; i < stream.length; i += size) out.push(...p.push(stream.slice(i, i + size)));
    assert.equal(out.length, 2, `chunks of ${size}`);
    out.push(...p.flush());
    assert.deepEqual([p.codec, out.map((x) => [x.key, [...x.data]])], ['avc1.42c029', wanted], `chunks of ${size}`);
    assert.deepEqual(p.flush(), []);
  }
});
