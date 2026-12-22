// Request replay: sends captured requests again, one by one, only after the user has seen the list.
import { $, btn, el, icon, number, toast } from './ui.js';
import { call, field, line, prefs, remember, saveFile } from './lib.js';
import { check, empty, head, ms, table } from './kit.js';
import { bodyText, load } from './actions.js';
import { active, now, risky } from './environments.js';
import { diffBody } from './diff.js';
import { showTab } from './shell.js';

let items = [], running = false, stopped = false, gap = 0, stopOnError = true, target = '', approved = new Set();
export function openReplay(list) {
  items = list.filter((e) => e.kind === 'http' && !e.held).map((e) => ({ id: e.id, method: e.method, url: e.url, status: e.status, duration: e.duration, risk: risky(e.method, e.url), on: !risky(e.method, e.url) }));
  if (!items.length) throw new Error('Select HTTP requests first');
  approved = new Set();
  const env = active();
  target = env && !env.production && env.vars.base_url ? env.vars.base_url : prefs.replayBase ?? '';
  showTab('replay');
}
const address = (x) => { const u = new URL(x.url), base = target.trim(); if (!base) return undefined; const b = new URL(base); return b.origin + (b.pathname === '/' ? '' : b.pathname.replace(/\/$/, '')) + u.pathname + u.search; };
async function start() {
  if (!URL.canParse(target)) throw new Error('Enter the base URL of a test server first');
  const host = URL.parse(target).hostname, live = now().list.find((e) => e.production && (e.hosts.includes(host) || URL.parse(e.vars.base_url ?? '')?.hostname === host));
  if (live) throw new Error(`${host} belongs to ${live.name}. Replay only runs against test servers.`);
  const chosen = items.filter((x) => x.on);
  if (!chosen.length) throw new Error('Choose at least one request');
  if (chosen.some((x) => x.risk && !approved.has(x.id))) throw new Error('Confirm each request that changes data first');
  remember({ replayBase: target });
  running = true;
  stopped = false;
  items.forEach((x) => { x.result = undefined; });
  for (const [i, x] of chosen.entries()) {
    if (stopped) break;
    if (i && gap) await new Promise((r) => setTimeout(r, gap));
    x.result = { state: 'Sending…' };
    draw();
    try {
      const e = await load(x), body = e.request.size ? await bodyText(e, 'request', e.request) : '', before = e.response && !e.response.binary && e.response.size ? await bodyText(e, 'response', e.response).catch(() => '') : '';
      const res = await call('POST', 'send', { method: x.method, url: address(x), headers: e.request.headers, body });
      x.result = { status: res.status, duration: res.duration, changes: diffBody(before, res.text ?? '', { dynamic: true }).rows.filter((r) => r.top).length, same: res.status === x.status };
    } catch (err) { x.result = { error: err.message }; }
    if (stopOnError && (x.result.error || x.result.status >= 400)) { stopped = true; toast('Stopped at the first error', { bad: true }); }
  }
  running = false;
  draw();
}
function draw() {
  const page = $('replay');
  if (!items.length) return page.replaceChildren(empty('resend', 'Nothing to replay', 'Select requests in Traffic, then right-click and choose Replay requests.', btn('Go to Traffic', () => showTab('traffic'), { className: 'btn primary' })));
  const base = line(target, { placeholder: 'https://staging.example.com or http://localhost:8080', oninput: (e) => { target = e.target.value; }, onchange: draw }), move = (i, to) => { items.splice(to, 0, ...items.splice(i, 1)); draw(); };
  page.replaceChildren(el('div', { className: 'wide-page' }, head('Replay requests', 'Sends these requests again to a test server. Tokens in the captured headers are sent along.', running ? btn([icon('stop'), 'Stop'], () => { stopped = true; }, { className: 'btn' }) : btn([icon('play'), `Send ${number(items.filter((x) => x.on).length)}`], start, { className: 'btn primary' }), btn('Save report', () => saveFile('replay.json', JSON.stringify(items.map((x) => ({ method: x.method, from: x.url, to: URL.canParse(target) ? address(x) : undefined, before: { status: x.status, duration: x.duration }, after: x.result })), null, 2)), { disabled: !items.some((x) => x.result) })),
    el('div', { className: 'bar wrap' }, field('Base URL', base), field('Wait between (ms)', line(String(gap), { type: 'number', min: 0, onchange: (e) => { gap = Math.max(0, Number(e.target.value) || 0); } })), check('Stop at the first error', stopOnError, (v) => { stopOnError = v; })),
    table({ label: 'Requests to replay', rows: items, columns: [{ id: 'on', label: '', show: (x) => el('input', { type: 'checkbox', checked: x.on, disabled: running, 'aria-label': 'Include', onchange: (e) => { x.on = e.target.checked; draw(); } }) }, { id: 'method', label: 'Method', show: (x) => el('span', { className: `verb ${x.method}`, textContent: x.method }) }, { id: 'to', label: 'Will be sent to', cls: 'mono wide', show: (x) => URL.canParse(target) ? address(x) : new URL(x.url).pathname }, { id: 'risk', label: 'Changes data', show: (x) => x.risk ? x.on ? check(x.risk === 'money' ? 'Money or orders: yes, send it' : 'Yes, send it', approved.has(x.id), (v) => { if (v) approved.add(x.id); else approved.delete(x.id); }) : el('span', { className: x.risk === 'money' ? 'bad' : 'warn', textContent: x.risk === 'money' ? 'Money or orders' : 'Yes' }) : '' }, { id: 'before', label: 'Before', num: true, show: (x) => `${x.status ?? '–'} · ${ms(x.duration)}` }, { id: 'after', label: 'Now', num: true, show: (x) => !x.result ? '' : x.result.error ? el('span', { className: 'bad', textContent: x.result.error }) : x.result.state ?? el('span', { className: x.result.same ? 'ok' : 'bad', textContent: `${x.result.status} · ${ms(x.result.duration)}` }) }, { id: 'diff', label: 'Differences', num: true, show: (x) => x.result?.changes ?? '' }], actions: (x) => { const i = items.indexOf(x); return el('span', {}, btn('↑', () => move(i, i - 1), { className: 'btn small ghost', disabled: !i || running, 'aria-label': 'Move up' }), btn('↓', () => move(i, i + 1), { className: 'btn small ghost', disabled: i === items.length - 1 || running, 'aria-label': 'Move down' })); } })));
}
export const showReplay = draw;
