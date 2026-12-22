import assert from 'node:assert/strict';
import test from 'node:test';
import { formatGraphQl, graphQl, messageRate, parseEvents, readMessage } from '../public/protocols.js';

const post = (body, answer) => ({ method: 'POST', url: 'https://a.test/graphql', request: { headers: { 'content-type': 'application/json' }, text: JSON.stringify(body) }, response: { text: JSON.stringify(answer) } });
test('recognises GraphQL, batches and errors, and nothing else', () => {
  const [op] = graphQl(post({ query: '# note\nmutation Buy($a: Int) { buy(a: $a) { id } }', variables: { a: 1 } }, { data: { buy: null }, errors: [{ message: 'No' }] }));
  assert.deepEqual([op.kind, op.name, op.errors[0].message], ['mutation', 'Buy', 'No']);
  assert.deepEqual(graphQl(post([{ query: '{ a }' }, { query: 'subscription S { b }' }], [{ data: { a: 1 } }, {}])).map((o) => `${o.kind} ${o.name}`), ['query Unnamed', 'subscription S']);
  assert.equal(graphQl({ ...post({}, {}), method: 'GET', url: 'https://a.test/g?query=query%20Q%7Ba%7D' })[0].name, 'Q');
  assert.equal(graphQl({ ...post({ query: 'bitcoin price' }, {}), url: 'https://a.test/search' }), undefined);
});
test('formats a query without changing what it says', () => {
  const source = 'query Q($a:Int=1){user(id:$a,name:"a { b"){id name friends{id}...on X{y}}}', out = formatGraphQl(source);
  assert.equal(out, 'query Q($a:Int=1) {\n  user(id:$a,name:"a { b") {\n    id\n    name\n    friends {\n      id\n    }\n    ...on X {\n      y\n    }\n  }\n}');
  assert.equal(formatGraphQl(out), out);
});
test('reads server-sent events by the standard', () => {
  assert.deepEqual(parseEvents(': hi\nevent: price\nid: 7\ndata: {"a":1}\ndata: b\n\ndata:x\nretry: 500\n\nevent: last\n').map((e) => [e.event, e.id, e.data, e.retry]), [['price', '7', '{"a":1}\nb', undefined], ['message', '7', 'x', 500]]);
});
test('finds channel, event and symbol only where the message names them', () => {
  assert.deepEqual(readMessage('{"channel":"trades","data":{"symbol":"BTCUSDT","p":"1"}}'), { channel: 'trades', event: undefined, symbol: 'BTCUSDT', json: true });
  assert.deepEqual(readMessage('42["price",{"symbol":"ETH"}]'), { event: 'price', channel: undefined, symbol: 'ETH', json: true });
  assert.deepEqual(readMessage('ping'), {});
  assert.deepEqual(messageRate([{ at: 1000 }, { at: 1500 }, { at: 3000 }]).map((b) => b.count), [2, 0, 1]);
});
