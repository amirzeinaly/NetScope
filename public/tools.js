// The Data tools page, and the table and query views of the JSON viewer.
import { $, btn, copy, el, icon, iconBtn, menu, number } from './ui.js';
import { area, line, prefs, remember, saveFile } from './lib.js';
import { empty, pick, plural, table } from './kit.js';
import { base64Decode, base64Encode, byteSize, cellText, decimals, describeMoment, findRows, formatNumber, htmlDecode, jsonPath, momentOf, tidyJson, toCsv, toDecimal, unicodeEscape, unicodeUnescape, urlDecode } from './convert.js';
import { parseExact, typeOf } from './diff.js';
import { decoders, formatters, runDecoder, runFormatter } from './extensions.js';
import { Viewer, viewerTools } from './viewer.js';
import { showTab } from './shell.js';

const TIMES = (s) => { const at = momentOf(s); if (!at) throw new Error('Enter Unix seconds, milliseconds or an ISO date'); const m = describeMoment(at); return `ISO 8601:     ${m.iso}\nLocal:        ${m.local}\nJalali:       ${m.jalali}\nSeconds:      ${m.seconds}\nMilliseconds: ${m.milliseconds}`; };
const NUMBERS = (s) => { const d = toDecimal(s.trim()); return `Decimal:        ${d}\nWith commas:    ${formatNumber(d)}\nDecimal places: ${decimals(d)}\nDigits:         ${d.replace(/\D/g, '').replace(/^0+/, '').length}`; };
const TOOLS = { 'Format JSON': (s) => tidyJson(s), 'Minify JSON': (s) => tidyJson(s, { minify: true }), 'Sort JSON keys': (s) => tidyJson(s, { sort: true }), 'Remove nulls': (s) => tidyJson(s, { dropNull: true }), 'Remove nulls and empty values': (s) => tidyJson(s, { dropNull: true, dropEmpty: true }), 'Base64 encode': base64Encode, 'Base64 decode': base64Decode, 'URL encode': encodeURIComponent, 'URL decode': urlDecode, 'Unicode escape': unicodeEscape, 'Unicode unescape': unicodeUnescape, 'HTML entities decode': htmlDecode, 'Date and time': TIMES, Number: NUMBERS, 'Byte size': byteSize };
const all = () => ({ ...TOOLS, ...Object.fromEntries(formatters().map((x) => [x.name, (s) => runFormatter(x, s)])), ...Object.fromEntries(decoders().map((x) => [x.name, (s) => runDecoder(x, s)])) });
let input = '', tool = prefs.tool ?? 'Format JSON', viewer;
function preview(text) {
  const t = text.trim();
  if (/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$|^(rgb|hsl|oklch)a?\([\d\s.,%/a-z-]+\)$/i.test(t)) { const box = el('div', { className: 'swatch' }); box.style.background = t; return box; }
  const image = /^data:image\/(png|jpeg|gif|webp|avif);base64,([A-Za-z\d+/=\s]+)$/.exec(t) ?? (/^(iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/.test(t) ? [t, { i: 'png', '/': 'jpeg', R: t[1] === '0' ? 'gif' : 'webp' }[t[0]], t] : undefined);
  if (!image) return undefined;
  try { const src = URL.createObjectURL(new Blob([Uint8Array.from(atob(image[2].replace(/\s/g, '')), (c) => c.charCodeAt(0))], { type: `image/${image[1]}` })); return el('img', { src, alt: 'Preview', onload: () => URL.revokeObjectURL(src) }); } catch { return undefined; }
}
export function useTool(text, name) { input = text; if (name) tool = name; showTab('tools'); }
export function showTools() {
  const page = $('tools'), source = area(input, 12, { placeholder: 'Paste text here', 'aria-label': 'Input', dir: 'auto' }), result = el('div', { className: 'pane tool-out' }), look = el('div', { className: 'tool-preview' });
  if (!all()[tool]) tool = 'Format JSON';
  const run = () => {
    input = source.value;
    viewer?.destroy();
    viewer = undefined;
    look.replaceChildren(...[preview(input)].filter(Boolean));
    if (!input.trim()) return result.replaceChildren(empty('tools', 'The result appears here', 'Nothing you paste leaves this computer.'));
    try {
      const out = all()[tool](input);
      viewer = new Viewer(out, /^\s*[[{]/.test(out) ? tool === 'Minify JSON' ? 'text' : 'json' : 'text');
      const { strip, buttons } = viewerTools(viewer, { full: () => { result.classList.toggle('full'); viewer.node.focus(); }, copyText: () => out });
      result.replaceChildren(el('div', { className: 'sub' }, el('span', { className: 'dim small', textContent: `${number(out.length)} characters` }), el('div', { className: 'tools' }, buttons)), strip, viewer.node);
    } catch (e) { result.replaceChildren(el('p', { className: 'bad pad', role: 'alert', textContent: e.message })); }
  };
  source.oninput = run;
  page.replaceChildren(el('div', { className: 'tool-page' }, el('div', { className: 'toolbar2' }, pick('Tool', Object.keys(all()), tool, (v) => { tool = v; remember({ tool: v }); run(); }), btn('Use the result as input', () => { if (!viewer) throw new Error('There is no result yet'); source.value = viewer.text; run(); }), btn('Clear', () => { source.value = ''; run(); source.focus(); }, { className: 'btn ghost' })), el('div', { className: 'tool-body' }, el('div', { className: 'tool-in' }, source, look), result)));
  run();
}

/* Table and query views for a JSON body */
export function jsonTable(text) {
  const parsed = parseExact(text), found = parsed && findRows(parsed.value);
  if (!found) return empty('split', 'No table in this JSON', 'A table needs a list of objects.');
  const columns = [...new Set(found.rows.slice(0, 1000).flatMap((r) => Object.keys(r)))], hidden = new Set(), picked = new Set(), box = el('div', { className: 'json-table' }), info = el('span', { className: 'dim small' });
  let query = '';
  const shown = () => columns.filter((c) => !hidden.has(c)), rows = () => found.rows.filter((r) => !query || shown().some((c) => cellText(r[c]).toLowerCase().includes(query))), value = (v) => JSON.isRawJSON(v) ? Number(v.rawJSON) : typeof v === 'object' ? cellText(v) : v;
  const draw = () => { const list = rows(); info.textContent = `${plural(list.length, 'row')} in ${found.path}`; box.replaceChildren(table({ label: 'JSON rows', rows: list, none: 'No rows match', columns: [{ id: '\0', label: '', show: (r) => el('input', { type: 'checkbox', checked: picked.has(r), 'aria-label': 'Select row', onchange: (e) => { if (e.target.checked) picked.add(r); else picked.delete(r); } }) }, ...shown().map((c) => ({ id: c, label: c, num: typeOf(found.rows[0][c]) === 'number', value: (r) => value(r[c]), show: (r) => cellText(r[c]), cls: 'mono' }))] })); };
  const chosen = () => picked.size ? [...picked] : rows();
  draw();
  return el('div', { className: 'json-tools' }, el('div', { className: 'bar wrap pad' }, el('input', { className: 'field', placeholder: 'Search rows', 'aria-label': 'Search rows', oninput: (e) => { query = e.target.value.toLowerCase(); draw(); } }), el('button', { type: 'button', className: 'btn', onclick: (e) => menu(columns.map((c) => ({ label: c, checked: !hidden.has(c), run: () => { if (!hidden.delete(c)) hidden.add(c); draw(); } })), undefined, e.currentTarget) }, 'Columns', icon('down')), info, el('span', { className: 'grow' }), btn([icon('copy'), 'Copy rows'], () => copy([shown().join('\t'), ...chosen().map((r) => shown().map((c) => cellText(r[c]).replace(/[\t\n]/g, ' ')).join('\t'))].join('\n'), `${plural(chosen().length, 'row')} copied`)), btn([icon('download'), 'CSV'], () => saveFile('rows.csv', `\ufeff${toCsv(shown(), chosen())}`, 'text/csv'))), box);
}
export function jsonQuery(text) {
  const parsed = parseExact(text), out = el('div', { className: 'content results' }), info = el('span', { className: 'dim small', role: 'status' }), field = line(prefs.jsonPath ?? '$', { placeholder: "$.data.items[?(@.price > 10)].name", 'aria-label': 'JSONPath' });
  if (!parsed) return empty('code', 'This is not valid JSON');
  let found = [];
  const run = () => { try { found = jsonPath(parsed.value, field.value); field.classList.remove('wrong'); info.textContent = plural(found.length, 'result'); remember({ jsonPath: field.value }); out.replaceChildren(...found.slice(0, 500).map((f) => el('div', { className: 'result' }, el('button', { type: 'button', className: 'link mono', 'data-tip': 'Copy path', textContent: f.path, onclick: () => copy(f.path, 'Path copied') }), el('pre', { className: 'mono', dir: 'auto', textContent: (JSON.stringify(f.value, null, 2) ?? '').slice(0, 4000) }), iconBtn('copy', 'Copy value', () => copy(typeof f.value === 'string' ? f.value : JSON.stringify(f.value, null, 2), 'Value copied')))), ...found.length > 500 ? [el('p', { className: 'dim', textContent: `The first 500 of ${number(found.length)} are shown` })] : []); } catch (e) { field.classList.add('wrong'); info.textContent = e.message; } };
  field.oninput = run;
  run();
  return el('div', { className: 'json-tools' }, el('div', { className: 'bar pad' }, field, info, btn([icon('copy'), 'Copy all'], () => copy(JSON.stringify(found.map((f) => f.value), null, 2), 'Results copied'))), out);
}
