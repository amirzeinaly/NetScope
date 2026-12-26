// Reads Protocol Buffers and gRPC bodies with the .proto files of the workspace. Without a known type the fields are
// shown by number, which is all that the bytes themselves say.
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import protobuf from 'protobufjs';
import { isGrpc, isProtobuf, protobufKey } from '../public/protocols.js';

const MAX_FILES = 300, MAX_CHARS = 5_000_000, MAX_MESSAGES = 200, MAX_DEPTH = 40, MAX_UNPACKED = 50 * 1024 * 1024;
const COMPRESSED = 1, WEB_TRAILERS = 0x80, FRAME_HEAD = 5;
const STATUS = ['OK', 'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ALREADY_EXISTS', 'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION', 'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL', 'UNAVAILABLE', 'DATA_LOSS', 'UNAUTHENTICATED'];
const UNPACK = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync };
const PLAIN = { longs: String, enums: String, bytes: String, json: true };

/* The .proto files */
function parse({ name, text }, root) {
  try { return protobuf.parse(text, root, { keepCase: true }); } catch (e) { throw new Error(`${name}: ${e.message}`); }
}
export function checkProtobuf(value) {
  if (!Array.isArray(value?.files) || value.files.length > MAX_FILES) throw new Error(`Add at most ${MAX_FILES} .proto files`);
  const files = value.files.map((f) => ({ name: String(f?.name ?? '').slice(0, 300), text: String(f?.text ?? '') }));
  if (files.some((f) => !f.name)) throw new Error('A .proto file has no name');
  if (files.reduce((n, f) => n + f.text.length, 0) > MAX_CHARS) throw new Error('The .proto files are larger than 5 MB together');
  // All of them share one root, so a type that two files define is found here as well.
  const root = new protobuf.Root();
  for (const f of files) parse(f, root);
  const types = Object.fromEntries(Object.entries(value.types ?? {}).filter(([, t]) => typeof t === 'string' && t).map(([k, t]) => [k, t.slice(0, 500)]));
  return { files, types };
}

let built;
function schemaOf(files = []) {
  if (built?.files === files) return built;
  const root = new protobuf.Root(), types = [];
  let problem;
  for (const f of files) {
    const { imports = [], weakImports = [] } = parse(f, root);
    for (const name of [...imports, ...weakImports]) { const common = protobuf.common.get(name); if (common) root.addJSON(common.nested); }
  }
  try { root.resolveAll(); } catch (e) { problem = `A type is missing: ${e.message}. Add the file that defines it.`; }
  const walk = (at) => { for (const item of at.nestedArray ?? []) { if (item instanceof protobuf.Type && !item.group) types.push(item.fullName.slice(1)); walk(item); } };
  walk(root);
  return built = { files, root, types: types.sort(), problem };
}
const find = (look) => { try { return look(); } catch { return undefined; } };

/* Bytes without a type */
function readable(bytes) {
  try { const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); return /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ? undefined : text; } catch { return undefined; }
}
const whole = (big) => big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : String(big);
export function readFields(bytes, depth = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map();
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (at >= bytes.length) throw new Error('The message ends in the middle of a field');
      const b = bytes[at++];
      value |= BigInt(b & 127) << shift;
      if (b < 128) return value;
    }
    throw new Error('Invalid number');
  };
  const skip = (n) => { const from = at; at += n; if (at > bytes.length) throw new Error('The message ends in the middle of a field'); return from; };
  while (at < bytes.length) {
    const tag = varint(), field = tag >> 3n, kind = Number(tag & 7n);
    if (!field) throw new Error('This is not a Protobuf message');
    let value;
    if (kind === 0) value = whole(varint());
    else if (kind === 1) { const from = skip(8); value = { fixed64: whole(view.getBigUint64(from, true)), double: String(view.getFloat64(from, true)) }; }
    else if (kind === 5) { const from = skip(4); value = { fixed32: view.getUint32(from, true), float: String(view.getFloat32(from, true)) }; }
    else if (kind === 2) {
      const size = Number(varint()), from = skip(size), part = bytes.subarray(from, at);
      value = readable(part) ?? (depth < MAX_DEPTH ? find(() => readFields(part, depth + 1)) : undefined) ?? { bytes: Buffer.from(part).toString('base64') };
    } else throw new Error('This is not a Protobuf message');
    const name = String(field);
    if (out.has(name)) out.get(name).push(value); else out.set(name, [value]);
  }
  return Object.fromEntries([...out].map(([name, all]) => [name, all.length > 1 ? all : all[0]]));
}

/* gRPC */
export function readFrames(body, encoding = '') {
  const frames = [];
  let at = 0;
  while (at < body.length) {
    if (at + FRAME_HEAD > body.length) { frames.push({ bytes: body.subarray(at), problem: 'The stream ended inside this message' }); break; }
    const flags = body[at], size = body.readUInt32BE(at + 1), bytes = body.subarray(at + FRAME_HEAD, at + FRAME_HEAD + size);
    at += FRAME_HEAD + size;
    const frame = { bytes, trailers: (flags & WEB_TRAILERS) > 0 };
    if (bytes.length < size) frame.problem = 'The stream ended inside this message';
    else if (flags & COMPRESSED) {
      const unpack = Object.hasOwn(UNPACK, encoding) ? UNPACK[encoding] : undefined;
      if (!unpack) frame.problem = `This message is compressed with ${encoding || 'an unknown method'}, which can't be read`;
      else try { frame.bytes = unpack(bytes, { maxOutputLength: MAX_UNPACKED }); } catch (e) { frame.problem = `Could not decompress this message: ${e.message}`; }
    }
    frames.push(frame);
  }
  return frames;
}
const first = (v) => String([v ?? ''].flat()[0]);
const typeOf = (msg) => first(msg?.headers?.['content-type']);
const webTrailers = (bytes) => Object.fromEntries(Buffer.from(bytes).toString().split('\r\n').filter(Boolean).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; }));
// The status is in the trailers, or in the headers when the server answered without a message.
export function grpcStatus(response, more = {}) {
  const all = { ...response?.headers, ...response?.trailers, ...more }, code = all['grpc-status'];
  if (code === undefined) return undefined;
  const text = first(all['grpc-message']);
  return { code: Number(first(code)), name: STATUS[Number(first(code))] ?? 'Unknown code', message: find(() => decodeURIComponent(text)) ?? text };
}

// `body(part)` gives the bytes, or undefined when they were not kept.
export function describeProtobuf({ method, url, request, response }, body, { files, types = {} } = {}) {
  const schema = schemaOf(files), grpc = isGrpc(typeOf(request)) || isGrpc(typeOf(response)), path = URL.parse(url)?.pathname ?? '';
  const [service, call] = path.split('/').slice(-2), rpc = grpc ? find(() => schema.root.lookupService(service))?.methods[call] : undefined;
  let extra;
  const read = (msg, part) => {
    if (!msg) return undefined;
    const key = protobufKey(method, url, part), announced = /(?:messagetype|proto)="?([\w.]+)/i.exec(typeOf(msg))?.[1];
    const type = types[key] || (part === 'request' ? rpc?.requestType : rpc?.responseType) || announced || '', kind = type && find(() => (rpc && !types[key] ? rpc.parent : schema.root).lookupType(type));
    const out = { key, type: kind ? kind.fullName.slice(1) : type, known: !!kind, chosen: !!types[key] };
    let bytes = body(part);
    if (!bytes) return { ...out, messages: [], unavailable: msg.size > 0 };
    if (/grpc-web-text/.test(typeOf(msg))) bytes = Buffer.concat((bytes.toString('latin1').match(/[^=]+=*/g) ?? []).map((chunk) => Buffer.from(chunk, 'base64')));
    // A proxy or load balancer answers a gRPC call with an ordinary page when it fails.
    let frames = grpc && !isProtobuf(typeOf(msg)) ? [] : grpc ? readFrames(bytes, first(msg.headers['grpc-encoding'])) : bytes.length ? [{ bytes }] : [];
    for (const f of frames) if (f.trailers && !f.problem) extra = { ...extra, ...webTrailers(f.bytes) };
    frames = frames.filter((f) => !f.trailers);
    const messages = frames.slice(0, MAX_MESSAGES).map(({ bytes: data, problem }) => {
      const message = { size: data.length, problem };
      if (problem) return message;
      if (kind) try { return { ...message, json: JSON.stringify(kind.toObject(kind.decode(data), PLAIN), null, 2) }; } catch (e) { message.problem = `Does not match ${out.type}: ${e.message}`; }
      try { return { ...message, raw: true, json: JSON.stringify(readFields(data), null, 2) }; } catch (e) { return { ...message, problem: message.problem ?? e.message }; }
    });
    return { ...out, messages, total: frames.length };
  };
  const parts = { request: read(request, 'request'), response: read(response, 'response') };
  return { ...parts, grpc: grpc ? { service, method: call, known: !!rpc, streams: [rpc?.requestStream && 'client', rpc?.responseStream && 'server'].filter(Boolean), status: grpcStatus(response, extra) } : undefined, types: schema.types, problem: schema.problem };
}
