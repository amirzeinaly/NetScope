import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { getLocal } from 'mockttp';
import { fromHar, harChunks, toHar } from './har.js';
import { isDataRequest, phasesOf } from './describe.js';
import { checkNetwork, networkOptions } from './network.js';
import { compileRule, transform } from './rules.js';
import { applyRules, intercept, rulesFor } from './websocket.js';

const MAX_ENTRIES = 100_000;
const MAX_STORED_BYTES = 300 * 1024 * 1024;
const MAX_BODY_BYTES = 50 * 1024 * 1024;
// Larger texts are fetched on their own instead of inside the details.
const INLINE_BYTES = 1024 * 1024;
const SEARCH_SLICE = 4 * 1024 * 1024;
const MAX_WS_MESSAGES = 500;
const SEND_TIMEOUT = 120_000;
const DECODERS = { gzip: zlib.gunzip, deflate: zlib.inflate, br: zlib.brotliDecompress, zstd: zlib.zstdDecompress };

export async function createProxy({ ca, port, onEvent = () => {}, canHold = () => true, maxBodySize = MAX_BODY_BYTES, maxStoredBytes = MAX_STORED_BYTES, maxEntries = MAX_ENTRIES, upstreamCAs = [], network = {}, sourceOf = () => undefined }) {
  const entries = new Map();
  const held = new Map();
  // Requests a "timeout" rule never answers; kept so they can be dropped when the client leaves.
  const stuck = new Map();
  const heldMessages = new Map();
  let rules = [], paused = false, tlsErrors = 0, messageCount = 0, entryCount = 0, storedBytes = 0, searchRun = 0;
  // Messages that still hold a body, oldest first.
  const stored = new Set();

  const summary = (e) => ({
    id: e.id, n: e.n, kind: e.kind, method: e.method, url: e.url, status: e.status, error: e.error,
    startedAt: e.startedAt, duration: e.duration, size: e.response?.size,
    statusText: e.statusText, protocol: e.protocol, requestSize: e.request?.size, data: e.data, mocked: e.mocked, edited: e.edited, held: e.held,
    blocked: e.blocked, pinned: e.pinned, imported: e.imported, source: e.source, type: e.response && String([e.response.headers['content-type'] ?? ''].flat()[0]),
  });
  const changed = (e) => onEvent({ type: 'entry', entry: summary(e) });

  function add(entry) {
    entry.n = ++entryCount;
    entries.set(entry.id, entry);
    if (entries.size > maxEntries) {
      for (const e of entries.values()) {
        if (e.held || e.pinned || e === entry) continue;
        drop(e);
        break;
      }
    }
    changed(entry);
    return entry;
  }
  function drop(entry) {
    forget(entry.request);
    forget(entry.response);
    entries.delete(entry.id);
    onEvent({ type: 'removed', id: entry.id });
  }
  function forget(msg) {
    if (stored.delete(msg)) storedBytes -= msg.body.length;
  }
  // Keeps the newest bodies within the budget. Older requests stay in the list without theirs.
  function keep(msg) {
    if (!msg.body?.length) return msg;
    stored.add(msg);
    storedBytes += msg.body.length;
    for (const old of stored) {
      if (storedBytes <= maxStoredBytes || old === msg) break;
      forget(old);
      old.body = undefined;
    }
    return msg;
  }

  async function message(msg) {
    // An undecodable body is still worth showing, so fall back to the raw bytes.
    const body = (await msg.body.getDecodedBuffer().catch(() => undefined)) ?? msg.body.buffer;
    // mockttp hands over an empty body when it is above the limit.
    const announced = Number(msg.headers['content-length']) || 0, skipped = !body.length && announced > maxBodySize;
    return { headers: msg.headers, raw: msg.rawHeaders, body: skipped ? undefined : body, size: skipped ? announced : body.length };
  }
  function replace(entry, part, msg) {
    forget(entry[part]);
    entry[part] = keep(msg);
  }

  // While capture is paused only requests that a rule acts on are recorded.
  async function track(req, kind = 'http', always = false) {
    if (paused && !always && !entries.has(req.id)) return undefined;
    // Looked up before waiting for the body: a short connection may be forgotten by then.
    const source = sourceOf(req.remotePort);
    const request = await message(req);
    const known = entries.get(req.id);
    if (known) return known;
    const entry = { id: req.id, kind, method: req.method, url: req.url, protocol: req.httpVersion && `HTTP/${req.httpVersion}`, startedAt: Math.round(req.timingEvents?.startTime ?? Date.now()), request, source, data: isDataRequest(req.headers), marks: req.timingEvents, heldFor: 0 };
    keep(request);
    return add(entry);
  }

  async function matching(req) {
    const active = rules.filter((r) => !r.ws && r.matches(req));
    if (!active.some((r) => r.matchesBody)) return active;
    const text = await req.body.getText().catch(() => undefined) ?? '';
    return active.filter((r) => !r.matchesBody || r.matchesBody(text));
  }

  function hold(entry, stage) {
    if (!canHold()) return {};
    const since = performance.now();
    return new Promise((resolve) => {
      held.set(entry.id, (edit) => { entry.heldFor += performance.now() - since; resolve(edit); });
      entry.held = stage;
      changed(entry);
    });
  }

  function resume(id, edit = {}) {
    const resolve = held.get(id);
    if (!resolve) return false;
    held.delete(id);
    const entry = entries.get(id);
    entry.held = undefined;
    if (edit.close || edit.headers || edit.body !== undefined || edit.url || edit.method || edit.status) entry.edited = true;
    changed(entry);
    resolve(edit);
    return true;
  }

  function release(id) {
    stuck.get(id)?.();
    stuck.delete(id);
  }

  function editedHeaders(edit, original) {
    if (!edit.headers) return undefined;
    const drop = [];
    // Recomputed by mockttp from the new body / the new URL.
    if (edit.body !== undefined) drop.push('content-length', 'transfer-encoding');
    if (edit.url) drop.push('host');
    const kept = Object.entries(edit.headers).filter(([k]) => !drop.includes(k.toLowerCase()));
    const pseudo = Object.entries(original).filter(([k]) => k.startsWith(':'));
    return Object.fromEntries([...pseudo, ...kept]);
  }

  // mockttp treats explicitly undefined fields as set in places, so leave out what was not edited.
  const defined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

  const shown = (headers) => Object.fromEntries(Object.entries(headers).filter(([k, v]) => !k.startsWith(':') && v !== undefined));
  const textOf = (body) => (body && isUtf8(body) ? body.toString() : '');
  const breaks = (entry, ...actions) => entry.rules.some((r) => actions.includes(r.action));

  function transformAll(entry, action, msg, edit) {
    for (const rule of entry.rules.filter((r) => r.action === action)) {
      Object.assign(edit, transform(rule, edit.headers ?? shown(msg.headers), edit.body ?? textOf(msg.body)));
    }
  }
  // Shows the edited message in the UI, both while it is held and afterwards.
  function apply(msg, edit) {
    if (edit.headers) Object.assign(msg, { headers: edit.headers, raw: undefined });
    if (edit.body === undefined) return;
    forget(msg);
    msg.body = Buffer.from(edit.body);
    msg.size = msg.body.length;
    keep(msg);
  }

  async function beforeRequest(req) {
    const entry = await track(req, 'http', true);
    entry.rules = await matching(req);
    const edit = {};
    for (const rule of entry.rules) {
      if (rule.delay) {
        await setTimeout(rule.delay);
        entry.heldFor += rule.delay;
      }
      if (rule.action === 'mock') {
        entry.mocked = true;
        // Read on every request, so edits to the file show up without touching the rule.
        const body = rule.file ? await readFile(rule.file).catch((e) => e) : rule.body;
        if (body instanceof Error) {
          return { response: { statusCode: 502, headers: { 'content-type': 'text/plain' }, body: `NetScope could not read the mock file: ${body.message}` } };
        }
        return { response: { statusCode: rule.status, headers: rule.headers, body } };
      }
      if (rule.action === 'close' || rule.action === 'reset') {
        entry.blocked = true;
        return { response: rule.action };
      }
      if (rule.action === 'timeout') {
        entry.blocked = true;
        changed(entry);
        await new Promise((resolve) => stuck.set(entry.id, resolve));
        return { response: 'close' };
      }
      if (rule.action === 'redirect') {
        const { pathname, search } = new URL(req.url);
        edit.url = rule.target + pathname + search;
      }
    }
    transformAll(entry, 'transformRequest', entry.request, edit);
    const update = () => {
      entry.edited ||= Object.keys(edit).length > 0;
      entry.method = edit.method ?? entry.method;
      entry.url = edit.url ?? entry.url;
      apply(entry.request, edit);
    };
    update();
    if (breaks(entry, 'breakRequest', 'breakBoth')) {
      const { close, ...manual } = await hold(entry, 'request');
      if (close) return { response: 'close' };
      Object.assign(edit, manual);
      update();
    }
    changed(entry);
    return defined({ method: edit.method, url: edit.url, headers: editedHeaders(edit, req.headers), body: edit.body });
  }

  async function beforeResponse(res, req) {
    const entry = await track(req, 'http', true);
    entry.rules ??= await matching(req);
    if (!breaks(entry, 'breakResponse', 'breakBoth', 'transformResponse')) return;
    entry.status = res.statusCode;
    replace(entry, 'response', await message(res));
    const edit = {};
    transformAll(entry, 'transformResponse', entry.response, edit);
    entry.edited ||= Object.keys(edit).length > 0;
    apply(entry.response, edit);
    if (breaks(entry, 'breakResponse', 'breakBoth')) {
      const { close, ...manual } = await hold(entry, 'response');
      if (close) return 'close';
      Object.assign(edit, manual);
    }
    return defined({ statusCode: edit.status, headers: editedHeaders(edit, res.headers), body: edit.body });
  }

  // Socket rules are looked up per message, so a change also reaches sockets that are already open.
  function attachSocket(request, client) {
    const { id } = request, upstream = client.upstreamWebSocket;
    const handshake = { ...request, method: '' };
    const socketRules = () => rules.filter((r) => r.ws && r.matches({ ...handshake, method: r.method }));
    const record = (message) => {
      const entry = entries.get(id);
      if (!entry) return undefined;
      entry.messages ??= [];
      entry.messages.push(message);
      if (entry.messages.length > MAX_WS_MESSAGES) entry.messages.shift();
      changed(entry);
      return entry;
    };
    intercept(client, upstream, (fromClient) => rulesFor(socketRules(), fromClient).length > 0, async (fromClient, data, isBinary) => {
      const content = Buffer.from(data), message = { id: ++messageCount, fromClient, at: Date.now() };
      if (isBinary) {
        record({ ...message, text: `[binary, ${content.length} bytes]` });
        return data;
      }
      const original = content.toString();
      const active = socketRules();
      // Recorded right away when nothing can change the message, so the order in the list is the order on the wire.
      if (!rulesFor(active, fromClient).length) {
        record({ ...message, text: original });
        return data;
      }
      const result = await applyRules(active, fromClient, original, transform);
      Object.assign(message, { text: result.text ?? original, dropped: result.dropped });
      const entry = record(message);
      if (result.hold && entry && canHold()) {
        const edit = await holdMessage(entry, message);
        if (edit.drop) message.dropped = true;
        else message.text = edit.text ?? message.text;
      }
      message.edited = message.text !== original;
      if (entry) changed(entry);
      if (message.dropped) return undefined;
      return message.edited ? message.text : data;
    });
    for (const socket of [client, upstream]) socket.once('close', () => releaseMessages(id));
  }

  const heldId = (entry) => entry.messages.find((m) => m.held)?.id;
  function holdMessage(entry, message) {
    return new Promise((resolve) => {
      message.held = true;
      heldMessages.set(message.id, { entry, message, resolve });
      entry.held = `message ${heldId(entry)}`;
      changed(entry);
    });
  }
  function resumeMessage(messageId, edit = {}) {
    const found = heldMessages.get(messageId);
    if (!found) return false;
    const { entry, message, resolve } = found;
    heldMessages.delete(messageId);
    message.held = undefined;
    const next = heldId(entry);
    entry.held = next && `message ${next}`;
    changed(entry);
    resolve(edit);
    return true;
  }
  function releaseMessages(entryId) {
    for (const [messageId, { entry }] of [...heldMessages]) if (!entryId || entry.id === entryId) resumeMessage(messageId);
  }

  let server;
  // mockttp fixes the pass-through hosts at start, so new network settings mean a new server on the same port.
  async function start(portParam, { tlsPassthrough, passThrough }) {
    const next = getLocal({ https: { ...ca, tlsPassthrough }, recordTraffic: false, maxBodySize });
    // mockttp has no bind-address option and would expose the proxy to the whole LAN.
    const listen = next.listen;
    next.listen = (listener, p) => {
      const original = listener.listen;
      listener.listen = (at) => original.call(listener, at, '127.0.0.1');
      return listen.call(next, listener, p);
    };
    // Nor does it have a hook for changing WebSocket messages; this internal event carries both open sockets.
    const track = next.trackWebSocketEvents;
    next.trackWebSocketEvents = (emitter, request, socket) => {
      track.call(next, emitter, request, socket);
      socket.once('ws-upgrade', (ws) => attachSocket(request, ws));
    };
    await next.start(portParam);
    server = next;

    // Responses are only buffered when a rule applies; the rest stream through untouched.
    await next.forAnyRequest().matching(async (req) => (await matching(req)).length > 0).always()
      .thenPassThrough({ ...passThrough, beforeRequest, beforeResponse });
    await next.forAnyRequest().always().thenPassThrough(passThrough);
    await next.forAnyWebSocket().always().thenPassThrough(passThrough);
    await listenTo(next);
  }

  async function listenTo(source) {
    await source.on('request', (req) => { track(req); });
    await source.on('response', async (res) => {
      const entry = entries.get(res.id);
      if (!entry) return;
      replace(entry, 'response', await message(res));
      entry.status = res.statusCode;
      entry.statusText = res.statusMessage;
      entry.marks = res.timingEvents;
      entry.duration = Date.now() - entry.startedAt;
      changed(entry);
    });
    await source.on('abort', (req) => {
      // The client gave up, so nobody is waiting for a held request any more.
      resume(req.id, { close: true });
      release(req.id);
      const entry = entries.get(req.id);
      if (!entry) return;
      entry.error = req.error?.message ?? 'Connection closed';
      entry.duration = Date.now() - entry.startedAt;
      changed(entry);
    });
    await source.on('websocket-request', async (req) => {
      const entry = await track(req, 'ws');
      if (!entry) return;
      entry.kind = 'ws';
      entry.messages ??= [];
      changed(entry);
    });
    await source.on('websocket-accepted', (res) => {
      const entry = entries.get(res.id);
      if (!entry) return;
      entry.status = res.statusCode;
      changed(entry);
    });
    await source.on('websocket-close', (e) => {
      const entry = entries.get(e.streamId);
      if (!entry) return;
      entry.duration = Date.now() - entry.startedAt;
      changed(entry);
    });
    await source.on('tls-client-error', (e) => {
      const host = e.tlsMetadata?.sniHostname ?? e.destination?.hostname ?? 'unknown';
      add({ id: `tls-${++tlsErrors}`, kind: 'tls', method: 'TLS', url: `https://${host}`, startedAt: Date.now(), error: e.failureCause, source: sourceOf(e.remotePort) });
    });
    await source.on('tls-passthrough-opened', (e) => {
      if (paused) return;
      add({ id: `tunnel-${e.id}`, kind: 'tunnel', method: 'TLS', url: `https://${e.destination.hostname}`, startedAt: Date.now(), source: sourceOf(e.remotePort) });
    });
    await source.on('tls-passthrough-closed', (e) => {
      const entry = entries.get(`tunnel-${e.id}`);
      if (!entry) return;
      entry.duration = Date.now() - entry.startedAt;
      changed(entry);
    });
  }

  let options = networkOptions(checkNetwork(network), upstreamCAs);
  await start(port, options);

  function view(msg) {
    if (!msg) return undefined;
    const { headers, raw, body, size } = msg, base = { headers: shown(headers), raw: raw?.filter(([k]) => !k.startsWith(':')), size };
    if (!body) return { ...base, unavailable: true };
    if (!isUtf8(body)) return { ...base, binary: true };
    return body.length > INLINE_BYTES ? { ...base, large: true } : { ...base, text: body.toString() };
  }
  // One pass over headers and bodies for a text. Works in slices, so the proxy keeps serving, and stops when a newer search starts.
  async function search({ header = '', request = '', response = '', ids }) {
    const run = ++searchRun, terms = { header, request, response }, wanted = Object.entries(terms).filter(([, v]) => v).map(([k, v]) => [k, v.toLowerCase()]), found = [];
    let work = 0;
    const has = (msg, text) => {
      if (!msg?.body?.length || !isUtf8(msg.body)) return false;
      work += msg.body.length;
      return msg.body.toString().toLowerCase().includes(text);
    };
    const inHeaders = (msg, text) => msg && Object.entries(shown(msg.headers)).some(([k, v]) => `${k}: ${v}`.toLowerCase().includes(text));
    for (const e of ids ? ids.map((id) => entries.get(id)).filter(Boolean) : [...entries.values()]) {
      work += 500;
      if (wanted.every(([where, text]) => where === 'header' ? inHeaders(e.request, text) || inHeaders(e.response, text) : has(e[where], text))) found.push(e.id);
      if (work < SEARCH_SLICE) continue;
      work = 0;
      await setImmediate();
      if (!ids && run !== searchRun) return { cancelled: true };
    }
    return { ids: found };
  }

  return {
    get port() { return server.port; },
    address: () => server.server.address(),
    list: () => [...entries.values()].map(summary),
    detail(id) {
      const e = entries.get(id);
      return e && { ...summary(e), request: view(e.request), response: view(e.response), messages: e.messages, phases: phasesOf(e) };
    },
    clear() {
      for (const e of [...entries.values()]) if (!e.held && !e.pinned) drop(e);
    },
    remove(id) {
      const entry = entries.get(id);
      if (entry && !entry.held) drop(entry);
    },
    pin(id, pinned) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.pinned = pinned;
      changed(entry);
    },
    body: (id, part) => entries.get(id)?.[part === 'request' ? 'request' : 'response']?.body,
    har: (ids) => toHar(ids ? ids.map((id) => entries.get(id)).filter(Boolean) : [...entries.values()]),
    harChunks: () => harChunks(entries.values()),
    search,
    // Adds the newest entries that fit; returns how many were added and how many were in the file.
    importHar(har) {
      const found = fromHar(har), kept = found.slice(-maxEntries);
      for (const e of kept) {
        keep(e.request);
        if (e.response) keep(e.response);
        add({ id: `har-${randomUUID()}`, imported: true, ...e });
      }
      return { added: kept.length, total: found.length };
    },
    isPaused: () => paused,
    setPaused(value) {
      paused = value;
      onEvent({ type: 'paused', paused });
    },
    setRules(next) {
      rules = next.map(compileRule);
    },
    resume,
    resumeMessage,
    async setNetwork(input) {
      const settings = checkNetwork(input), next = networkOptions(settings, upstreamCAs), at = server.port;
      this.release();
      await server.stop();
      await start(at, next).catch(async (e) => {
        await start(at, options);
        throw e;
      });
      options = next;
      return settings;
    },
    releaseAll() {
      for (const id of [...held.keys()]) resume(id);
      releaseMessages();
    },
    // Goes through the proxy itself, so the new request is captured and rules apply to it.
    send({ method, url, headers, body }) {
      const lib = url.startsWith('https:') ? https : http;
      const proxy = `http://127.0.0.1:${server.port}`;
      const agent = new lib.Agent({ proxyEnv: { http_proxy: proxy, https_proxy: proxy }, ca: ca.cert });
      const sent = Object.fromEntries(Object.entries(headers).filter(([k]) =>
        !['host', 'content-length', 'transfer-encoding', 'content-encoding', 'connection', 'proxy-connection'].includes(k.toLowerCase())));
      if (body) sent['content-length'] = Buffer.byteLength(body);
      const startedAt = Date.now();
      return new Promise((resolve, reject) => {
        const req = lib.request(url, { method, headers: sent, agent }, (res) => {
          Array.fromAsync(res).then(async (chunks) => {
            const raw = Buffer.concat(chunks);
            const decode = DECODERS[res.headers['content-encoding']];
            const content = decode && raw.length ? await promisify(decode)(raw).catch(() => raw) : raw;
            const answer = { headers: res.headers, body: content, size: content.length };
            resolve({ status: res.statusCode, statusText: res.statusMessage, duration: Date.now() - startedAt, ...view(answer), ...(isUtf8(content) ? { text: content.toString(), large: undefined } : {}) });
          }).catch(reject).finally(() => agent.destroy());
        });
        req.setTimeout(SEND_TIMEOUT, () => req.destroy(new Error('The server did not respond')));
        req.on('error', reject);
        req.end(body || undefined);
      });
    },
    release() {
      this.releaseAll();
      for (const id of [...stuck.keys()]) release(id);
    },
    stop() {
      this.release();
      return server.stop();
    },
  };
}
