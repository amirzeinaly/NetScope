import { $, btn, el, store, toast } from './ui.js';

export async function call(method, path, body) {
  const res = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
export const field = (label, input) => el('label', {}, label, input);
export const area = (value, rows, props = {}) => el('textarea', { className: 'field mono', value, rows, spellcheck: false, ...props });
export const line = (value, props = {}) => el('input', { spellcheck: false, autocomplete: 'off', ...props, value, className: `field mono ${props.className ?? ''}` });

export const bodyPath = (id, part) => `/api/body?id=${encodeURIComponent(id)}&part=${part}`;
export const download = (href, name = '') => el('a', { href, download: name }).click();
export function saveFile(name, text, type = 'application/json') {
  const href = URL.createObjectURL(new Blob([text], { type }));
  download(href, name);
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
export function pickJson(accept, onJson) {
  el('input', { type: 'file', accept, async onchange(e) {
    try {
      const text = await e.target.files[0].text();
      let json;
      try { json = JSON.parse(text); } catch { throw new Error('The file is not valid JSON'); }
      await onJson(json);
    } catch (err) { toast(err.message, { bad: true }); }
  } }).click();
}

export const headersToText = (h) => Object.entries(h ?? {}).flatMap(([k, v]) => [v].flat().map((x) => `${k}: ${x}`)).join('\n');
export function textToHeaders(text) {
  const out = {};
  for (const row of text.split('\n').filter((l) => l.trim())) {
    const at = row.indexOf(':');
    if (at < 1) throw new Error(`Invalid header: ${row}`);
    const name = row.slice(0, at).trim(), value = row.slice(at + 1).trim();
    out[name] = name in out ? [out[name], value].flat() : value;
  }
  return out;
}

export function openDialog(title, fields, submitText, onSubmit) {
  const error = el('p', { className: 'bad', role: 'alert' }), dialog = $('dialog');
  dialog.replaceChildren(el('form', { method: 'dialog', className: 'form' }, el('h1', { textContent: title }), fields, error, el('div', { className: 'bar end' },
    btn('Cancel', () => dialog.close(), { className: 'btn ghost' }),
    btn(submitText, async () => {
      error.textContent = '';
      try { await onSubmit(); dialog.close(); } catch (err) { error.textContent = err.message; }
    }, { className: 'btn primary' }))));
  dialog.showModal();
}

// What the user prefers about the workspace, kept between runs. Never anything from the traffic itself.
const DEFAULTS = { tab: 'Response', body: 'Pretty', svg: 'Preview', part: 'Body', split: false, layout: 'side', solo: false, sidebar: true, wrap: false, textSize: 13, headerWrap: true, rawHeaders: false, closed: [], encoded: false, tls: 'group', follow: true, quick: 'all', filters: {}, recent: [] };
export const prefs = { ...DEFAULTS, ...store.get('workspace', {}) };
// On a Persian or other non-Latin keyboard, the key's place says which shortcut is meant.
export const letter = (e) => (/^[ -~]*$/.test(e.key) ? e.key : e.code.replace(/^Key/, '')).toLowerCase();
export const remember = (change) => { Object.assign(prefs, change); store.set('workspace', prefs); };
export function forgetPreferences() {
  for (const key of ['workspace', 'columns', 'order', 'split', 'key', 'theme']) store.set(key, undefined);
  location.reload();
}
