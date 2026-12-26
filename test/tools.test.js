import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as c from '../public/convert.js';
import { parseExact } from '../public/diff.js';
import { checkManifest, EXAMPLES, runAnalysis, runDecoder, runExporter, runFormatter, visibleTo } from '../public/extensions.js';

test('converts text both ways', () => {
  assert.equal(c.base64Decode(c.base64Encode('کیف پول 👛')), 'کیف پول 👛');
  assert.throws(() => c.base64Decode('/9j/4AAQ'), /binary/);
  assert.equal(c.unicodeUnescape(c.unicodeEscape('سلام 👛 a')), 'سلام 👛 a');
  assert.equal(c.htmlDecode('&lt;b&gt; &#x6a9;&#1705; &nope;'), '<b> کک &nope;');
  assert.throws(() => c.urlDecode('%E0%A4%A'), /not valid/);
});
test('numbers are written out without rounding', () => {
  assert.equal(c.toDecimal('1e-8'), '0.00000001');
  assert.equal(c.toDecimal('1.5E3'), '1500');
  assert.equal(c.toDecimal('-12.340e1'), '-123.40');
  assert.equal(c.formatNumber('12345678901234567890.123456789'), '12,345,678,901,234,567,890.123456789');
  assert.equal(c.decimals('0.00000001'), 8);
  assert.throws(() => c.toDecimal('abc'), /not a number/);
});
test('recognises times, also in the Jalali calendar', () => {
  assert.equal(c.momentOf('1700000000').getTime(), 1700000000000);
  assert.equal(c.momentOf('123456'), undefined);
  assert.equal(c.jalaliDate(new Date(2024, 2, 20, 12)), '1403/01/01');
  assert.match(c.hint('1700000000000', true), /1402\/08\/2\d/);
  assert.equal(c.hint('1234567.10', true), '1,234,567.10 · 2 decimal places');
});
test('answers JSONPath queries', () => {
  const root = parseExact('{"a":[{"id":1,"p":1.50,"t":["x"]},{"id":2,"p":20}],"b c":{"id":3}}').value, q = (p) => c.jsonPath(root, p).map((r) => `${r.path}=${JSON.stringify(r.value)}`);
  assert.deepEqual(q('$.a[*].id'), ['$.a[0].id=1', '$.a[1].id=2']);
  assert.deepEqual(q('$..id'), ['$.a[0].id=1', '$.a[1].id=2', '$["b c"].id=3']);
  assert.deepEqual(q('$.a[?(@.p > 10)].id'), ['$.a[1].id=2']);
  assert.deepEqual(q('$.a[0].p'), ['$.a[0].p=1.50']);
  assert.deepEqual(q("$['b c']['id']"), ['$["b c"].id=3']);
  assert.deepEqual(q('$.a[-1].id'), ['$.a[1].id=2']);
  assert.throws(() => q('$.a['), /Cannot read/);
});
test('makes tables and safe CSV', () => {
  const found = c.findRows(parseExact('{"x":1,"data":{"list":[{"a":"=1+1","b":1.10},{"a":"q\\"x"}]}}').value);
  assert.equal(found.path, '$.data.list');
  assert.equal(c.toCsv(['a', 'b'], found.rows), 'a,b\r\n\'=1+1,1.10\r\n"q""x",');
  assert.equal(c.tidyJson('{"b":null,"a":1.0,"c":[]}', { sort: true, dropNull: true, dropEmpty: true, minify: true }), '{"a":1.0}');
  assert.throws(() => c.tidyJson('{"a":}'));
});
const entry = { id: '1', method: 'GET', url: 'https://a.test/x?token=1', status: 200, startedAt: 0, duration: 1500, size: 5, request: { headers: { authorization: 'secret', accept: 'x' }, text: 'q' }, response: { headers: {}, text: '{"b":1.0,"a":null}' } };
test('extensions are data: checked, limited and only given what they ask for', () => {
  EXAMPLES.forEach(checkManifest);
  assert.equal(runFormatter(EXAMPLES[0], '{"b":1.0,"a":null}'), '{\n  "b": 1.0\n}');
  assert.match(runExporter(EXAMPLES[1], [entry]).text, /^time,method.*\n1970-01-01T00:00:00.000Z,GET,200,https:\/\/a\.test\/x,1500,5\n$/);
  const x = { ...EXAMPLES[1], permissions: ['request.headers'] }, seen = visibleTo(x, entry);
  assert.deepEqual([seen.request.headers, seen.request.body, seen.response, seen.url], [{ accept: 'x' }, undefined, {}, 'https://a.test/x']);
  assert.throws(() => checkManifest({ ...EXAMPLES[0], minAppVersion: '99.0.0' }), /needs NetScope/);
  assert.throws(() => checkManifest({ ...EXAMPLES[0], entry: { type: 'script', code: 'x' } }), /entry.type/);
  assert.throws(() => checkManifest({ ...EXAMPLES[0], permissions: ['files'] }), /permissions/);
  assert.equal(runAnalysis({ ...x, entry: { type: 'analysis', when: { field: 'duration', above: 1000 }, message: 'Slow: {{path}}' } }, [entry])[0].text, 'Slow: /x');
  assert.equal(runDecoder({ ...x, entry: { type: 'decoder', encoding: 'hex' } }, '6869'), 'hi');
});

test('extensions are checked against the version of this app', async () => {
  const { APP } = await import('../public/extensions.js'), { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(APP.join('.'), version);
});

test('every command has an id of its own, as shortcuts are kept by id', async () => {
  // Read as text: these modules need a page.
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  const pages = /export const PAGES = \{([\s\S]*?)\n\};/.exec(await read('shell.js'))[1], ids = [...pages.matchAll(/(\w+): \['/g), ...(await read('commands.js')).matchAll(/command\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(ids.includes('traffic') && ids.includes('resend'));
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});
