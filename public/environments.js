// The Environments page: variables for Local, Staging and so on, with secrets that never reach this page again.
import { $, btn, el, icon, iconBtn, menu, toast } from './ui.js';
import { area, call, field, line, openDialog, pickJson, saveFile } from './lib.js';
import { check, head, more, pick, table, tabs } from './kit.js';
import { docs, onDoc, saveDoc } from './docs.js';
import { activeEnvironment, ENVIRONMENTS, hostAllowed, layers, namesIn, resolve } from './variables.js';
import { currentTab, setEnvironment, showTab } from './shell.js';

let globals = {}, secrets = { names: [], persistent: false }, view = 'Environments', compareWith = '';
export const now = () => docs.environments ?? ENVIRONMENTS;
export const active = () => activeEnvironment(now());
export function setVariables(state) { globals = state.globals ?? {}; secrets = state.secrets ?? secrets; drawActive(); }
const save = (change) => saveDoc('environments', { ...now(), ...change });
const drawActive = () => setEnvironment(active()?.name ?? 'No environment', !!active()?.production);
export const activate = (id) => save({ active: id }).then(() => toast(id ? `${active().name} is active` : 'No environment is active'));
export const environmentItems = () => [{ title: 'Environment' }, { label: 'None', checked: !active(), run: () => activate('') }, ...now().list.map((e) => ({ label: e.name, checked: active()?.id === e.id, run: () => activate(e.id) })), '-', { label: 'Manage environments', icon: 'settings', run: () => showTab('environments') }];
const secretNames = (id) => secrets.names.filter((n) => n.startsWith(`${id}/`)).map((n) => n.slice(id.length + 1));
export const known = () => [...new Set([...Object.keys(layers(now(), globals)), ...(active() ? secretNames(active().id) : [])])].sort();
export const unresolved = (...texts) => namesIn(...texts).filter((n) => !known().includes(n));
// What will be sent, with secrets shown only as dots.
export const preview = (text) => resolve(text, { ...layers(now(), globals), ...Object.fromEntries((active() ? secretNames(active().id) : []).map((n) => [n, '••••••'])) });
const toText = (vars) => Object.entries(vars ?? {}).map(([k, v]) => `${k}=${v}`).join('\n'), toVars = (text) => Object.fromEntries(text.split('\n').filter((l) => l.trim()).map((l) => { const at = l.indexOf('='); if (at < 1) throw new Error(`Write name=value: ${l}`); return [l.slice(0, at).trim(), l.slice(at + 1).trim()]; }));
function edit(e) {
  const name = line(e?.name ?? ''), vars = area(toText(e?.vars), 6, { placeholder: 'base_url=https://staging.example.com' }), hosts = area((e?.hosts ?? []).join('\n'), 3, { placeholder: 'staging.example.com' });
  let production = !!e?.production;
  openDialog(e?.id ? 'Edit environment' : 'New environment', [field('Name', name), field('Variables, one name=value per line', vars), field('Hosts its secrets may be sent to, one per line, subdomains included (empty: any)', hosts), check('This is production', production, (v) => { production = v; }, 'Asks before sending anything that changes data')], 'Save', () => { const next = { id: e?.id ?? `env-${Date.now()}`, name: name.value, vars: toVars(vars.value), secrets: e?.secrets ?? [], hosts: hosts.value.split(/[\s,]+/).filter(Boolean), production }; return save({ list: e?.id ? now().list.map((x) => x.id === e.id ? next : x) : [...now().list, next] }); });
}
function editSecret(e) {
  const name = line('', { placeholder: 'access_token', list: 'secret-names' }), value = el('input', { type: 'password', className: 'field mono', autocomplete: 'new-password' });
  openDialog(`Secret for ${e.name}`, [el('p', { className: 'dim', textContent: secrets.persistent ? 'Encrypted by the system for your user. It is never shown again, only replaced.' : 'NetScope runs without the desktop app here, so secrets are kept in memory and gone when it closes.' }), field('Name', name), field('Value (empty deletes it)', value), el('datalist', { id: 'secret-names' }, secretNames(e.id).map((n) => el('option', { value: n })))], 'Save', async () => { if (!docs.environments) await save({}); secrets = await call('POST', 'secret', { env: e.id, name: name.value.trim(), value: value.value }); showEnvironments(); });
}
function scopeEditor(label, note, vars, onSave) { const text = area(toText(vars), 6, { 'aria-label': label }); return el('section', { className: 'form' }, el('h2', { textContent: label }), el('p', { className: 'dim', textContent: note }), text, el('div', {}, btn('Save', () => onSave(toVars(text.value)).then(() => toast('Saved')), { className: 'btn' }))); }
function compareView() {
  const [a, b] = [active() ?? now().list[0], now().list.find((e) => e.id === compareWith) ?? now().list.find((e) => e !== active()) ?? now().list[0]], names = [...new Set([a, b].flatMap((e) => [...Object.keys(e.vars), ...secretNames(e.id)]))].sort(), show = (e, n) => secretNames(e.id).includes(n) ? 'Secret' : e.vars[n];
  return [el('div', { className: 'bar' }, el('b', { textContent: a.name }), 'and', pick('Compare with', now().list.map((e) => [e.id, e.name]), b.id, (v) => { compareWith = v; showEnvironments(); })), table({ label: 'Environment comparison', rows: names, none: 'Neither has variables', columns: [{ id: 'n', label: 'Variable', cls: 'mono', value: (n) => n }, ...[a, b].map((e, i) => ({ id: `v${i}`, label: e.name, cls: 'mono wide', show: (n) => show(e, n) ?? el('span', { className: 'warn', textContent: 'Missing' }) })), { id: 's', label: '', show: (n) => show(a, n) === show(b, n) && show(a, n) !== 'Secret' ? el('span', { className: 'dim', textContent: 'Same' }) : '' }] })];
}
export function showEnvironments() {
  const list = now().list, envs = () => table({ label: 'Environments', rows: list, onOpen: (e) => activate(e.id).catch((x) => toast(x.message, { bad: true })), columns: [{ id: 'name', label: 'Name', value: (e) => e.name, show: (e) => el('span', {}, `${e.name} `, e.id === active()?.id && el('span', { className: 'tag on', textContent: 'Active' }), e.production && el('span', { className: 'tag warn', textContent: 'Production' })) }, { id: 'vars', label: 'Variables', cls: 'mono wide', show: (e) => Object.entries(e.vars).map(([k, v]) => `${k}=${v || '(empty)'}`).join('  ') }, { id: 'secrets', label: 'Secrets', cls: 'mono', show: (e) => secretNames(e.id).join(', ') }, { id: 'hosts', label: 'Secrets go to', show: (e) => e.hosts.join(', ') || 'Any host' }], actions: (e) => more(() => [{ label: 'Make active', icon: 'check', run: () => activate(e.id) }, { label: 'Edit…', icon: 'edit', run: () => edit(e) }, { label: 'Add or replace a secret…', icon: 'lock', run: () => editSecret(e) }, { label: 'Duplicate…', icon: 'copy', run: () => edit({ ...e, id: undefined, name: `${e.name} copy` }) }, '-', { label: 'Delete', icon: 'trash', danger: true, run: async () => { for (const n of secretNames(e.id)) secrets = await call('POST', 'secret', { env: e.id, name: n, value: '' }); await save({ list: list.filter((x) => x !== e) }); } }]) });
  const content = view === 'Environments' ? [envs()] : view === 'Compare' ? compareView() : [el('div', { className: 'charts' }, scopeEditor('Session', 'Only for now, wins over the environment.', now().session, (session) => save({ session })), scopeEditor('Workspace', 'For everything in this workspace.', now().workspace, (workspace) => save({ workspace })), scopeEditor('Global', 'For all workspaces.', globals, async (v) => { globals = await call('POST', 'globals', v); }))];
  $('environments').replaceChildren(el('div', { className: 'wide-page' }, head('Environments', 'Write {{name}} in Send, rules and scenarios. Session wins over environment, then workspace, then global.', btn('Import', () => pickJson('.json', async (j) => { const got = j?.list ? j.list : j?.values ? [{ id: `env-${Date.now()}`, name: j.name ?? 'Imported', vars: Object.fromEntries(j.values.filter((v) => v.type !== 'secret').map((v) => [v.key, v.value])) }] : undefined; if (!got) throw new Error('This is not an environment file'); await save({ list: [...list, ...got.map((e, i) => ({ ...e, id: `env-${Date.now()}-${i}` }))] }); }), { className: 'btn ghost' }), btn('Export', () => saveFile('netscope-environments.json', JSON.stringify({ list: list.map(({ secrets: _, ...e }) => e) }, null, 2)), { className: 'btn ghost', 'data-tip': 'Secrets are never exported' }), btn([icon('plus'), 'New environment'], () => edit(), { className: 'btn primary' })), tabs('Variables', ['Environments', 'Other scopes', 'Compare'], view, (v) => { view = v; showEnvironments(); }), content));
}
const CHANGES = /^(POST|PUT|PATCH|DELETE)$/i, SENSITIVE = /withdraw|transfer|payment|\bpay\b|order|purchase|buy|sell|trade|convert|charge|deposit|wallet.*(send|move)|refund|settle/i;
export const risky = (method, url) => CHANGES.test(method) ? SENSITIVE.test(URL.parse(url)?.pathname ?? url) ? 'money' : 'change' : undefined;
// Resolves once the user agrees. Used wherever something that changes data could reach production.
export function confirmSend(method, url) {
  const env = active(), at = URL.parse(preview(url))?.hostname ?? '', live = now().list.some((e) => e.production && (e === env || (e.hosts.length && hostAllowed(e, at)))), risk = risky(method, url);
  if (!risk || !live) return Promise.resolve(true);
  return new Promise((done) => { let sent = false; openDialog('Send to production?', [el('p', { className: 'mono wrap-any', textContent: `${method} ${preview(url)}` }), el('p', { className: 'bad', textContent: risk === 'money' ? 'This looks like it moves money or places an order. It will really happen.' : 'This request changes data in production.' })], 'Send it', () => { sent = true; }); $('dialog').addEventListener('close', () => done(sent), { once: true }); });
}
export function initEnvironments() { onDoc('environments', () => { drawActive(); if (currentTab() === 'environments') showEnvironments(); }); }
