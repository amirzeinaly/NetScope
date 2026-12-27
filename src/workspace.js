// Workspaces and sessions. The first workspace is the data folder itself, so what older versions saved is still in place.
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { checkReports } from '../public/bundle.js';
import { checkCollection } from '../public/collection.js';
import { checkDuplicates } from '../public/duplicates.js';
import { checkRedaction } from '../public/redact.js';
import { checkProtobuf } from './protobuf.js';
import { checkTemplate } from '../public/schema.js';
import { activeEnvironment, checkEnvironments, hostAllowed, layers, namesIn, resolve } from '../public/variables.js';
import { checkRules } from './rules.js';
import { checkMcp } from './mcp.js';
import { createSecrets } from './secrets.js';
import { activeProfile, checkSimulation } from './simulate.js';
import { createStore } from './store.js';

const FIRST = 'default', DAY = 86_400_000, GB = 1024 ** 3, CHECK_MS = 60_000, MAX_USED = 100;
const readJson = (file, fallback) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
const pad = (n) => String(n).padStart(2, '0');
const stamp = (at) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fileName = (name) => name.replace(/[^\p{L}\p{N} _-]/gu, '-');
const text = (v, what, max = 200) => { const s = String(v ?? '').trim(); if (!s) throw new Error(`Enter ${what}`); return s.slice(0, max); };

// Notes, tags and settings of a workspace. Each is checked before it is stored, and only known ones are accepted.
const record = (v) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid data'); return v; }, array = (v) => { if (!Array.isArray(v)) throw new Error('Invalid data'); return v; };
export const DOCS = {
  environments: checkEnvironments, mcp: checkMcp, simulation: checkSimulation, duplicates: checkDuplicates, redaction: checkRedaction, reports: checkReports, protobuf: checkProtobuf, notes: record, tags: record, bookmarks: record, searches: array, focus: record, extensions: record, schemas: record, explorer: record, compare: record, collection: checkCollection,
  templates: (v) => Object.fromEntries(Object.entries(record(v)).map(([host, list]) => [host, array(list).map(checkTemplate)])),
};

export async function createWorkspaces({ dataDir, proxy, broadcast }) {
  const registryFile = join(dataDir, 'workspaces.json');
  const registry = { active: FIRST, list: [{ id: FIRST, name: 'My workspace' }], storage: { saving: true, maxGb: 5, keepDays: 0 }, ...readJson(registryFile, {}) };
  if (!registry.list.some((w) => w.id === registry.active)) registry.active = FIRST;
  const dirOf = (id) => id === FIRST ? dataDir : join(dataDir, 'workspaces', id), dbOf = (id) => join(dirOf(id), 'traffic.db'), rulesFile = () => join(dirOf(registry.active), 'rules.json');
  const saveRegistry = () => writeJson(registryFile, registry);
  const secrets = createSecrets();
  let store, docs = {}, session, live = false, recovered = [], rules = [], full = false;
  const problem = (e) => broadcast({ type: 'notice', text: `Saving to disk failed: ${e.message}`, bad: true });

  async function begin(name = `Session ${stamp(Date.now())}`, meta = {}) { session = await store.call('createSession', { name, meta }); live = true; await store.use(session.id); await remember(); return session; }
  // What was switched on while the session recorded. Only added to, because a rule that is off now may have changed earlier traffic.
  async function remember() {
    if (!session || !live) return;
    const env = activeEnvironment(docs.environments)?.name, network = activeProfile(docs.simulation)?.name, was = session.meta, add = (list = [], more) => [...new Set([...list, ...more.filter(Boolean)])].slice(0, MAX_USED);
    const meta = { ...was, environments: add(was.environments, [env]), networks: add(was.networks, [network]), rules: add(was.rules, rules.filter((r) => r.enabled).map((r) => r.name || `${r.action} ${r.pattern}`.trim())) };
    if (JSON.stringify(meta) === JSON.stringify(was)) return;
    const saved = await store.call('updateSession', { id: session.id, meta });
    if (session?.id === saved?.id) session = saved;
  }
  // A session nobody used is not worth keeping.
  async function finish() {
    if (!session) return;
    await store.flush();
    const s = await store.call('session', session.id), used = s && (s.requests || s.notes || s.description || s.favorite || (await store.call('events', { session: s.id, limit: 1 })).length);
    if (s && !used) await store.call('deleteSession', s.id); else if (s) await store.call('updateSession', { id: s.id, ended: s.ended ?? Date.now() });
    session = undefined;
  }
  async function start(id) {
    const path = dbOf(id);
    if (store) await store.open(path).then((r) => { recovered = r.recovered; }); else { store = await createStore(path, { onError: problem }); recovered = store.recovered; }
    registry.active = id;
    docs = await store.call('docs');
    secrets.open(dirOf(id));
    const kept = [];
    for (const old of recovered) {
      const s = await store.call('session', old);
      if (s.requests) { await store.call('updateSession', { id: old, ended: s.last }); kept.push({ id: old, name: s.name, requests: s.requests }); } else await store.call('deleteSession', old);
    }
    recovered = kept;
    rules = checkRules(readJson(rulesFile(), []));
    proxy.setRules(rules);
    proxy.setDuplicates(docs.duplicates);
    proxy.setSimulation(docs.simulation);
    await begin();
    await guard();
  }
  // Over the limit nothing is deleted behind the user's back: saving stops and the page says so.
  async function guard() {
    const { size } = await store.call('usage'), was = full;
    full = size > registry.storage.maxGb * GB;
    store.setSaving(registry.storage.saving && !full);
    if (full && !was) broadcast({ type: 'notice', text: `Saved sessions reached ${registry.storage.maxGb} GB. New traffic is no longer saved to disk. Free some space in Sessions.`, bad: true });
    if (registry.storage.keepDays > 0) {
      const gone = await store.call('cleanup', { before: Date.now() - registry.storage.keepDays * DAY, keep: session?.id });
      if (gone.length) broadcast({ type: 'notice', text: `${gone.length} ${gone.length === 1 ? 'session' : 'sessions'} older than ${registry.storage.keepDays} days deleted, as set in Sessions` });
    }
  }
  if (!registry.mcpToken) { registry.mcpToken = randomBytes(24).toString('base64url'); saveRegistry(); }
  await start(registry.active);
  const timer = setInterval(() => guard().catch(problem), CHECK_MS);
  timer.unref();

  // Puts bodies that left memory back, for as long as someone needs them.
  async function restore(id) { for (const part of proxy.missing(id)) { const body = await store.body(id, part); if (body) proxy.restore(id, part, body); } }
  async function detail(id) { await restore(id); return proxy.detail(id); }
  const state = () => ({ workspace: { active: registry.active, list: registry.list }, session, recovered, docs, rules, storage: { ...registry.storage, full }, globals: globals(), secrets: { names: secrets.names(), persistent: secrets.persistent } });
  async function show(rows) { proxy.load(rows); broadcast({ type: 'reload' }); }
  async function openSession(id) {
    const found = await store.call('session', id);
    if (!found) throw new Error('This session no longer exists');
    if (id === session?.id) return found;
    const rows = await store.call('entries', { session: id });
    proxy.load([]);
    await finish();
    session = found;
    live = false;
    await store.use(id);
    // Otherwise the running device would quietly add today's traffic to an old recording.
    proxy.setPaused(true);
    await show(rows);
    return found;
  }
  async function newSession({ name, meta } = {}) { proxy.load([]); await finish(); const s = await begin(name?.trim() || undefined, meta); proxy.setPaused(false); await show([]); return s; }
  async function switchTo(id) {
    if (!registry.list.some((w) => w.id === id)) throw new Error('This workspace no longer exists');
    proxy.load([]);
    await finish();
    await start(id);
    saveRegistry();
    await show([]);
  }
  const workspace = (id) => { const w = registry.list.find((x) => x.id === id); if (!w) throw new Error('This workspace no longer exists'); return w; };
  const temp = (name) => { mkdirSync(join(dataDir, 'temp'), { recursive: true }); return join(dataDir, 'temp', `${randomUUID()}-${name}`); };
  const redaction = () => ({ settings: docs.redaction, secrets: secrets.values() });
  const globals = () => registry.globals ?? {};
  // Fills in {{variables}}. Secrets are only given to the hosts their environment is meant for, and never to the page.
  function expand(text, url) {
    if (!String(text ?? '').includes('{{')) return text;
    const env = activeEnvironment(docs.environments), own = env ? secrets.of(env.id) : {}, plain = layers(docs.environments, globals()), used = namesIn(text).filter((n) => Object.hasOwn(own, n));
    const host = URL.parse(resolve(url ?? '', plain))?.hostname;
    if (used.length && host && !hostAllowed(env, host)) throw new Error(`${used.join(', ')} belongs to ${env.name} and is not sent to ${host}`);
    return resolve(text, { ...plain, ...own });
  }

  // For the page: secrets stay as their {{name}}.
  const fillPlain = (text) => resolve(text, layers(docs.environments, globals()));

  return {
    expand, fillPlain, state, detail, restore, temp, redaction, openSession, newSession, switchTo,
    token: () => registry.mcpToken,
    newToken() { registry.mcpToken = randomBytes(24).toString('base64url'); saveRegistry(); return { token: registry.mcpToken }; },
    adb: () => registry.adb ?? '',
    setAdb(path) { registry.adb = path; saveRegistry(); },
    get store() { return store; },
    get session() { return session; },
    get docs() { return docs; },
    get rules() { return rules; },
    get dir() { return dirOf(registry.active); },
    get active() { return workspace(registry.active); },
    setRules(input) { rules = checkRules(input); proxy.setRules(rules); writeJson(rulesFile(), rules); remember().catch(problem); return rules; },
    // An old session that records again is live from then on.
    async setPaused(paused) { proxy.setPaused(paused); if (!paused) { live = true; await remember(); } },
    async setDoc(key, value) {
      if (!Object.hasOwn(DOCS, key)) throw new Error('Unknown setting');
      const checked = value === null ? undefined : DOCS[key](value);
      await store.call('setDoc', { key, value: checked });
      if (checked === undefined) delete docs[key]; else docs[key] = checked;
      if (key === 'simulation') proxy.setSimulation(checked);
      if (key === 'simulation' || key === 'environments') await remember();
      if (key === 'duplicates') { proxy.setDuplicates(checked); broadcast({ type: 'reload' }); }
      broadcast({ type: 'doc', key, value: checked });
      return checked ?? {};
    },
    setGlobals(vars) { registry.globals = checkEnvironments({ workspace: vars, list: [] }).workspace; saveRegistry(); return registry.globals; },
    setSecret({ env, name, value }) { if (!docs.environments?.list.some((e) => e.id === env)) throw new Error('Save the environment first'); if (!checkEnvironments({ list: [{ id: env, name: 'x', secrets: [name] }] }).list[0].secrets.length) throw new Error(`“${name}” cannot be a variable name`); secrets.set(env, name, value); return { names: secrets.names(), persistent: secrets.persistent }; },
    sessions: () => store.flush().then(() => store.call('sessions')),
    async updateSession({ id, name, description, notes, tags, favorite, archived }) {
      const s = await store.call('updateSession', { id, name: name === undefined ? undefined : text(name, 'a name'), description: description?.slice(0, 2000), notes: notes?.slice(0, 100_000), tags: tags && [...new Set(tags.map((t) => text(t, 'a tag', 40)))], favorite, archived });
      if (id === session?.id) session = s;
      return s;
    },
    async duplicateSession({ id }) { await store.flush(); const s = await store.call('session', id); return store.call('duplicateSession', { id, name: `${s.name} copy` }); },
    sessionSources: (id) => store.flush().then(() => store.call('sourcesOf', id)),
    async deleteSession({ id }) { if (id === session?.id) { await newSession(); } await store.call('deleteSession', id); await guard(); },
    async exportSession(id, redacted) { await store.flush(); const s = await store.call('session', id); if (!s) throw new Error('This session no longer exists'); const path = temp('session.netscope'); await store.call('exportSession', { id, path, redaction: redacted ? redaction() : undefined }); return { path, name: `${fileName(s.name)}.netscope` }; },
    async importSession(path) { try { return await store.call('importSession', { path }); } finally { await unlink(path).catch(() => {}); } },
    async usage() { return { ...await store.call('usage'), ...registry.storage, full }; },
    async setStorage({ saving, maxGb, keepDays }) {
      const max = Number(maxGb), days = Number(keepDays);
      if (!(max >= 0.1 && max <= 1000)) throw new Error('The limit must be between 0.1 and 1000 GB');
      if (!(Number.isInteger(days) && days >= 0 && days <= 3650)) throw new Error('Days must be a whole number, or 0 to keep everything');
      registry.storage = { saving: !!saving, maxGb: max, keepDays: days };
      saveRegistry();
      await guard();
      return registry.storage;
    },
    async cleanup({ days }) { const gone = await store.call('cleanup', { before: Date.now() - Number(days) * DAY, keep: session?.id }); await guard(); return { deleted: gone.length }; },
    async createWorkspace({ name, from }) {
      const w = { id: randomUUID(), name: text(name, 'a name', 80) };
      mkdirSync(dirOf(w.id), { recursive: true, mode: 0o700 });
      if (from) {
        const source = workspace(from);
        await store.flush();
        if (source.id !== registry.active) throw new Error('Switch to the workspace first, then duplicate it');
        await store.call('exportWorkspace', dbOf(w.id));
        writeJson(join(dirOf(w.id), 'rules.json'), rules);
      }
      registry.list.push(w);
      saveRegistry();
      return w;
    },
    // Values of secret variables stay here, and so does the access that agents have through MCP.
    async exportWorkspace({ sessions, redacted }) {
      await store.flush();
      const { name } = workspace(registry.active), { mcp: _, ...shared } = docs, path = temp('workspace.netscope-workspace');
      await store.call('exportWorkspaceFile', { path, name, docs: shared, rules, sessions, redaction: redacted ? redaction() : undefined });
      return { path, name: `${fileName(name)}.netscope-workspace` };
    },
    // What could change traffic starts switched off, as imported rules do.
    async importWorkspace(path) {
      const id = randomUUID();
      try {
        const found = await store.call('readWorkspaceFile', { path }), checked = {};
        for (const [key, value] of Object.entries(found.docs)) if (Object.hasOwn(DOCS, key) && key !== 'mcp') checked[key] = DOCS[key](value);
        if (checked.simulation) checked.simulation.active = '';
        if (Array.isArray(checked.extensions?.list)) checked.extensions.list = checked.extensions.list.map((x) => ({ ...x, enabled: false }));
        const off = checkRules(found.rules ?? []).map((r) => ({ ...r, enabled: false })), name = text(found.name, 'a name', 80), w = { id, name: registry.list.some((x) => x.name === name) ? `${name} (imported)` : name };
        mkdirSync(dirOf(id), { recursive: true, mode: 0o700 });
        await store.call('importWorkspaceFile', { path, to: dbOf(id), docs: checked });
        writeJson(join(dirOf(id), 'rules.json'), off);
        registry.list.push(w);
        saveRegistry();
        broadcast({ type: 'workspaces', ...state().workspace });
        return w;
      } catch (e) { rmSync(dirOf(id), { recursive: true, force: true }); throw e; } finally { await unlink(path).catch(() => {}); }
    },
    updateWorkspace({ id, name, archived }) { const w = workspace(id); if (archived && id === registry.active) throw new Error('Switch to another workspace first'); if (name !== undefined) w.name = text(name, 'a name', 80); if (archived !== undefined) w.archived = !!archived; saveRegistry(); broadcast({ type: 'workspaces', ...state().workspace }); return w; },
    deleteWorkspace({ id }) {
      workspace(id);
      if (id === FIRST) throw new Error('The first workspace cannot be deleted. Delete its sessions instead.');
      if (id === registry.active) throw new Error('Switch to another workspace first');
      rmSync(dirOf(id), { recursive: true, force: true });
      registry.list = registry.list.filter((w) => w.id !== id);
      saveRegistry();
      return state().workspace;
    },
    async addEvents(events) { const ids = await store.call('addEvents', { session: session.id, events }); broadcast({ type: 'events', session: session.id }); return ids; },
    async close() { clearInterval(timer); await finish(); await store.close(); },
  };
}
