import assert from 'node:assert/strict';

import http2 from 'node:http2';
import net from 'node:net';
import test from 'node:test';
import tls from 'node:tls';
import { gzipSync } from 'node:zlib';
import { generateCACertificate } from 'mockttp';
import protobuf from 'protobufjs';
import { createProxy } from '../src/proxy.js';
import { checkProtobuf, describeProtobuf, readFields } from '../src/protobuf.js';

const FILES = [
  { name: 'shop.proto', text: 'syntax = "proto3"; package shop; import "types.proto"; import "google/protobuf/timestamp.proto";\nmessage Ask { string id = 1; }\nmessage Order { int64 total = 1; types.State state = 2; repeated string tags = 3; map<string, int32> counts = 4; google.protobuf.Timestamp at = 5; bytes raw = 6; }\nservice Shop { rpc Get (Ask) returns (stream Order); }' },
  { name: 'types.proto', text: 'syntax = "proto3"; package types; enum State { NEW = 0; PAID = 1; }' },
];
const frame = (bytes, flags = 0) => { const head = Buffer.alloc(5); head[0] = flags; head.writeUInt32BE(bytes.length, 1); return Buffer.concat([head, bytes]); };
const docs = checkProtobuf({ files: FILES });
const root = new protobuf.Root();
for (const f of FILES) protobuf.parse(f.text, root, { keepCase: true });
root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
const order = (v) => { const t = root.lookupType('shop.Order'); return Buffer.from(t.encode(t.fromObject(v)).finish()); };
const ask = Buffer.from([10, 2, 65, 49]), url = 'https://a.test/shop.Shop/Get';
const look = (type, response, more = {}, saved = docs, address = url) => describeProtobuf({ method: 'POST', url: address, request: { headers: { 'content-type': type }, size: 1 }, response: { headers: { 'content-type': type }, size: 1, ...more } },
  (part) => part === 'request' ? (/grpc/.test(type) ? frame(ask) : ask) : response, saved);

test('reads gRPC messages with their .proto files, exact numbers included', () => {
  const one = order({ total: '9007199254740993', state: 'PAID', tags: ['a', 'b'], counts: { x: 2 } }), two = order({ total: 5 });
  const info = look('application/grpc', Buffer.concat([frame(one), frame(gzipSync(two), 1)]), { headers: { 'content-type': 'application/grpc', 'grpc-encoding': 'gzip' }, trailers: { 'grpc-status': '5', 'grpc-message': 'not%20here' } });
  assert.deepEqual([info.request.type, JSON.parse(info.request.messages[0].json)], ['shop.Ask', { id: 'A1' }]);
  assert.deepEqual(info.response.messages.map((m) => JSON.parse(m.json)), [{ total: '9007199254740993', state: 'PAID', tags: ['a', 'b'], counts: { x: 2 } }, { total: '5' }]);
  assert.deepEqual([info.grpc.status, info.grpc.streams, info.problem], [{ code: 5, name: 'NOT_FOUND', message: 'not here' }, ['server'], undefined]);
});

test('reads gRPC-Web, broken streams and unknown compression without failing', () => {
  const web = Buffer.concat([frame(order({ total: 7 })), frame(Buffer.from('grpc-status: 0\r\ngrpc-message: \r\n'), 0x80)]);
  const text = Buffer.from(web.subarray(0, 4).toString('base64') + web.subarray(4).toString('base64'));
  for (const [type, body] of [['application/grpc-web+proto', web], ['application/grpc-web-text', text]]) {
    const info = look(type, body);
    if (type.includes('text')) { assert.equal(info.response.messages.length, 1); assert.equal(info.grpc.status.name, 'OK'); continue; }
    assert.deepEqual([info.response.total, JSON.parse(info.response.messages[0].json), info.grpc.status.code], [1, { total: '7' }, 0]);
  }
  assert.match(look('application/grpc', frame(Buffer.from([1, 2, 3])).subarray(0, 6)).response.messages[0].problem, /ended inside/);
  assert.match(look('application/grpc', frame(Buffer.from([1]), 1), { headers: { 'content-type': 'application/grpc', 'grpc-encoding': 'zstd' } }).response.messages[0].problem, /zstd/);
});

test('uses the chosen type for plain Protobuf, and field numbers without one', () => {
  const body = order({ total: 3, tags: ['x', 'y'] }), type = 'application/x-protobuf', plain = 'https://a.test/v1/orders/12';
  const without = look(type, body, {}, undefined, plain);
  assert.deepEqual([without.response.known, JSON.parse(without.response.messages[0].json)], [false, { 1: 3, 3: ['x', 'y'] }]);
  const chosen = { ...docs, types: { [without.response.key]: 'shop.Order' } };
  assert.deepEqual(JSON.parse(look(type, body, {}, chosen, 'https://a.test/v1/orders/13').response.messages[0].json), { total: '3', tags: ['x', 'y'] });
  assert.match(look(type, Buffer.from([255]), {}, chosen, plain).response.messages[0].problem, /Does not match shop.Order/);
  assert.deepEqual(readFields(Buffer.from([10, 2, 8, 1])), { 1: { 1: 1 } });
  assert.throws(() => readFields(Buffer.from([10, 9, 8])), /middle of a field/);
});

test('refuses .proto files that are broken or clash, and names a missing import', () => {
  assert.throws(() => checkProtobuf({ files: [{ name: 'bad.proto', text: 'message {' }] }), /bad\.proto/);
  assert.throws(() => checkProtobuf({ files: [FILES[1], { ...FILES[1], name: 'copy.proto' }] }), /copy\.proto/);
  assert.throws(() => checkProtobuf({}), /\.proto files/);
  assert.match(look('application/grpc', frame(order({ total: 1 })), {}, checkProtobuf({ files: [FILES[0]] })).problem, /missing/);
});

test('captures a gRPC call over TLS, and passes its trailers on', async (t) => {
  const [ca, own] = [await generateCACertificate(), await generateCACertificate()];
  const { getCA } = await import('../node_modules/mockttp/dist/util/certificates.js');
  const { key, cert } = await (await getCA(own)).generateCertificate('localhost');
  const site = http2.createSecureServer({ key, cert });
  site.on('stream', (stream) => {
    stream.on('data', () => {}).on('end', () => stream.end(frame(order({ total: 5 }))));
    stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true });
    stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '7', 'grpc-message': 'no' }));
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  // Ports of its own: test files run at the same time, and two servers can end up on one port.
  const proxy = await createProxy({ ca, port: { startPort: 21000, endPort: 21999 }, upstreamCAs: [{ cert: own.cert }], sourceOf: () => undefined, onEvent: () => {} });
  const host = `localhost:${site.address().port}`, socket = net.connect(proxy.port, '127.0.0.1');
  t.after(async () => { socket.destroy(); site.close(); await proxy.stop(); });
  socket.write(`CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
  await new Promise((r) => socket.once('data', r));
  const client = http2.connect(`https://${host}`, { createConnection: () => tls.connect({ socket, servername: 'localhost', ca: ca.cert, ALPNProtocols: ['h2'] }) });
  const call = client.request({ ':method': 'POST', ':path': '/shop.Shop/Get', 'content-type': 'application/grpc', te: 'trailers' });
  const trailers = new Promise((r) => call.on('trailers', r));
  call.end(frame(ask));
  const body = Buffer.concat(await Array.fromAsync(call));
  assert.deepEqual([body, (await trailers)['grpc-status']], [frame(order({ total: 5 })), '7']);
  client.close();
  let entry;
  for (let i = 0; i < 40 && !entry?.status; i++) { await new Promise((r) => setTimeout(r, 25)); [entry] = proxy.list(); }
  assert.deepEqual([entry.protocol, entry.grpc], ['HTTP/2.0', { code: 7, name: 'PERMISSION_DENIED', message: 'no' }]);
  const info = describeProtobuf(proxy.detail(entry.id), (part) => proxy.body(entry.id, part), docs);
  assert.deepEqual([info.grpc.known, info.request.type, JSON.parse(info.response.messages[0].json)], [true, 'shop.Ask', { total: '5' }]);
});
