import assert from 'node:assert/strict';
import test from 'node:test';
import { changesOf, compareRequests, diffBody, diffJson, diffLines, diffMarkdown, parseExact } from '../public/diff.js';
import { DuplicateIndex, normalizeUrl } from '../public/duplicates.js';
import { createRedactor } from '../public/redact.js';
import { diffShapes, learn, pathParameters, templateOf, toJsonSchema } from '../public/schema.js';
import { compareSummaries, endpoints, percentile, series, summarize } from '../public/stats.js';

const changes = (a, b, options) => diffJson(parseExact(a).value, parseExact(b).value, options).filter((r) => r.top).map((r) => `${r.kind} ${r.path}`);

test('finds added, removed, changed, retyped and null fields, however deep', () => {
  assert.deepEqual(changes('{"a":1,"b":{"c":[1,{"d":"x"}]},"e":1,"n":1}', '{"a":2,"b":{"c":[1,{"d":"y","z":0}]},"e":"1","n":null}'), ['changed $.a', 'changed $.b.c[1].d', 'added $.b.c[1].z', 'type $.e', 'null $.n']);
  assert.deepEqual(changes('{"a":{"x":1}}', '{}'), ['removed $.a']);
});
test('compares numbers by what was sent, not as floats', () => {
  assert.deepEqual(changes('{"v":12345678901234567890}', '{"v":12345678901234567891}'), ['changed $.v']);
  assert.deepEqual(changes('{"v":0.1}', '{"v":0.10}'), ['changed $.v']);
  assert.deepEqual(changes('{"v":0.00000001}', '{"v":0.00000001}'), []);
});
test('pairs array items by index, by key, or in any order', () => {
  const a = '[{"id":1,"v":1},{"id":2,"v":2}]', b = '[{"id":2,"v":2},{"id":1,"v":9}]';
  assert.equal(changes(a, b).length, 4);
  assert.deepEqual(changes(a, b, { arrayKey: 'id' }), ['changed $[0].v']);
  assert.deepEqual(changes('[1,2,3]', '[3,1,2]', { arrayOrder: true }), []);
  assert.deepEqual(changes('{"a":1,"b":2}', '{"b":2,"a":1}'), []);
  assert.deepEqual(changes('{"a":1,"b":2}', '{"b":2,"a":1}', { keyOrder: false }), ['changed $']);
});
test('ignores what the user asks to ignore', () => {
  assert.deepEqual(changes('{"created_at":"2026-01-01","request_id":"a","x":"A b"}', '{"created_at":"2026-01-02","request_id":"b","x":"ab"}', { times: true, ids: true, ignoreCase: true, ignoreSpace: true }), []);
  assert.deepEqual(changes('{"d":[{"p":1},{"p":2}]}', '{"d":[{"p":3},{"p":4}]}', { paths: ['$.d[*].p'] }), []);
  assert.deepEqual(changes('{"d":{"p":1},"q":{"p":1}}', '{"d":{"p":2},"q":{"p":2}}', { paths: ['..p'] }), []);
});
test('line comparison keeps every line of both texts', () => {
  const pick = () => 'abcde'[Math.floor(Math.random() * 5)];
  for (let i = 0; i < 300; i++) {
    const a = Array.from({ length: Math.random() * 12 | 0 }, pick), b = Array.from({ length: Math.random() * 12 | 0 }, pick), rows = diffLines(a.join('\n'), b.join('\n'));
    assert.equal(rows.filter((r) => r.a !== undefined).map((r) => r.a).join('\n'), a.join('\n'));
    assert.equal(rows.filter((r) => r.b !== undefined).map((r) => r.b).join('\n'), b.join('\n'));
    assert.ok(rows.every((r) => r.kind || r.a === r.b));
  }
  assert.equal(diffLines('a\nb\nc\nd', 'a\nc\nd').filter((r) => r.kind).length, 1);
  assert.equal(diffBody('{"a":1}', 'not json').json, false);
});
const call = (id, startedAt, more = {}) => ({ id, kind: 'http', method: 'GET', url: 'https://api.test/v1/items?b=2&a=1', startedAt, duration: 50, status: 200, size: 100, requestSize: 10, ...more });
test('compares whole requests and exports the result', () => {
  const side = (url, headers, text) => ({ ...call('x', 1), url, statusText: 'OK', type: 'application/json', phases: { wait: 5 }, request: { headers: { cookie: 'a=1; b=2', Accept: 'x', date: 'now' } }, response: { headers, text } });
  const a = side('https://api.test/a?x=1&y=1', { 'set-cookie': ['s=1'], etag: '1' }, '{"v":1}'), b = side('https://api.test/a?x=2', { etag: '2', new: '1' }, '{"v":"1|2"}');
  const sections = compareRequests(a, b), found = changesOf(sections).map((c) => `${c.section}/${c.field}/${c.kind}`);
  for (const wanted of ['Query parameters/x/changed', 'Query parameters/y/removed', 'Response headers/new/added', 'Response cookies/s/removed', 'Response body/$.v/type']) assert.ok(found.includes(wanted), wanted);
  assert.match(diffMarkdown(a, b, sections), /\| `\$\.v` \| type \| `1` \| `1\\\|2` \|/);
});

const index = (list, settings) => { const d = new DuplicateIndex(settings); list.forEach((e) => d.update(e)); return d; };
const kinds = (list, settings) => index(list, settings).groups().map((g) => `${g.kind} ${g.count}`);
test('tells the kinds of repeated requests apart', () => {
  assert.deepEqual(kinds([call('1', 0), call('2', 1000, { url: 'https://api.test/v1/items?a=1&b=2&_=99' })]), ['exact 2']);
  assert.deepEqual(kinds([call('1', 0), call('2', 10)]), ['concurrent 2']);
  assert.deepEqual(kinds([call('1', 0, { status: 500 }), call('2', 1000)]), ['retry 2']);
  assert.deepEqual(kinds([0, 500, 1000].map((t) => call(`${t}`, t, { status: 503 }))), ['failing 3']);
  assert.deepEqual(kinds([call('1', 0, { aborted: true, status: undefined }), call('2', 100)]), ['cancelled 2']);
  assert.deepEqual(kinds([0, 5000, 10_050, 15_000, 20_010].map((t) => call(`${t}`, t))), ['polling 5']);
  assert.deepEqual(kinds([call('1', 0), call('2', 100, { fp: 'other' })]), ['similar 2']);
  assert.deepEqual(kinds([call('1', 0), call('2', 9000)]), []);
  assert.deepEqual(kinds([call('1', 0), call('2', 9000)], { window: 10_000 }), ['exact 2']);
});
test('keeps devices and apps apart, unless told otherwise', () => {
  const list = [call('1', 0, { source: { device: 'A' } }), call('2', 100, { source: { device: 'B' } })];
  assert.deepEqual(kinds(list), []);
  assert.deepEqual(kinds(list, { perSource: false }), ['exact 2']);
});
test('updates and removes repeated requests one at a time', () => {
  const d = index([call('1', 0), call('2', 100), call('3', 200)]);
  assert.equal(d.of('2').count, 3);
  assert.equal(d.groups()[0].avoidable, 220);
  d.remove('3');
  assert.equal(d.of('2').count, 2);
  assert.equal(d.of('3'), undefined);
  d.update(call('1', 0, { status: 500 }));
  assert.equal(d.of('1').kind, 'retry');
  d.remove('1');
  assert.equal(d.of('2'), undefined);
  assert.equal(normalizeUrl('https://a.test/x/?b=1&a=2'), 'https://a.test/x?a=2&b=1');
});
test('100,000 requests are grouped without comparing them all', () => {
  const d = new DuplicateIndex(), start = performance.now();
  for (let i = 0; i < 100_000; i++) d.update(call(`${i}`, i * 40, { url: `https://api.test/${i % 5000}` }));
  d.groups();
  assert.ok(performance.now() - start < 8000, `${performance.now() - start} ms`);
});

test('statistics come from the requests, and unknown ones stay unknown', () => {
  const list = [...Array.from({ length: 10 }, (_, i) => call(`${i}`, i * 1000, { duration: (i + 1) * 10 })), call('f', 10_000, { status: 500, duration: 200 }), call('p', 11_000, { status: undefined, duration: undefined }), call('c', 11_000, { aborted: true, status: undefined, error: 'x' })], s = summarize(list, new Set(['1']));
  assert.deepEqual([s.total, s.ok, s.failed, s.pending, s.cancelled, s.duplicates], [13, 10, 1, 1, 1, 1]);
  assert.deepEqual([s.p50, s.p90, s.p95], [60, 100, 200]);
  assert.equal(summarize([]).average, undefined);
  assert.equal(summarize([]).errorRate, undefined);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(series(list).bins.reduce((n, b) => n + b.total, 0), 13);
  assert.equal(compareSummaries(s, { ...s, total: 26 })[0].ratio, 1);
});
test('groups endpoints by path, with only certain IDs replaced', () => {
  const at = (path, more) => call(path, 1, { url: `https://api.test${path}`, ...more }), found = endpoints([at('/users/12/a?x=1'), at('/users/34/a'), at('/users/me/a')]);
  assert.deepEqual(found.map((e) => `${e.path} ${e.count}`), ['/users/{id}/a 2', '/users/me/a 1']);
  assert.equal(templateOf('/coin/btc', ['/coin/{symbol}']), '/coin/{symbol}');
  assert.equal(templateOf('/a/5/b/550e8400-e29b-41d4-a716-446655440000'), '/a/{id}/b/{id2}');
  assert.deepEqual(pathParameters('/users/{id}/a', '/users/12/a'), { id: '12' });
});

test('learns shapes and rates their changes by the evidence', () => {
  const many = (o, n = 5) => learn(Array.from({ length: n }, (_, i) => [JSON.stringify(o), i + 1])), levels = (a, b, o) => diffShapes(a, b, o).map((c) => `${c.kind} ${c.path} ${c.level}`);
  assert.deepEqual(levels(many({ balance: '1.5', user_id: 1 }), many({ balance: 1.5 })), ['Changed type $.balance Potentially breaking', 'Removed field $.user_id Potentially breaking']);
  assert.deepEqual(levels(many({ a: 1, b: 2 }), many({ a: 1 }, 1)), ['Removed field $.b Warning']);
  assert.deepEqual(levels(many({ a: 1 }), many({ a: null, n: 1 }), { contract: true }), ['Now nullable $.a Confirmed breaking', 'Added field $.n Informational']);
  assert.deepEqual(levels(many({ d: [{ x: 1 }] }), many({ d: [{ x: 'a' }] }), { ignore: ['$.d[*].x'] }), []);
  assert.deepEqual(levels(many({ d: [{ x: 1 }] }), many({ d: [{ x: 'a' }] })), ['Changed type $.d[*].x Potentially breaking']);
  const schema = toJsonSchema(learn(['{"id":1,"p":"2026-01-01","n":null}', '{"id":2.5}']));
  assert.equal(schema.properties.id.type, 'number');
  assert.deepEqual(schema.required, ['id']);
  assert.equal(schema.properties.p.format, 'date');
});

test('redacts copies in headers, URLs, JSON, forms and plain text', () => {
  const r = createRedactor();
  assert.equal(r.header('Authorization', 'Bearer abcdefghijk'), 'Bearer ••••••');
  assert.equal(r.header('Cookie', 'sid=1; theme=dark'), 'sid=••••••; theme=••••••');
  assert.equal(r.header('Accept', 'text/html'), 'text/html');
  assert.equal(r.url('https://a.test/x?token=abc&page=2'), 'https://a.test/x?token=••••••&page=2');
  const out = JSON.parse(r.text('{"password":"p","amount":12345678901234567890,"user":{"email":"a@b.co","mobile":"09123456789","name":"علی"},"card":"6037991234567893","ok":true}'));
  assert.deepEqual([out.password, out.user.email, out.user.mobile, out.user.name, out.ok], ['••••••', '••••••', '••••••', 'علی', true]);
  assert.match(r.text('{"amount":12345678901234567890,"p":1.10}'), /12345678901234567890,"p":1\.10/);
  assert.equal(r.text('grant=x&password=secret'), 'grant=x&password=••••••');
  assert.equal(r.text('login failed token=abc123 for a@b.co'), 'login failed token=•••••• for ••••••');
  assert.equal(r.text('4111 1111 1111 1111 and 4111 1111 1111 1112'), '•••••• and 4111 1111 1111 1112');
  const source = { url: 'https://a.test', request: { headers: { cookie: 'a=1' }, raw: [['cookie', 'a=1']], text: '{"otp":"1"}' } }, safe = r.entry(source);
  assert.equal(source.request.headers.cookie, 'a=1');
  assert.ok(!JSON.stringify(safe).includes('a=1'));
});
test('redaction can be extended and narrowed', () => {
  const r = createRedactor({ kinds: ['auth'], headers: ['X-User'], paths: ['$.data[*].name'], style: 'partial' }, ['s3cr3t-value']);
  assert.equal(r.text('{"data":[{"name":"abcdefghij"}],"email":"a@b.co"}'), '{"data":[{"name":"ab••••••ij"}],"email":"a@b.co"}');
  assert.equal(r.header('x-user', 'abc'), '••••••');
  assert.equal(r.text('has s3cr3t-value inside'), 'has •••••• inside');
});

test('puts traffic in a tree of domains and finds the same requests again', async () => {
  const { buildTree, domainOf, inPlace, renameTag } = await import('../public/tree.js');
  assert.deepEqual(['a.b.example.com', 'shop.example.co.uk', 'example.com', '10.0.0.1:80', 'localhost:3000', 'x.y.co'].map(domainOf), ['example.com', 'example.co.uk', 'example.com', '10.0.0.1', 'localhost', 'y.co']);
  const list = [['api.x.com', '/api/v3/user/1?a=1'], ['api.x.com', '/api/v3/user/2', true], ['api.x.com', '/api/v30'], ['x.com', '/'], ['cdn.x.com', '/a.png'], ['', 'bad']].map(([host, path, failed]) => ({ host, path, failed }));
  const [x] = buildTree(list), api = x.children.find((c) => c.name === 'api.x.com');
  assert.deepEqual([x.name, x.count, x.failed, api.count, api.children[0].children.map((c) => [c.name, c.count])], ['x.com', 5, 1, 3, [['/v3', 2], ['/v30', 1]]]);
  const check = (nodes) => { for (const n of nodes) { assert.equal(list.filter(inPlace(n.place)).length, n.count, n.name); check(n.children); } };
  check([x]);
  const notes = { 1: { tags: ['bug', 'old'] }, 2: { tags: ['old'] }, 3: { text: 'keep', tags: ['old'] }, 4: { text: 'other' } };
  assert.deepEqual(renameTag(notes, 'old', 'bug'), { 1: { tags: ['bug'] }, 2: { tags: ['bug'] }, 3: { text: 'keep', tags: ['bug'] }, 4: { text: 'other' } });
  assert.deepEqual(Object.keys(renameTag(notes, 'old')), ['1', '3', '4']);
});

test('packs a report as a ZIP, and its HAR follows what the report may show', async () => {
  const { checkReports, crc32, fillIn, trimHar, zip } = await import('../public/bundle.js'), { inflateRawSync } = await import('node:zlib');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const files = [{ name: 'report.md', data: 'سلام '.repeat(500) }, { name: 'عکس.png', data: new Uint8Array([1, 2, 3]) }, { name: 'empty.txt', data: '' }], packed = Buffer.from(await (await zip(files)).arrayBuffer());
  const end = packed.length - 22, seen = [];
  assert.equal(packed.readUInt32LE(end), 0x06054b50);
  for (let at = packed.readUInt32LE(end + 16); at < end;) {
    const size = packed.readUInt32LE(at + 20), n = packed.readUInt16LE(at + 28), local = packed.readUInt32LE(at + 42), data = inflateRawSync(packed.subarray(local + 30 + n, local + 30 + n + size));
    assert.deepEqual([packed.readUInt32LE(local), crc32(data), data.length], [0x04034b50, packed.readUInt32LE(at + 16), packed.readUInt32LE(at + 24)]);
    seen.push({ name: packed.toString('utf8', at + 46, at + 46 + n), data });
    at += 46 + n;
  }
  assert.deepEqual(seen.map((f) => [f.name, f.data.equals(Buffer.from(files.find((x) => x.name === f.name).data))]), files.map((f) => [f.name, true]));

  const har = { log: { version: '1.2', entries: [{ timings: { wait: 5 }, request: { method: 'POST', url: 'https://a.test/x?token=abc123secret', headers: [{ name: 'Authorization', value: 'Bearer abc123secret' }], queryString: [{ name: 'token', value: 'abc123secret' }], postData: { mimeType: 'application/json', text: '{"password":"abc123secret","n":1}' } }, response: { status: 200, headers: [{ name: 'Set-Cookie', value: 'sid=abc123secret' }], redirectURL: '', content: { size: 9, text: 'YWJjMTIzc2VjcmV0', encoding: 'base64' } } }] } };
  const all = ['timing', 'requestHeaders', 'requestBody', 'responseHeaders', 'responseBody'], safe = trimHar(har, { sections: all, redactor: createRedactor() }), text = JSON.stringify(safe);
  assert.ok(!text.includes('abc123secret') && !text.includes('YWJj') && text.includes('Authorization') && /\\"n\\": ?1/.test(text), text);
  assert.deepEqual(trimHar(har, { sections: all }), har);
  const [bare] = trimHar(har, { sections: [] }).log.entries;
  assert.deepEqual([bare.request.headers, bare.request.postData, bare.response.headers, bare.response.content.text, bare.timings.wait], [[], undefined, [], undefined, -1]);
  assert.equal(fillIn('{{method}} {{ path }} took {{duration}}, {{other}} {{device}}', { method: 'GET', path: '/a' }), 'GET /a took N/A, {{other}} N/A');
  assert.deepEqual(checkReports({ templates: { Mine: { title: 'T', evil: 1 } } }).templates.Mine, { title: 'T', severity: '', description: '', steps: '', expected: '', actual: '', notes: '' });
  assert.throws(() => checkReports({ templates: { ' ': {} } }), /name/);
});

test('tells an endpoint that changed, matches all its addresses, and knows the tools of an app', async () => {
  const { diffEndpoint, learn, patternOf } = await import('../public/schema.js'), { isService } = await import('../public/services.js'), { compilePattern } = await import('../src/rules.js');
  const shape = (...texts) => ({ request: learn([]), responses: { 200: learn(texts) } }), one = '{"id":1,"price":"1.5","side":"buy"}';
  const found = diffEndpoint(shape(one, one, one), shape('{"id":1,"price":2}', '{"id":1,"price":2}', '{"id":1,"price":2}'));
  assert.deepEqual(found.map((c) => [c.where, c.kind, c.path, c.level]).sort(), [['Response 200', 'Changed type', '$.price', 'Potentially breaking'], ['Response 200', 'Removed field', '$.side', 'Potentially breaking']]);
  assert.deepEqual(diffEndpoint(shape(one), { request: learn([]), responses: { 500: learn(['{"error":1}']) } }), []);
  const match = compilePattern(patternOf('api.x.com:8080', '/v1/coins/{id}/a.b'));
  assert.deepEqual(['https://api.x.com:8080/v1/coins/BTC/a.b', 'http://api.x.com:8080/v1/coins/7/a.b?q=1', 'https://api.x.com:8080/v1/coins/7/8/a.b', 'https://api.x.com:8080/v1/coins/7/aXb', 'https://api.x.com:8080/v1/coins/7/a.b/c', 'https://apiXx.com:8080/v1/coins/7/a.b'].map(match), [true, true, false, false, false, false]);
  assert.deepEqual(['sentry-office.bit.exchange', 'webengage-widgets.bit.exchange', 'firebase-settings.crashlytics.com', 'fcmregistrations.googleapis.com', 'connectivitycheck.gstatic.com', 'android-safebrowsing.google.com', 'o1.ingest.sentry.io:443'].map(isService), Array(7).fill(true));
  assert.deepEqual(['api.shop.com', 'assets-pre.app.com', 'sentryx.com', 'google.com', 'localhost:3000'].map(isService), Array(5).fill(false));
});
