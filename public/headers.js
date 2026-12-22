import { copy, drag, el, icon, iconBtn, store } from './ui.js';
import { prefs, remember } from './lib.js';

// Tables of names and values. Masking only changes what is shown, never what is copied or sent.
const SECRET = /^(authorization|proxy-authorization|cookie|set-cookie)$|api-?key|token|secret/i, MASK = '•'.repeat(12);
const asText = (list) => list.map(([k, v]) => `${k}: ${v}`).join('\n');

function row([name, value], secret) {
  const mask = value && (secret || SECRET.test(name)), text = el('span', { textContent: mask ? MASK : value }), cell = el('div', { className: `v ${mask ? 'secret' : ''}` }, text);
  if (mask) {
    const eye = iconBtn('eye', 'Show value', () => {
      const show = eye.getAttribute('aria-pressed') !== 'true';
      text.textContent = show ? value : MASK;
      eye.dataset.tip = show ? 'Hide value' : 'Show value';
      eye.setAttribute('aria-pressed', show);
    }, { className: 'eye', 'aria-pressed': 'false' });
    cell.append(eye);
  } else if (!prefs.headerWrap) cell.title = value;
  cell.append(iconBtn('copy', 'Copy value', () => copy(value, 'Value copied')));
  return el('div', { className: 'r' }, el('div', { className: 'k' }, name, iconBtn('copy', 'Copy name', () => copy(name, 'Name copied'))), cell);
}
function frame() {
  const node = el('div', { className: `kv content ${prefs.headerWrap ? '' : 'nowrap'}`, tabIndex: 0 }), grip = el('div', { className: 'grip' });
  let start;
  node.style.setProperty('--key', `${store.get('key', 210)}px`);
  grip.addEventListener('pointerdown', () => { start = parseFloat(node.style.getPropertyValue('--key')); });
  drag(grip, (move, from) => { const width = Math.max(80, start + move.clientX - from.clientX); node.style.setProperty('--key', `${width}px`); store.set('key', width); });
  return { node, grip };
}
function tools(node, draw, all, extra) {
  const wrap = iconBtn('wrap', 'Word wrap', () => { remember({ headerWrap: !prefs.headerWrap }); node.classList.toggle('nowrap', !prefs.headerWrap); wrap.setAttribute('aria-pressed', prefs.headerWrap); }, { 'aria-pressed': String(prefs.headerWrap) });
  return el('div', { className: 'tools' }, extra, el('input', { type: 'search', className: 'field find', placeholder: 'Find', 'aria-label': 'Find', oninput: (e) => draw(e.target.value) }), wrap, iconBtn('copy', 'Copy all', () => copy(all(), 'Copied')));
}
const matching = (list, query) => list.filter(([k, v]) => `${k}: ${v}`.toLowerCase().includes(query.toLowerCase()));

export function keyValues(list, bar, { secret, extra } = {}) {
  const { node, grip } = frame(), draw = (query = '') => { const found = matching(list, query); node.replaceChildren(grip, ...found.map((p) => row(p, secret)), ...(found.length ? [] : [el('p', { className: 'dim none', textContent: 'No matches' })])); };
  bar.append(tools(node, draw, () => asText(list), extra));
  draw();
  return node;
}

// `sections` are [title, pairs, whether every value is secret].
export function headerSections(sections) {
  const { node, grip } = frame(), bar = el('div', { className: 'sub' });
  let query = '';
  const draw = (next = query) => {
    query = next;
    node.replaceChildren(grip, ...sections.map(([title, list, secret]) => {
      const found = matching(list, query), shut = prefs.closed.includes(title) && !query;
      const toggle = () => { remember({ closed: shut ? prefs.closed.filter((t) => t !== title) : [...prefs.closed, title] }); draw(); };
      return el('section', { className: shut ? 'shut' : '' }, el('button', { type: 'button', className: 'head', 'aria-expanded': String(!shut), onclick: toggle }, icon('down'), title, el('small', { textContent: found.length })),
        prefs.rawHeaders && found.length && !shut ? el('pre', { className: 'none', style: 'margin:0;font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text', textContent: found.map(([k, v]) => `${k}: ${secret || SECRET.test(k) ? MASK : v}`).join('\n') }) : found.map((p) => row(p, secret)), !found.length && el('p', { className: 'dim none', textContent: query ? 'No matches' : 'None' }));
    }));
  };
  const views = el('div', { className: 'segments', role: 'tablist' }, ['Formatted', 'Raw'].map((name) => el('button', { type: 'button', className: 'seg', role: 'tab', textContent: name, onclick() { remember({ rawHeaders: name === 'Raw' }); mark(); draw(); } })));
  const mark = () => { for (const b of views.children) b.setAttribute('aria-selected', String((b.textContent === 'Raw') === prefs.rawHeaders)); };
  bar.append(views, tools(node, draw, () => sections.map(([title, list]) => `${title}\n${asText(list)}`).join('\n\n')));
  mark();
  draw();
  return [bar, node];
}
