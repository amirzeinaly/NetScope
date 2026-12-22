// {{variables}} in requests and rules. Shared by the page, the server and the tests.
const PLACE = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)\s*\}\}/gu, NAME = /^[\p{L}_][\p{L}\p{N}_.-]{0,60}$/u;
export const namesIn = (...texts) => [...new Set(texts.flatMap((t) => [...String(t ?? '').matchAll(PLACE)].map((m) => m[1])))];
export const resolve = (text, vars) => String(text ?? '').replace(PLACE, (m, name) => Object.hasOwn(vars, name) ? vars[name] : m);
export const SCOPES = ['workspace', 'environment', 'session'];
const vars = (v) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => { if (!NAME.test(k)) throw new Error(`“${k}” cannot be a variable name`); return [k, String(x)]; }));
export const ENVIRONMENTS = { active: '', workspace: {}, session: {}, list: ['Local', 'Development', 'Staging', 'Production'].map((name) => ({ id: name.toLowerCase(), name, vars: { base_url: '' }, secrets: [], hosts: [], production: name === 'Production' })) };
export function checkEnvironments(input = {}) {
  const ids = new Set(), list = (input.list ?? ENVIRONMENTS.list).map((e) => {
    const id = String(e.id), name = String(e.name ?? '').trim();
    if (!/^[\w-]{1,60}$/.test(id) || ids.has(id)) throw new Error('Invalid environment');
    if (!name) throw new Error('Enter a name for the environment');
    ids.add(id);
    return { id, name: name.slice(0, 60), vars: vars(e.vars), secrets: [...new Set((e.secrets ?? []).map(String))].filter((s) => NAME.test(s)), hosts: (e.hosts ?? []).map((h) => String(h).trim().toLowerCase()).filter(Boolean), production: !!e.production };
  });
  return { active: ids.has(input.active) ? input.active : '', workspace: vars(input.workspace), session: vars(input.session), list };
}
export const activeEnvironment = (e) => e?.list?.find((x) => x.id === e.active);
// The narrowest scope wins: request, session, environment, workspace, global.
export function layers(envs, global = {}, request = {}) { const env = activeEnvironment(envs); return { ...global, ...envs?.workspace, ...env?.vars, ...envs?.session, ...request }; }
export const hostAllowed = (env, host) => !env?.hosts.length || env.hosts.some((h) => host === h || host.endsWith(`.${h}`));
