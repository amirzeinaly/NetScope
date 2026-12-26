// The traffic as a tree of domains, hosts and the first parts of their paths. Pure functions.
const SECOND_LEVEL = /^(co|com|org|net|gov|ac|edu)\.[a-z]{2}$/, DEPTH = 3, MAX_CHILDREN = 200;
export function domainOf(host) {
  const name = host.replace(/:\d+$/, ''), parts = name.split('.');
  if (/^[\d.]+$/.test(name) || name.startsWith('[') || parts.length < 3) return name;
  return parts.slice(SECOND_LEVEL.test(parts.slice(-2).join('.')) ? -3 : -2).join('.');
}
// The folders a request is in: "/api/v3/user?x" is in "/api", "/api/v3" and "/api/v3/user".
const folders = (path) => { const parts = path.split('?')[0].split('/').filter(Boolean).slice(0, DEPTH); return parts.map((name, i) => ({ name: `/${name}`, path: `/${parts.slice(0, i + 1).join('/')}` })); };
export function buildTree(entries) {
  const root = { children: new Map() };
  const step = (at, name, place, e) => {
    let next = at.children.get(name);
    if (!next) { if (at.children.size >= MAX_CHILDREN) { at.more = true; return undefined; } at.children.set(name, next = { name, place, count: 0, failed: 0, children: new Map() }); }
    next.count++;
    if (e.failed) next.failed++;
    return next;
  };
  for (const e of entries) {
    if (!e.host) continue;
    const domain = domainOf(e.host);
    let at = step(root, domain, { domain }, e);
    // A domain with one host of the same name would only repeat itself.
    if (at && e.host !== domain) at = step(at, e.host, { host: e.host }, e);
    if (at && e.path) for (const f of folders(e.path)) { at = step(at, f.name, { host: e.host, path: f.path }, e); if (!at) break; }
  }
  const sorted = (n) => [...n.children.values()].map((c) => ({ ...c, children: sorted(c) })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
  return sorted(root);
}
export const labelOf = ({ domain, host, path = '' }) => domain ? `*.${domain}` : host + path;
export function inPlace({ domain, host, path }) {
  if (domain) return (e) => !!e.host && domainOf(e.host) === domain;
  if (!path) return (e) => e.host === host;
  return (e) => { if (e.host !== host) return false; const p = `/${e.path.split('?')[0].split('/').filter(Boolean).join('/')}`; return p === path || p.startsWith(`${path}/`); };
}

/* Tags are kept with the notes. No new name removes the tag, and a name that exists joins the two. */
export function renameTag(notes, from, to) {
  return Object.fromEntries(Object.entries(notes ?? {}).map(([id, n]) => {
    if (!n.tags?.includes(from)) return [id, n];
    const tags = [...new Set(n.tags.flatMap((t) => t === from ? (to ? [to] : []) : [t]))];
    return [id, { ...n, tags: tags.length ? tags : undefined }];
  }).filter(([, n]) => n.text || n.tags?.length));
}
