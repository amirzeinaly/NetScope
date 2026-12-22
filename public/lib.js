export const $ = (id) => document.getElementById(id);

// Captured data is untrusted: it only ever reaches the page as text nodes or input values.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

const ICONS = {
  activity: 'M3 12h4l3-8 4 16 3-8h4', sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', send: 'M21 3 10 14M21 3l-7 18-4-7-7-4z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3', phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2', moon: 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M19 5l-1 1M6 18l-1 1', pause: 'M8 5v14M16 5v14', play: 'M7 4l13 8-13 8z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', download: 'M12 3v12M7 11l5 5 5-5M4 20h16', upload: 'M12 16V4M7 8l5-5 5 5M4 20h16', copy: 'M9 9h11v12H9zM5 15H4V3h11v2',
  pin: 'M12 16v6M7 3h10l-1 7 3 4v2H5v-2l3-4z', up: 'M6 14l6-6 6 6', down: 'M6 10l6 6 6-6', edit: 'M4 20l1-5L16 4l4 4L9 19z', plus: 'M12 5v14M5 12h14',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

let toastTimer;
export function say(text, bad = false) {
  $('toast').textContent = text;
  $('toast').className = bad ? 'bad' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, bad ? 7000 : 3500);
}
export const fail = (err) => say(err.message, true);

export async function call(method, path, body) {
  const res = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

// Runs a click handler with the button disabled, reporting failures in a toast.
export function button(text, onclick, props = {}) {
  return el('button', { type: 'button', ...props, async onclick(e) {
    const b = e.currentTarget;
    e.preventDefault();
    b.disabled = true;
    try { await onclick(); } catch (err) { fail(err); } finally { b.disabled = false; }
  } }, text);
}
export const iconButton = (name, label, onclick, props = {}) => button(icon(name), onclick, { className: 'icon', title: label, ariaLabel: label, ...props });
export const field = (label, input) => el('label', {}, label, input);
export const area = (value, rows) => el('textarea', { value, rows, spellcheck: false });
export const line = (value, props = {}) => el('input', { value, className: 'ltr', spellcheck: false, autocomplete: 'off', ...props });

export async function copy(text) {
  await navigator.clipboard.writeText(text);
  say('Copied');
}
export function download(path) {
  el('a', { href: `/api/${path}`, download: '' }).click();
}

export function saveFile(name, text) {
  const href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
export function pickJson(accept, onJson) {
  el('input', { type: 'file', accept, async onchange(e) {
    try {
      const text = await e.target.files[0].text();
      let json;
      try { json = JSON.parse(text); } catch { throw new Error('The file is not valid JSON'); }
      await onJson(json);
    } catch (err) { fail(err); }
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

// Numbers keep their source text: a plain round trip would turn 100.00 into 100 and round large integers.
const keepNumber = (_, value, { source }) => typeof value === 'number' ? JSON.rawJSON(source) : value;
export const pretty = (text) => { try { return JSON.stringify(JSON.parse(text, keepNumber), null, 2); } catch { return text; } };

const HIGHLIGHT_LIMIT = 300_000, SHOW_LIMIT = 1_000_000;
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
// Colours the already formatted text instead of parsed values, so what is shown is exactly what was sent.
export function codeBlock(raw) {
  const text = pretty(raw), pre = el('pre', { className: 'body', tabIndex: 0 });
  if (text.length > HIGHLIGHT_LIMIT || !/^\s*[[{]/.test(text)) {
    pre.textContent = text.length > SHOW_LIMIT ? `${text.slice(0, SHOW_LIMIT)}\n\n… truncated, use Download for the rest` : text;
    return pre;
  }
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    parts.push(text.slice(last, m.index));
    const type = m[1] ? (m[2] ? 'k' : 's') : /[tfn]/.test(m[0][0]) ? 'b' : 'n';
    parts.push(el('span', { className: type, textContent: m[1] ?? m[0] }), m[2] ?? '');
    last = m.index + m[0].length;
  }
  pre.replaceChildren(...parts, text.slice(last));
  return pre;
}

export const size = (n) => n === undefined ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
export const time = (ms) => ms === undefined ? '' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
export const statusClass = (status) => !status ? 'dim' : status >= 400 ? 'bad' : status >= 300 ? 'warn' : 'ok';
export const headerTable = (headers) => {
  const rows = Object.entries(headers).flatMap(([k, v]) => [v].flat().map((x) => [el('dt', { textContent: k }), el('dd', { textContent: x })]));
  return rows.length ? el('dl', { className: 'kv' }, ...rows) : el('p', { className: 'dim', textContent: 'No headers' });
};
export function card(title, note, content, open = true) {
  return el('details', { className: 'card', open }, el('summary', {}, title, note && el('span', { className: 'dim', textContent: note })), el('div', { className: 'in stack' }, content));
}

export function openDialog(title, fields, submitText, onSubmit) {
  const error = el('p', { className: 'bad', role: 'alert' });
  const form = $('editor').firstElementChild;
  form.replaceChildren(el('h2', { textContent: title }), ...fields, error, el('div', { className: 'bar' },
    button(submitText, async () => {
      try { await onSubmit(); $('editor').close(); } catch (err) { error.textContent = err.message; }
    }, { className: 'primary' }),
    button('Cancel', () => $('editor').close())));
  $('editor').showModal();
}
