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
import { fingerprint, isDataRequest, phasesOf } from './describe.js';
import { checkNetwork, networkOptions } from './network.js';
import { checkRules, compileRule, fillHeaders, rewrite, transform } from './rules.js';
import { evaluate } from '../public/conditions.js';
import { nextStep } from './scenario.js';
import { createSimulation } from './simulate.js';
import { grpcStatus } from './protobuf.js';
import { applyRules, intercept, rulesFor } from './websocket.js';

const MAX_ENTRIES = 100_000;
const MAX_STORED_BYTES = 300 * 1024 * 1024;
const MAX_BODY_BYTES = 50 * 1024 * 1024;
// Larger texts are fetched on their own instead of inside the details.
const INLINE_BYTES = 1024 * 1024;
const SEARCH_SLICE = 4 * 1024 * 1024;
const WS_PREVIEW = 160, MAX_WS_MESSAGES = 5000, MAX_WS_BYTES = 64 * 1024;
const SEND_TIMEOUT = 120_000;
const DECODERS = { gzip: zlib.gunzip, deflate: zlib.inflate, br: zlib.brotliDecompress, zstd: zlib.zstdDecompress };

export async function createProxy({ ca, port, onEvent = () => {}, canHold = () => true, maxBodySize = MAX_BODY_BYTES, maxStoredBytes = MAX_STORED_BYTES, maxEntries = MAX_ENTRIES, upstreamCAs = [], network = {}, sourceOf = () => undefined, onSave = () => {}, onDelete = () => {}, expand = (text) => text }) {
  const entries = new Map();
  const held = new Map();
  // Requests a "timeout" rule never answers; kept so they can be dropped when the client leaves.
  const stuck = new Map();
  const heldMessages = new Map();
  // Entries stay on disk between runs, so IDs made here must differ from run to run.
  // How often each rule ran, where its scenario is, and what it did last.
  const hits = new Map(), positions = new Map(), ruleLog = [];
  let simulation;
  const sourceName = (s) => s ? [s.app, s.device].filter(Boolean).join(' · ') : 'This computer';
  function hit(rule, entry, what) {
    const h = { count: (hits.get(rule.id)?.count ?? 0) + 1, last: Date.now() };
    hits.set(rule.id, h);
    ruleLog.unshift({ at: h.last, rule: rule.id, name: rule.name, entry: entry.id, method: entry.method, url: entry.url, what });
    ruleLog.length = Math.min(ruleLog.length, 200);
    onEvent({ type: 'ruleHit', id: rule.id, ...h, log: ruleLog[0] });
  }
  const spent = (rule) => rule.limit > 0 && (hits.get(rule.id)?.count ?? 0) >= rule.limit;
  const runId = Date.now().toString(36);
  let duplicates;
  let rules = [], paused = false, tlsErrors = 0, messageCount = 0, entryCount = 0, storedBytes = 0, searchRun = 0;
  // Messages that still hold a body, oldest first.
  const stored = new Set();

  const summary = (e) => ({
    id: e.id, n: e.n, kind: e.kind, method: e.method, url: e.url, status: e.status, error: e.error,
    startedAt: e.startedAt, duration: e.duration, size: e.response?.size,
    statusText: e.statusText, protocol: e.protocol, requestSize: e.request?.size, data: e.data, mocked: e.mocked, edited: e.edited, held: e.held, aborted: e.aborted, fp: e.fp,
    grpc: grpcStatus(e.response), ws: e.ws && { ...e.ws, open: !!e.open, last: e.last }, blocked: e.blocked, simulated: e.simulated, pinned: e.pinned, imported: e.imported, source: e.source, type: e.response && String([e.response.headers['content-type'] ?? ''].flat()[0]),
  });
  const changed = (e) => { onEvent({ type: 'entry', entry: summary(e) }); onSave(e, record); };
  // What is written to disk. A body is handed over once, as it never changes without being replaced.
  function record(e) {
    const bodies = {}, bare = (part) => {
      const m = e[part];
      if (!m) return undefined;
      if (m.body?.length && m.saved !== m.body) { bodies[part] = m.body; m.saved = m.body; }
      return { headers: shown(m.headers), raw: m.raw, trailers: m.trailers, size: m.size };
    };
    const detail = { request: bare('request'), response: bare('response'), messages: e.messages, phases: phasesOf(e) };
    return { id: e.id, n: e.n, started: e.startedAt, summary: JSON.stringify({ ...summary(e), held: undefined, ws: e.ws }), detail: JSON.stringify(detail), bodies };
  }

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
    return { headers: msg.headers, raw: msg.rawHeaders, trailers: Object.keys(msg.trailers ?? {}).length ? msg.trailers : undefined, body: skipped ? undefined : body, size: skipped ? announced : body.length };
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
    const entry = { id: req.id, kind, method: req.method, url: req.url, protocol: req.httpVersion && `HTTP/${req.httpVersion}`, startedAt: Math.round(req.timingEvents?.startTime ?? Date.now()), request, source, data: isDataRequest(req.headers), fp: fingerprint(request, duplicates), marks: req.timingEvents, heldFor: 0 };
    keep(request);
    return add(entry);
  }

  async function matching(req) {
    req.sourceName ??= sourceName(sourceOf(req.remotePort));
    const active = rules.filter((r) => !r.ws && !spent(r) && r.matches(req));
    if (!active.some((r) => r.matchesBody)) return active;
    const text = await req.body.getText().catch(() => undefined) ?? '';
    return active.filter((r) => !r.matchesBody || r.matchesBody(text, req));
  }
  const simulated = (req) => simulation?.applies({ url: req.url, source: sourceOf(req.remotePort) });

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

  const filled = (headers) => fillHeaders(headers, expand);
  function transformAll(entry, action, msg, edit) {
    for (const rule of entry.rules.filter((r) => r.action === action)) {
      Object.assign(edit, rewrite(rule, { url: edit.url ?? entry.url, headers: edit.headers ?? shown(msg.headers), body: edit.body ?? textOf(msg.body) }, expand));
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
    if (simulated(req)) {
      entry.simulated = simulation.name;
      entry.simulation = simulation;
      const { wait, fail } = simulation.before(entry.request.size);
      if (fail) { entry.blocked = true; changed(entry); return { response: 'reset' }; }
      await setTimeout(wait);
      entry.heldFor += wait;
    }
    for (const rule of entry.rules) {
      if (rule.late) continue;
      hit(rule, entry, rule.action);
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
        return { response: { statusCode: rule.status, headers: filled(rule.headers), body: typeof body === 'string' ? expand(body) : body } };
      }
      if (rule.action === 'scenario') {
        const key = `${rule.id} ${rule.scenario.perSource ? req.sourceName : ''}`, state = positions.get(key) ?? {}, step = nextStep(rule.scenario, state);
        positions.set(key, state);
        ruleLog[0].what = step ? `Step ${step.index + 1}: ${step.kind === 'answer' ? step.status : step.kind}` : 'Finished, passed through';
        onEvent({ type: 'ruleStep', id: rule.id, step: step?.index, done: !!state.done });
        if (!step) continue;
        if (step.delay) { await setTimeout(step.delay); entry.heldFor += step.delay; }
        if (step.kind === 'answer') { entry.mocked = true; return { response: { statusCode: step.status, headers: filled(step.headers), body: expand(step.body) } }; }
        if (step.kind === 'close') { entry.blocked = true; return { response: 'close' }; }
        if (step.kind === 'timeout') { entry.blocked = true; changed(entry); await new Promise((resolve) => stuck.set(entry.id, resolve)); return { response: 'close' }; }
        continue;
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
    const slow = entry.rules.some((r) => r.responseDelay);
    if (!breaks(entry, 'breakResponse', 'breakBoth', 'transformResponse') && !entry.simulation && !slow) return;
    entry.status = res.statusCode;
    replace(entry, 'response', await message(res));
    if (entry.simulation) {
      const { wait, fail } = entry.simulation.after(entry.response.size, Date.now() - entry.startedAt);
      await setTimeout(wait);
      if (fail) { entry.blocked = true; return 'reset'; }
    }
    const answer = { method: entry.method, url: entry.url, headers: entry.request.headers, body: textOf(entry.request.body), source: req.sourceName, status: res.statusCode, resHeaders: res.headers, resBody: textOf(entry.response.body) };
    entry.rules = entry.rules.filter((r) => { if (!r.late) return true; if (spent(r) || !evaluate(r.when, answer, { answered: true })) return false; hit(r, entry, r.action); return true; });
    for (const rule of entry.rules) if (rule.responseDelay) await setTimeout(rule.responseDelay);
    if (!breaks(entry, 'breakResponse', 'breakBoth', 'transformResponse')) return;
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
    const { id } = request, upstream = client.upstreamWebSocket, opened = entries.get(id);
    let closed = false;
    if (opened) { opened.open = true; opened.ws ??= { in: 0, out: 0 }; changed(opened); }
    const handshake = { ...request, method: '' };
    const socketRules = () => rules.filter((r) => r.ws && r.matches({ ...handshake, method: r.method }));
    const record = (message) => {
      const entry = entries.get(id);
      if (!entry) return undefined;
      entry.messages ??= [];
      entry.ws ??= { in: 0, out: 0 };
      entry.messages.push(message);
      if (entry.messages.length > MAX_WS_MESSAGES) entry.messages.shift();
      if (!message.type) {
        entry.ws[message.fromClient ? 'out' : 'in']++;
        // Only for the list while the socket runs. It is not written to disk with the summary, which exports do not redact.
        entry.last = { text: message.text.slice(0, WS_PREVIEW), fromClient: message.fromClient, at: message.at };
      }
      changed(entry);
      return entry;
    };
    intercept(client, upstream, (fromClient) => rulesFor(socketRules(), fromClient).length > 0, async (fromClient, data, isBinary) => {
      const content = Buffer.from(data), message = { id: ++messageCount, fromClient, at: Date.now() };
      if (isBinary) {
        record({ ...message, text: `[binary, ${content.length} bytes]`, size: content.length, bytes: content.subarray(0, MAX_WS_BYTES).toString('base64') });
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
    for (const socket of [client, upstream]) {
      const fromClient = socket === client;
      socket.once('close', (code, reason) => { releaseMessages(id); if (!closed) { closed = true; const entry = entries.get(id); if (entry) entry.open = false; record({ id: ++messageCount, fromClient, at: Date.now(), type: 'close', text: `${code}${reason?.length ? ` ${reason}` : ''}` }); } });
      for (const type of ['ping', 'pong']) socket.on(type, (data) => record({ id: ++messageCount, fromClient, at: Date.now(), type, text: data.toString() }));
    }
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
    await next.forAnyRequest().matching(async (req) => simulated(req) || (await matching(req)).length > 0).always()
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
      entry.aborted = !entry.blocked;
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
      entry.open = false;
      entry.duration = Date.now() - entry.startedAt;
      changed(entry);
    });
    await source.on('tls-client-error', (e) => {
      const host = e.tlsMetadata?.sniHostname ?? e.destination?.hostname ?? 'unknown';
      add({ id: `tls-${runId}-${++tlsErrors}`, kind: 'tls', method: 'TLS', url: `https://${host}`, startedAt: Date.now(), error: e.failureCause, source: sourceOf(e.remotePort) });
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
    const { headers, raw, trailers, body, size } = msg, base = { headers: shown(headers), raw: raw?.filter(([k]) => !k.startsWith(':')), trailers, size };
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
    viewSaved({ summary: s, detail: d, bodies }) {
      const e = { ...JSON.parse(s), ...JSON.parse(d) }, part = (name) => e[name] && view({ ...e[name], body: bodies[name] ? Buffer.from(bodies[name]) : e[name].size ? undefined : Buffer.alloc(0) });
      return { ...e, request: part('request'), response: part('response') };
    },
    clear() {
      const gone = [...entries.values()].filter((e) => !e.held && !e.pinned);
      gone.forEach(drop);
      onDelete(gone.map((e) => e.id));
    },
    remove(ids) {
      const gone = [ids].flat().map((id) => entries.get(id)).filter((e) => e && !e.held);
      gone.forEach(drop);
      onDelete(gone.map((e) => e.id));
    },
    // Shows a saved session in place of the current list. Bodies stay on disk until someone looks at them.
    load(rows) {
      this.release();
      entries.clear();
      stored.clear();
      storedBytes = entryCount = 0;
      for (const { summary: s, detail: d } of rows) { const e = { heldFor: 0, ...JSON.parse(s), ...JSON.parse(d) }; entries.set(e.id, e); entryCount = Math.max(entryCount, e.n); }
    },
    get: (id) => entries.get(id),
    ids: () => [...entries.keys()],
    missing: (id) => ['request', 'response'].filter((part) => { const m = entries.get(id)?.[part]; return m && !m.body && m.size > 0; }),
    restore(id, part, body) { const m = entries.get(id)?.[part]; if (m && !m.body) { m.body = m.saved = body; keep(m); } },
    setDuplicates(settings) { duplicates = settings; for (const e of entries.values()) if (e.request?.body) e.fp = fingerprint(e.request, settings); },
    pin(id, pinned) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.pinned = pinned;
      changed(entry);
    },
    body: (id, part) => entries.get(id)?.[part === 'request' ? 'request' : 'response']?.body,
    har: (ids) => toHar(ids ? ids.map((id) => entries.get(id)).filter(Boolean) : [...entries.values()]),
    harChunks: (prepare) => harChunks(entries.values(), prepare),
    search,
    // Adds the newest entries that fit; returns how many were added and how many were in the file.
    importHar(har) {
      const found = fromHar(har), kept = found.slice(-maxEntries);
      for (const e of kept) {
        keep(e.request);
        if (e.response) keep(e.response);
        add({ id: `har-${randomUUID()}`, imported: true, fp: fingerprint(e.request, duplicates), ...e });
      }
      return { added: kept.length, total: found.length };
    },
    isPaused: () => paused,
    setPaused(value) {
      paused = value;
      onEvent({ type: 'paused', paused });
    },
    setSimulation(settings) { simulation = settings && createSimulation(settings); },
    ruleState: () => ({ hits: Object.fromEntries(hits), steps: Object.fromEntries([...positions].map(([k, v]) => [k, v])), log: ruleLog }),
    resetRule(id) { hits.delete(id); for (const k of [...positions.keys()]) if (k.split(' ')[0] === id) positions.delete(k); onEvent({ type: 'ruleStep', id, step: undefined, done: false }); },
    // What a rule would make of a captured request. Nothing is sent, and the request stays as it was.
    async previewRule(input, id, fill) {
      const e = entries.get(id);
      if (e?.kind !== 'http') throw new Error('Select a request in Traffic first');
      const [checked] = checkRules([{ ...input, enabled: true }]), rule = compileRule(checked), part = ['transformRequest', 'redirect'].includes(rule.action) ? 'request' : 'response', msg = e[part], body = textOf(msg?.body);
      if (part === 'response' && rule.action === 'transformResponse' && !msg) throw new Error('This request has no response yet');
      const req = { method: e.method, url: e.url, headers: shown(e.request.headers), sourceName: sourceName(e.source) }, text = textOf(e.request.body);
      const matches = rule.matches(req) && (!rule.matchesBody || rule.matchesBody(text, req)) && (!rule.late || evaluate(rule.when, { ...req, source: req.sourceName, body: text, status: e.status, resHeaders: e.response?.headers, resBody: textOf(e.response?.body) }, { answered: true }) === true);
      const before = { url: e.url, status: part === 'response' ? e.status : undefined, headers: msg ? shown(msg.headers) : {}, body }, answer = (a, content) => ({ url: e.url, status: a.status, headers: fillHeaders(a.headers, fill), body: content });
      const out = { part, matches: !!matches, edited: !!(e.edited || e.mocked), unreadable: !!msg?.size && !body, before };
      if (rule.action === 'redirect') { const { pathname, search } = new URL(e.url); return { ...out, after: { ...before, url: rule.target + pathname + search } }; }
      if (rule.action === 'mock') {
        const file = rule.file && await readFile(rule.file).catch((x) => { throw new Error(`The mock file could not be read: ${x.message}`); });
        return { ...out, unreadable: !!file?.length && !isUtf8(file), after: answer(rule, file ? textOf(file) : fill(rule.body)) };
      }
      if (rule.action === 'scenario') { const [step] = rule.scenario.steps; if (step.kind !== 'answer') throw new Error('The first step of this scenario does not answer'); return { ...out, unreadable: false, after: answer(step, fill(step.body)) }; }
      if (!rule.action.startsWith('transform')) throw new Error('This action changes no content');
      return { ...out, after: { ...before, ...rewrite(rule, before, fill) } };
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
