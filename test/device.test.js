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
