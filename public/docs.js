// What a workspace remembers on disk: notes, tags, bookmarks and settings. Kept in step with the server.
import { docs } from './docs-state.js';
import { call } from './lib.js';

export { docs };
const listeners = new Map();
export const onDoc = (key, run) => { listeners.set(key, [...(listeners.get(key) ?? []), run]); };
export function setDocs(all) { for (const k of Object.keys(docs)) delete docs[k]; Object.assign(docs, all); for (const list of listeners.values()) list.forEach((run) => run()); }
export function docChanged({ key, value }) { if (value === undefined) delete docs[key]; else docs[key] = value; listeners.get(key)?.forEach((run) => run()); }
export async function saveDoc(key, value) { const saved = await call('POST', 'doc', { key, value }); docChanged({ key, value: value === null ? undefined : saved }); return saved; }
// Changes one item of a record, such as the note of one request. Nothing left means the item goes.
export const saveItem = (key, id, value) => { const next = { ...docs[key] }; if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) delete next[id]; else next[id] = value; return saveDoc(key, next); };
