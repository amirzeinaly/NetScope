// The Generate code dialog.
import { $, btn, copy, el, icon } from './ui.js';
import { line, prefs, remember, saveFile } from './lib.js';
import { check, pick } from './kit.js';
import { CODE_OPTIONS, colour, generate, LANGUAGES } from './codegen.js';
import { bodyText, load } from './actions.js';
import { docs } from './docs.js';
import { codeExtensions, runExtension } from './extensions.js';

const WHOLE = 300_000;
export async function openGenerator(target) {
  if (target?.kind !== 'http') throw new Error('Code can only be made from an HTTP request');
  const entry = await load(target);
  for (const part of ['request', 'response']) if (entry[part]?.large) entry[part].text = await bodyText(entry, part, entry[part]).catch(() => undefined);
  const own = codeExtensions(), known = (id) => Object.hasOwn(LANGUAGES, id) || own.some((x) => x.id === id), dialog = $('dialog');
  let language = known(prefs.language) ? prefs.language : 'kotlin-serialization', name = '', result;
  const output = el('pre', { className: 'code-out mono', tabIndex: 0, 'aria-label': 'Generated code' }), error = el('p', { className: 'bad', role: 'alert' });
  const options = () => ({ ...CODE_OPTIONS, ...prefs.code, name, redaction: docs.redaction, templates: docs.templates?.[URL.parse(entry.url)?.host] });
  const draw = () => {
    try { error.textContent = ''; result = own.some((x) => x.id === language) ? runExtension(language, entry) : generate(language, entry, options()); output.replaceChildren(...result.code.length > WHOLE ? [result.code] : colour(result.code).map(([t, cls]) => cls ? el('span', { className: cls, textContent: t }) : t)); } catch (e) { error.textContent = e.message; output.textContent = ''; }
  };
  const set = (change) => { remember({ code: { ...prefs.code, ...change } }); draw(); }, o = options(), box = (key, label, tip) => check(label, o[key], (v) => set({ [key]: v }), tip);
  const groups = [...Map.groupBy(Object.entries(LANGUAGES), ([, [g]]) => g)].map(([g, items]) => [g, items.map(([id, [, label]]) => [id, label])]).concat(own.length ? [['Extensions', own.map((x) => [x.id, x.name])]] : []);
  dialog.replaceChildren(el('div', { className: 'form generator' }, el('h1', { textContent: 'Generate code' }), el('div', { className: 'bar wrap' }, el('select', { className: 'field', 'aria-label': 'Language', onchange(e) { language = e.target.value; remember({ language }); draw(); } }, groups.map(([g, items]) => el('optgroup', { label: g }, items.map(([id, label]) => el('option', { value: id, textContent: label, selected: id === language }))))), line('', { placeholder: 'Class name', 'aria-label': 'Class name', oninput: (e) => { name = e.target.value; draw(); } }), line(o.pkg, { placeholder: 'Package', 'aria-label': 'Package', oninput: (e) => set({ pkg: e.target.value.trim() || CODE_OPTIONS.pkg }) }), pick('Property names', [['camel', 'camelCase'], ['snake', 'snake_case'], ['original', 'As in the JSON']], o.naming, (v) => set({ naming: v }))),
    el('div', { className: 'options' }, box('redact', 'Hide secrets', 'Tokens, cookies and what is set under Sensitive data become placeholders'), box('headers', 'Headers'), box('cookies', 'Cookies'), box('body', 'Body'), box('comments', 'Comments'), box('example', 'Examples', 'Shows a captured value next to each field'), box('nullable', 'All fields nullable'), box('baseUrl', 'Base URL as a variable')), error, output,
    el('div', { className: 'bar end' }, btn('Close', () => dialog.close(), { className: 'btn ghost' }), btn([icon('download'), 'Download'], () => saveFile(result.file, result.code, 'text/plain')), btn([icon('copy'), 'Copy'], () => copy(result.code, 'Code copied'), { className: 'btn primary' }))));
  draw();
  dialog.showModal();
}
