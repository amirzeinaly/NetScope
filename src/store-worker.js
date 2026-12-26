// Keeps sessions on disk with Node's own SQLite. Runs next to the proxy, which never waits for the disk.
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isUtf8 } from 'node:buffer';
import { parentPort } from 'node:worker_threads';
import { createRedactor } from '../public/redact.js';

const VERSION = 1, APP_ID = 0x4e657453, WORKSPACE_ID = 0x4e657457, SEARCH_ROWS = 200;
const NAME = '$name', RULES = '$rules', AS_IS = [NAME, 'redaction', 'protobuf'], UUID = /^[0-9a-f-]{36}$/;
// One entry per version. A database from an older NetScope gets the missing ones, in order.
const MIGRATIONS = [`
  create table session(id text primary key, name text not null, description text not null default '', started integer not null, ended integer, tags text not null default '[]', notes text not null default '', favorite integer not null default 0, archived integer not null default 0, meta text not null default '{}');
  create table entry(session text not null references session(id) on delete cascade, id text not null, n integer not null, started integer not null, summary text not null, detail text not null, primary key(session, id)) without rowid;
  create index entry_order on entry(session, n);
  create table body(session text not null, entry text not null, part text not null, data blob not null, primary key(session, entry, part), foreign key(session, entry) references entry(session, id) on delete cascade);
  create table event(id integer primary key, session text not null references session(id) on delete cascade, at integer not null, kind text not null, data text not null, file blob);
  create index event_time on event(session, at);
  create table doc(key text primary key, value text not null);`];

let db, file;
const all = (sql, ...args) => db.prepare(sql).all(...args), one = (sql, ...args) => db.prepare(sql).get(...args), run = (sql, ...args) => db.prepare(sql).run(...args);
function transaction(work) { db.exec('begin'); try { const out = work(); db.exec('commit'); return out; } catch (e) { db.exec('rollback'); throw e; } }
function migrate(target) {
  const { user_version: from } = target.prepare('pragma user_version').get();
  if (from > VERSION) throw new Error('This data was written by a newer NetScope');
  for (let v = from; v < VERSION; v++) { target.exec('begin'); target.exec(MIGRATIONS[v]); target.exec(`pragma user_version = ${v + 1}; pragma application_id = ${APP_ID}; commit`); }
}
function connect(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const next = new DatabaseSync(path);
  next.exec('pragma journal_mode = wal; pragma synchronous = normal; pragma foreign_keys = on; pragma auto_vacuum = incremental; pragma trusted_schema = off');
  try { migrate(next); } catch (e) { next.close(); throw e; }
  try { chmodSync(path, 0o600); } catch { /* not every file system has permissions */ }
  return next;
}
const sessionOf = (row) => row && { ...row, tags: JSON.parse(row.tags), meta: JSON.parse(row.meta), favorite: !!row.favorite, archived: !!row.archived };
const LIST = `select s.*, count(e.id) requests, sum(json_extract(e.summary, '$.status') is not null) responses, sum(json_extract(e.summary, '$.error') is not null or json_extract(e.summary, '$.status') >= 400) errors, max(e.started) last from session s left join entry e on e.session = s.id`;
const FIELDS = ['name', 'description', 'notes', 'favorite', 'archived', 'ended', 'tags', 'meta'];

/* Files to share. `kind` tells a session from a workspace. */
const redactorOf = (r) => r && createRedactor(r.settings, r.secrets);
function writeFile(path, kind, fill) {
  rmSync(path, { force: true });
  const out = connect(path);
  try { out.exec('begin'); fill(out); out.exec(`commit; pragma application_id = ${kind}; pragma wal_checkpoint(truncate); pragma journal_mode = delete`); } finally { out.close(); }
}
function readFile(path, kind, what, read) {
  const wrong = new Error(`This is not a NetScope ${what} file`);
  let from;
  try {
    from = new DatabaseSync(path, { readOnly: true });
    from.exec('pragma trusted_schema = off');
    if (from.prepare('pragma application_id').get().application_id !== kind) throw wrong;
    if (from.prepare('pragma user_version').get().user_version > VERSION) throw new Error('This file was written by a newer NetScope');
    return read(from);
  } catch (e) { throw /not a database/.test(e.message) ? wrong : e; } finally { from?.close(); }
}
function copyOut(out, id, r) {
  const s = one('select * from session where id = ?', id), text = (v) => r ? r.text(v) : v;
  out.prepare('insert into session values(?,?,?,?,?,?,?,?,?,?)').run(s.id, s.name, text(s.description), s.started, s.ended ?? Date.now(), s.tags, text(s.notes), s.favorite, s.archived, text(s.meta));
  const putE = out.prepare('insert into entry values(?,?,?,?,?,?)'), putB = out.prepare('insert into body values(?,?,?,?)'), putV = out.prepare('insert into event(session, at, kind, data, file) values(?,?,?,?,?)');
  for (const e of db.prepare('select * from entry where session = ?').iterate(id)) {
    if (!r) { putE.run(e.session, e.id, e.n, e.started, e.summary, e.detail); continue; }
    const summary = JSON.parse(e.summary);
    putE.run(e.session, e.id, e.n, e.started, JSON.stringify({ ...summary, url: r.url(summary.url) }), JSON.stringify(r.entry({ url: '', ...JSON.parse(e.detail) })));
  }
  for (const b of db.prepare('select * from body where session = ?').iterate(id)) { const data = Buffer.from(b.data); putB.run(b.session, b.entry, b.part, r && isUtf8(data) ? Buffer.from(r.text(data.toString())) : data); }
  // Pictures cannot be redacted, so a redacted file has none.
  for (const v of db.prepare('select * from event where session = ?').iterate(id)) if (!r || !v.file) putV.run(v.session, v.at, v.kind, text(v.data), v.file);
}
function copyIn(from, to, s, id) {
  for (const v of [s.tags, s.meta]) JSON.parse(v);
  to.prepare('insert into session values(?,?,?,?,?,?,?,?,?,?)').run(id, s.name, s.description, s.started, s.ended ?? s.started, s.tags, s.notes, s.favorite, s.archived, s.meta);
  const e = to.prepare('insert into entry values(?,?,?,?,?,?)'), b = to.prepare('insert into body values(?,?,?,?)'), v = to.prepare('insert into event(session, at, kind, data, file) values(?,?,?,?,?)');
  for (const r of from.prepare('select * from entry where session = ?').iterate(s.id)) { JSON.parse(r.summary); JSON.parse(r.detail); e.run(id, r.id, r.n, r.started, r.summary, r.detail); }
  for (const r of from.prepare('select * from body where session = ?').iterate(s.id)) b.run(id, r.entry, r.part, r.data);
  for (const r of from.prepare('select * from event where session = ?').iterate(s.id)) { JSON.parse(r.data); v.run(id, r.at, r.kind, r.data, r.file); }
}

const ops = {
  open(path) { const next = connect(path); db?.close(); file = path; db = next; return { recovered: all('select id from session where ended is null').map((r) => r.id) }; },
  close() { db?.close(); db = undefined; },
  createSession({ id = randomUUID(), name, started = Date.now(), meta = {}, description = '' }) { run('insert into session(id, name, started, meta, description) values(?,?,?,?,?)', id, name, started, JSON.stringify(meta), description); return ops.session(id); },
  session: (id) => sessionOf(one(`${LIST} where s.id = ? group by s.id`, id)),
  sessions() {
    const events = Object.groupBy(all('select session, kind, count(*) n from event group by session, kind'), (r) => r.session);
    return all(`${LIST} group by s.id order by s.started desc`).map((r) => ({ ...sessionOf(r), events: Object.fromEntries((events[r.id] ?? []).map((x) => [x.kind, x.n])) }));
  },
  updateSession({ id, ...change }) {
    for (const [k, v] of Object.entries(change)) if (FIELDS.includes(k) && v !== undefined) run(`update session set ${k} = ? where id = ?`, typeof v === 'boolean' ? Number(v) : v && typeof v === 'object' ? JSON.stringify(v) : v, id);
    return ops.session(id);
  },
  deleteSession(id) { run('delete from session where id = ?', id); db.exec('pragma incremental_vacuum'); },
  duplicateSession({ id, name }) {
    const next = randomUUID();
    transaction(() => {
      run('insert into session select ?, ?, description, started, coalesce(ended, ?), tags, notes, 0, 0, meta from session where id = ?', next, name, Date.now(), id);
      run('insert into entry select ?, id, n, started, summary, detail from entry where session = ?', next, id);
      run('insert into body select ?, entry, part, data from body where session = ?', next, id);
      run('insert into event(session, at, kind, data, file) select ?, at, kind, data, file from event where session = ?', next, id);
    });
    return ops.session(next);
  },
  // A request changes a few times while it runs. Only its latest state is written, and each body once.
  save({ session, entries }) {
    const put = db.prepare('insert into entry values(?,?,?,?,?,?) on conflict(session, id) do update set summary = excluded.summary, detail = excluded.detail'), body = db.prepare('insert or replace into body values(?,?,?,?)');
    transaction(() => { for (const e of entries) { put.run(session, e.id, e.n, e.started, e.summary, e.detail); for (const [part, data] of Object.entries(e.bodies)) body.run(session, e.id, part, data); } });
  },
  remove({ session, ids }) { const q = db.prepare('delete from entry where session = ? and id = ?'); transaction(() => { for (const id of ids) q.run(session, id); }); },
  entries: ({ session, limit = 100_000 }) => all('select summary, detail from (select * from entry where session = ? order by n desc limit ?) order by n', session, limit),
  summaries: (session) => all('select summary from entry where session = ? order by n', session).map((r) => JSON.parse(r.summary)),
  entry({ session, id }) { const row = one('select summary, detail from entry where session = ? and id = ?', session, id); return row && { ...row, bodies: Object.fromEntries(all('select part, data from body where session = ? and entry = ?', session, id).map((b) => [b.part, b.data])) }; },
  body: ({ session, id, part }) => one('select data from body where session = ? and entry = ? and part = ?', session, id, part)?.data,
  search({ session, part, text, ids }) {
    const wanted = text.toLowerCase(), only = ids && new Set(ids), found = [];
    for (const r of db.prepare('select entry, data from body where session = ? and part = ?').iterate(session, part)) { if (only && !only.has(r.entry)) continue; const b = Buffer.from(r.data); if (isUtf8(b) && b.toString().toLowerCase().includes(wanted)) found.push(r.entry); }
    return found;
  },
  // Everything in this workspace that contains a text, newest first, a page at a time.
  find({ text, regex, matchCase, sessions, limit = 50, offset = 0, from = 0, to = Number.MAX_SAFE_INTEGER, redaction, where = ['url', 'headers', 'request', 'response', 'messages', 'events'] }) {
    const test = regex ? new RegExp(text, matchCase ? 'u' : 'iu') : undefined, wanted = matchCase ? text : text.toLowerCase(), out = [];
    const at = (s) => { if (test) { const m = test.exec(s); return m ? [m.index, m[0].length] : undefined; } const i = (matchCase ? s : s.toLowerCase()).indexOf(wanted); return i < 0 ? undefined : [i, wanted.length]; };
    // Hidden before searching, not after: a piece cut out of a secret no longer looks like one, and a search must not confirm a guess.
    const r8 = redaction && createRedactor(redaction.settings, redaction.secrets), clean = (t) => r8 ? r8.text(t) : t;
    const snippet = (s, [i, n]) => ({ before: s.slice(Math.max(0, i - 60), i), match: s.slice(i, i + Math.min(n, 200)), after: s.slice(i + n, i + n + 90) });
    let skipped = 0, scanned = 0;
    const hit = (h) => { if (skipped < offset) { skipped++; return false; } out.push(h); return out.length > limit; };
    const pick = sessions ? `and session in (${sessions.map(() => '?').join()})` : '', args = [from, to, ...(sessions ?? [])];
    const bodies = db.prepare('select part, data from body where session = ? and entry = ?');
    outer: for (const r of db.prepare(`select session, id, started, summary, detail from entry where started between ? and ? ${pick} order by started desc`).iterate(...args)) {
      if (++scanned % SEARCH_ROWS === 0 && stopped()) return { cancelled: true };
      const s = JSON.parse(r.summary), d = JSON.parse(r.detail), base = { session: r.session, id: r.id, at: r.started, method: s.method, url: r8 ? r8.url(s.url) : s.url, status: s.status };
      const texts = [];
      if (where.includes('url')) texts.push(['URL', base.url]);
      if (where.includes('headers')) for (const [name, m] of [['Request headers', d.request], ['Response headers', d.response]]) if (m) texts.push([name, Object.entries(m.headers).map(([k, v]) => `${k}: ${r8 ? r8.header(k, v) : v}`).join('\n')]);
      if (where.includes('messages') && d.messages) for (const m of d.messages) texts.push(['WebSocket message', clean(m.text)]);
      if (where.includes('request') || where.includes('response')) for (const b of bodies.all(r.session, r.id)) if (where.includes(b.part)) { const data = Buffer.from(b.data); if (isUtf8(data)) texts.push([b.part === 'request' ? 'Request body' : 'Response body', clean(data.toString())]); }
      for (const [place, content] of texts) { const m = at(content); if (m) { if (hit({ ...base, place, ...snippet(content, m) })) break outer; break; } }
    }
    if (where.includes('events') && out.length <= limit) for (const r of db.prepare(`select id, session, at, kind, data from event where at between ? and ? ${pick} order by at desc`).iterate(...args)) { const { text: t = '', tag = '' } = JSON.parse(r.data), content = clean(tag ? `${tag}: ${t}` : t), m = at(content); if (m && hit({ session: r.session, event: r.id, at: r.at, place: { log: 'Logcat', marker: 'Marker', note: 'Note' }[r.kind] ?? r.kind, ...snippet(content, m) })) break; }
    return { results: out.slice(0, limit), more: out.length > limit };
  },
  addEvents({ session, events }) { const q = db.prepare('insert into event(session, at, kind, data, file) values(?,?,?,?,?)'); return transaction(() => events.map((e) => Number(q.run(session, e.at, e.kind, JSON.stringify(e.data ?? {}), e.file ?? null).lastInsertRowid))); },
  events({ session, kinds, from = 0, to = Number.MAX_SAFE_INTEGER, limit = 5000 }) { return all(`select id, at, kind, data, length(file) size from event where session = ? and at between ? and ? ${kinds ? `and kind in (${kinds.map(() => '?').join()})` : ''} order by at limit ?`, session, from, to, ...(kinds ?? []), limit).map((r) => ({ ...r, data: JSON.parse(r.data) })); },
  eventFile: (id) => one('select kind, data, file from event where id = ?', id),
  updateEvent({ id, data }) { run('update event set data = ? where id = ?', JSON.stringify(data), id); },
  deleteEvent(id) { run('delete from event where id = ?', id); },
  doc: (key) => { const r = one('select value from doc where key = ?', key); return r && JSON.parse(r.value); },
  docs: () => Object.fromEntries(all('select key, value from doc').map((r) => [r.key, JSON.parse(r.value)])),
  setDoc({ key, value }) { if (value === undefined) run('delete from doc where key = ?', key); else run('insert into doc values(?,?) on conflict do update set value = excluded.value', key, JSON.stringify(value)); },
  usage() {
    const size = ['', '-wal'].reduce((n, end) => { try { return n + statSync(file + end).size; } catch { return n; } }, 0);
    return { file, size, bodies: one('select coalesce(sum(length(data)), 0) n from body').n, media: one('select coalesce(sum(length(file)), 0) n from event').n, sessions: all('select s.id, s.name, s.started, s.favorite, (select coalesce(sum(length(summary) + length(detail)), 0) from entry where session = s.id) + (select coalesce(sum(length(data)), 0) from body where session = s.id) + (select coalesce(sum(length(file)), 0) from event where session = s.id) size from session s order by size desc') };
  },
  cleanup({ before, keep }) {
    const gone = all('select id, name from session where started < ? and favorite = 0 and id is not ?', before, keep ?? null);
    transaction(() => gone.forEach((s) => run('delete from session where id = ?', s.id)));
    db.exec('pragma incremental_vacuum; pragma wal_checkpoint(truncate)');
    return gone;
  },
  // A session file is a small database of its own, so its size does not matter.
  exportSession({ id, path, redaction }) { writeFile(path, APP_ID, (out) => copyOut(out, id, redactorOf(redaction))); },
  importSession({ path }) {
    const id = randomUUID();
    readFile(path, APP_ID, 'session', (from) => {
      const s = from.prepare('select * from session').get();
      if (!s) throw new Error('The file has no session');
      transaction(() => copyIn(from, db, { ...s, favorite: 0, archived: 0 }, id));
    });
    return ops.session(id);
  },
  // A rule may hold a whole JSON body as text, so texts are cleaned on their own first. Rules and the name are kept as documents of the file. Its other documents are the ones the workspace has.
  exportWorkspaceFile({ path, name, docs, rules, sessions, redaction }) {
    const r = redactorOf(redaction), clean = (key, value) => r && !AS_IS.includes(key) ? r.text(JSON.stringify(value, (_, v) => typeof v === 'string' && /^\s*[[{]/.test(v) ? r.text(v) : v)) : JSON.stringify(value);
    writeFile(path, WORKSPACE_ID, (out) => {
      const put = out.prepare('insert into doc values(?,?)');
      for (const [key, value] of Object.entries({ ...docs, [NAME]: name, [RULES]: rules })) put.run(key, clean(key, value));
      if (sessions) for (const s of all('select id from session order by started')) copyOut(out, s.id, r);
    });
  },
  readWorkspaceFile({ path }) {
    return readFile(path, WORKSPACE_ID, 'workspace', (from) => {
      const { [NAME]: name, [RULES]: rules, ...docs } = Object.fromEntries(from.prepare('select key, value from doc').all().map((r) => [r.key, JSON.parse(r.value)]));
      return { name, rules, docs };
    });
  },
  // Rows are copied into a new database, because the file itself could bring its own triggers and views.
  importWorkspaceFile({ path, to, docs }) {
    readFile(path, WORKSPACE_ID, 'workspace', (from) => writeFile(to, APP_ID, (out) => {
      const put = out.prepare('insert into doc values(?,?)');
      for (const [key, value] of Object.entries(docs)) put.run(key, JSON.stringify(value));
      for (const s of from.prepare('select * from session').all()) copyIn(from, out, s, UUID.test(s.id) ? s.id : randomUUID());
    }));
  },
  sourcesOf: (id) => all("select json_extract(summary, '$.source.device') device, json_extract(summary, '$.source.app') app, count(*) requests from entry where session = ? group by 1, 2 order by 3 desc limit 50", id),
  exportWorkspace(path) { rmSync(path, { force: true }); db.prepare('vacuum into ?').run(path); },
};
// Lets a long search stop as soon as a newer one is asked for.
let flag;
const stopped = () => !!flag && Atomics.load(flag, 0) === 1;
parentPort.on('message', ({ id, op, args, stop }) => {
  flag = stop && new Int32Array(stop);
  try { parentPort.postMessage({ id, result: ops[op](args) }); } catch (e) { parentPort.postMessage({ id, error: e.message }); }
});
