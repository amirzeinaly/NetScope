import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCollection, differences, itemsFor, matchCollection, readCollection } from '../public/collection.js';
import { postman } from '../public/codegen.js';
import { shapesOf } from '../src/shapes.js';

const SECRET = 'topsecret-value';
const file = {
  info: { name: 'Lite' }, variable: [{ key: 'otc', value: 'https://otc.test/api/v1/' }], auth: { type: 'bearer', bearer: [{ key: 'token', value: SECRET }] },
  item: [{ name: 'Tickets', item: [
    { name: 'List', request: { method: 'GET', header: [{ key: 'Authorization', value: SECRET }], url: { raw: '{{base_url}}/ticket?page=1', query: [{ key: 'page', value: '1' }, { key: 'per_page', value: SECRET }, { key: 'sort', value: 'x', disabled: true }] } }, response: [{ code: 200, body: `{"data":{"list":[{"id":"1","created_at":"${SECRET}"}]}}` }] },
    { name: 'Order', request: { method: 'GET', url: '{{base_url}}/tickets/order' } },
    { name: 'Show', request: { method: 'GET', url: '{{base_url}}/tickets/:id' } },
    { name: 'Store', request: { method: 'POST', url: '{{base_url}}/ticket', body: { mode: 'formdata', formdata: [{ key: 'title', value: SECRET }, { key: 'priority', value: '1' }, { key: 'image', type: 'file', src: SECRET }] } } },
  ] }, { name: 'Buy', request: { method: 'POST', url: '{{otc}}buy', body: { mode: 'raw', raw: `{ // the coin\n "coin": "${SECRET}", "amount": {{amount}}, "note": "http://x" }` } } }],
};
const at = (method, host, path) => ({ method, host, path });
const call = (method, url, { source, headers = {}, body, answer = '{}' } = {}) => ({ url, method, status: 200, startedAt: 1, source: source && { app: source }, request: { headers, body: body && Buffer.from(body), size: body?.length ?? 0 }, response: { headers: { 'content-type': 'application/json' }, body: Buffer.from(answer) } });
const seen = (calls) => shapesOf(calls.map((_, i) => i), async (i) => calls[i]);
const find = (c, name) => c.items.find((i) => i.name.endsWith(name)), brief = (d) => d.map((x) => `${x.from}|${x.where}|${x.path}|${x.kind}|${x.level}`);

test('keeps names and types of a collection, and no value', () => {
  const c = readCollection(file);
  assert.ok(!JSON.stringify(c).includes(SECRET));
  assert.deepEqual(checkCollection(c), c);
  assert.ok(!JSON.stringify(checkCollection({ ...c, auth: SECRET, items: [{ ...c.items[0], header: SECRET, body: { kind: 'json', shape: { count: 1, types: { string: 1 }, examples: [SECRET] } } }] })).includes(SECRET));
  assert.deepEqual(find(c, 'List').query, [{ name: 'page', optional: false }, { name: 'per_page', optional: false }, { name: 'sort', optional: true }]);
  assert.deepEqual([find(c, 'Buy').host, find(c, 'Buy').path, find(c, 'List').base, find(c, 'Show').path], ['otc.test', '/api/v1/buy', '{{base_url}}', '/tickets/{id}']);
  assert.deepEqual(find(c, 'Buy').body.shape.props.amount.types, { null: 1 });
  for (const bad of [{}, null, { requests: [] }, { item: [] }]) assert.throws(() => readCollection(bad), /collection/i);
});
test('finds the request of an endpoint without knowing the host', () => {
  const c = readCollection(file), name = (e) => itemsFor(c, e).map((i) => i.name);
  assert.deepEqual(name(at('GET', 'api.test', '/api/v3/tickets/order')), ['Tickets / Order']);
  assert.deepEqual(name(at('GET', 'api.test', '/api/v3/tickets/{id}')), ['Tickets / Show']);
  assert.deepEqual(name(at('POST', 'stage.test', '/api/v1/buy')), ['Buy']);
  assert.deepEqual(name(at('POST', 'stage.test', '/other/api/v1/buy')), []);
  const all = matchCollection(c, [at('GET', 'api.test', '/api/v3/ticket')]);
  assert.deepEqual(all.filter((x) => x.matches.length).map((x) => x.item.name), ['Tickets / List']);
  const twice = readCollection({ item: [{ name: 'A', request: '{{a}}/x' }, { name: 'B', request: '{{b}}/x' }] });
  assert.ok(matchCollection(twice, [at('GET', 'h', '/x')]).every((x) => x.matches[0].ambiguous));
});
test('a website sending a parameter does not hide that the app leaves it out', async () => {
  const d = brief(differences(find(readCollection(file), 'List'), await seen([
    call('GET', 'https://api.test/ticket?page=1', { source: 'App', answer: '{"data":{"list":[{"id":"1","createdAt":"x"}]}}' }),
    call('GET', 'https://api.test/ticket?page=1&per_page=5&extra=1', { source: 'Web', answer: '{"data":{"list":[]}}' }),
  ])));
  assert.deepEqual(d.sort(), ['App|Query|per_page|Not sent|Warning', 'App|Query|sort|Not sent|Informational', 'Server|Response 200|$.data.list[*].createdAt|Not in the collection|Informational', 'Server|Response 200|$.data.list[*].created_at|Not answered|Warning', 'Web|Query|extra|Not in the collection|Informational', 'Web|Query|sort|Not sent|Informational']);
});
test('reads form fields next to a binary upload, quoted or not', async () => {
  const body = Buffer.concat([Buffer.from('--b\r\nContent-Disposition: form-data; name=title\r\n\r\nx\r\n--b\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\n\r\n'), Buffer.from([0xff, 0xd8, 0xff, 0x00]), Buffer.from('\r\n--b--\r\n')]);
  const store = find(readCollection(file), 'Store'), url = 'https://api.test/ticket';
  assert.deepEqual(brief(differences(store, await seen([call('POST', url, { headers: { 'content-type': 'multipart/form-data; boundary=b' }, body })]))), ['This computer|Form|priority|Not sent|Warning']);
  assert.deepEqual(brief(differences(store, await seen([call('POST', url)]))), ['This computer|Body|$|Not sent|Warning']);
  const lost = call('POST', url); lost.request.size = 9;
  assert.deepEqual(brief(differences(store, await seen([lost]))), ['This computer|Body|$|Not compared|Informational']);
});
test('compares JSON bodies, and claims no type for a variable', async () => {
  const buy = find(readCollection(file), 'Buy'), url = 'https://otc.test/api/v1/buy';
  assert.deepEqual(brief(differences(buy, await seen([call('POST', url, { body: '{"coin":1,"amount":"5"}' })]))).sort(), ['This computer|Body|$.coin|Different type|Warning', 'This computer|Body|$.note|Not sent|Warning']);
});
test('reads what NetScope itself exports', () => {
  const c = readCollection(postman([{ method: 'POST', url: 'https://api.test/users/5?a=1', request: { headers: {}, text: '{"x":1}' } }]));
  assert.deepEqual([c.items[0].host, c.items[0].path, c.items[0].query[0].name, c.items[0].body.kind], ['api.test', '/users/{id}', 'a', 'json']);
});
