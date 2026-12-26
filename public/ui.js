// Shared pieces: elements, icons, menus, tooltips and toasts.
export const $ = (id) => document.getElementById(id);
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  // `list` exists as a property that can only be read.
  for (const [k, v] of Object.entries(props)) if (v !== undefined) { if (k in node && k !== 'list') node[k] = v; else node.setAttribute(k, v); }
  node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}
const ICONS = {
  grip: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  left: 'M15 6l-6 6 6 6', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', tree: 'M5 4v14a2 2 0 0 0 2 2h4M5 10h6M15 7h4v6h-4zM15 17h4v4h-4zM3 2h4v4H3z', archive: 'M3 5h18v4H3zM5 9v10h14V9M10 13h4', tools: 'M14.5 6.5a4 4 0 0 0-5 5L3 18l3 3 6.500-6.500a4 4 0 0 0 5-5l-2.500 2.500-2.500-.5-.5-2.500z', note: 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6', tag: 'M3 12V4h8l10 10-8 8zM7.500 7.500h.01', plug: 'M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4',
  activity: 'M3 12h4l3-7 4 14 3-7h4', rules: 'M3 7h11M18 7h3M3 17h3M10 17h11M16 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', send: 'M21 3 10 14M21 3l-7 18-4-7-7-4z',
  sources: 'M7 3v5M17 3v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v3', settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM10.3 3h3.4l.5 2.6 2 1.1 2.5-.9 1.7 3-2 1.7v2.9l2 1.7-1.7 3-2.5-.9-2 1.1-.5 2.6h-3.4l-.5-2.6-2-1.1-2.5.9-1.7-3 2-1.7v-2.9l-2-1.7 1.7-3 2.5.9 2-1.1z',
  moon: 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M19 5l-1 1M6 18l-1 1',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', filter: 'M4 5h16l-6 8v5l-4 2v-7z', monitor: 'M3 5h18v11H3zM9 20h6M12 16v4', stop: 'M7 7h10v10H7z', okay: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12l3 3 5-6', view: 'M4 5h16v14H4zM10 5v14M15 5v14', upload: 'M12 16V4M7 8l5-5 5 5M4 20h16', download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', x: 'M6 6l12 12M18 6 6 18', copy: 'M10 8h9a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 21h-9a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 10 8zM5 16H4.5A1.5 1.5 0 0 1 3 14.5V4.5A1.5 1.5 0 0 1 4.5 3H14a1.5 1.5 0 0 1 1.5 1.5V5', more: 'M5 12h.01M12 12h.01M19 12h.01', down: 'M6 9l6 6 6-6', up: 'M6 15l6-6 6 6', right: 'M9 6l6 6-6 6',
  pin: 'M12 16v5M8 3h8l-1 7 3 3v2H6v-2l3-3z', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2', alert: 'M12 4 2.5 20h19zM12 10v4M12 17h.01', lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  wrap: 'M3 6h18M3 11h18M3 16h10M3 20h6', unfold: 'M8 9l4-4 4 4M8 15l4 4 4-4', fold: 'M8 4l4 4 4-4M8 20l4-4 4 4', max: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5', side: 'M4 5h16v14H4zM14 5v14', bottom: 'M4 5h16v14H4zM4 14h16',
  split: 'M4 5h7v14H4zM13 5h7v14h-7z', resend: 'M20 11a8 8 0 1 0-2 6M20 5v6h-6', pause: 'M9 5v14M15 5v14', play: 'M7 4l13 8-13 8z', edit: 'M4 20l1-5L16 4l4 4L9 19z', mock: 'M4 5h16v11H9l-5 4z', phone: 'M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.5h2', terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M13 15h4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', box: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10', check: 'M5 12l5 5 9-10', code: 'M8 7l-5 5 5 5M16 7l5 5-5 5', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', command: 'M9 9V6.5A2.5 2.5 0 1 0 6.5 9zM15 9V6.5A2.5 2.5 0 1 1 17.5 9zM9 15v2.5A2.5 2.5 0 1 1 6.5 15zM15 15v2.5a2.5 2.5 0 1 0 2.5-2.5zM9 9h6v6H9z', keyboard: 'M3 7h18v10H3zM7 13h10M7 10h.01M12 10h.01M17 10h.01', out: 'M4 17 17 4M8 4h9v9', in: 'M20 7 7 20M16 20H7v-9', group: 'M4 5h16v5H4zM4 14h16v5H4z',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.classList.add(`i-${name}`); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', ICONS[name]); svg.append(path);
  if (name === 'more') svg.style.strokeWidth = 2.6;
  return svg;
}
// Every action goes through here: the button is off while it runs, and a failure is shown instead of lost.
const act = (onclick) => async (e) => {
  const b = e.currentTarget, back = document.activeElement === b;
  try {
    const work = onclick(e);
    if (!work?.then) return;
    b.disabled = true;
    await work;
  } catch (err) { toast(err.message, { bad: true }); } finally { if (b.disabled) { b.disabled = false; if (back && document.activeElement === document.body) b.focus(); } }
};
export const btn = (label, onclick, props = {}) => el('button', { type: 'button', className: 'btn', ...props, onclick: act(onclick) }, label);
export const iconBtn = (name, tip, onclick, props = {}) => el('button', { type: 'button', onclick: act(onclick), 'data-tip': tip, 'aria-label': tip.replace(/ \(.*/, ''), ...props, className: `btn icon ghost ${props.className ?? ''}` }, icon(name));

// One menu at a time, for dropdowns and right-click. Items: { label, icon, key, run, danger, checked } | '-' | { title }.
let open;
export function closeMenu() { open?.node.remove(); open?.from?.setAttribute('aria-expanded', 'false'); const from = open?.from; open = undefined; return from; }
export function popup(node, at, from) {
  closeMenu();
  document.body.append(node);
  const box = node.getBoundingClientRect(), r = from?.getBoundingClientRect();
  const x = r ? (r.left + box.width > innerWidth - 8 ? r.right - box.width : r.left) : at.x, y = r ? r.bottom + 4 : at.y;
  node.style.left = `${Math.max(8, Math.min(x, innerWidth - box.width - 8))}px`;
  node.style.top = `${Math.max(8, Math.min(y, innerHeight - box.height - 8))}px`;
  from?.setAttribute('aria-expanded', 'true');
  open = { node, from };
}
export function menu(items, at, from) {
  if (from && open?.from === from) return closeMenu();
  const node = el('div', { className: 'menu', role: 'menu' }, items.filter(Boolean).map((i) => i === '-' ? el('hr') : i.title ? el('h2', { textContent: i.title }) : el('button', {
    type: 'button', disabled: !!i.disabled, role: i.checked === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': i.checked === undefined ? undefined : String(i.checked), className: i.danger ? 'danger' : '',
    onclick() { const back = closeMenu(); back?.focus(); Promise.resolve().then(i.run).catch((err) => toast(err.message, { bad: true })); },
  }, i.checked === undefined ? i.icon && icon(i.icon) : el('span', { className: 'tick' }, i.checked && icon('check')), i.label, i.key && el('kbd', { textContent: keyLabel(i.key) }))));
  node.onkeydown = (e) => {
    const all = [...node.querySelectorAll('button:not(:disabled)')], n = all.indexOf(document.activeElement), step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); all.at((n + step + all.length) % all.length).focus(); }
  };
  popup(node, at, from);
  node.querySelector('button:not(:disabled)')?.focus({ focusVisible: false });
}
addEventListener('pointerdown', (e) => { if (open && !open.node.contains(e.target) && !open.from?.contains(e.target)) closeMenu(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { closeMenu()?.focus(); e.stopPropagation(); } }, true);
addEventListener('blur', closeMenu);

// Tooltips for anything with data-tip, by pointer or keyboard.
let tip, tipTimer;
const hideTip = () => { clearTimeout(tipTimer); tip?.remove(); tip = undefined; };
const showTip = (target, wait) => { hideTip(); tipTimer = setTimeout(() => {
  if (!target.isConnected) return;
  tip = el('div', { className: 'tip', role: 'tooltip', textContent: target.dataset.tip }, target.dataset.key && el('kbd', { textContent: keyLabel(target.dataset.key) })); document.body.append(tip);
  const r = target.getBoundingClientRect(), t = tip.getBoundingClientRect(), nav = target.classList.contains('nav');
  tip.style.left = `${nav ? r.right + 8 : Math.max(8, Math.min(r.left + r.width / 2 - t.width / 2, innerWidth - t.width - 8))}px`;
  tip.style.top = `${nav ? r.top + r.height / 2 - t.height / 2 : r.bottom + t.height + 12 > innerHeight ? r.top - t.height - 6 : r.bottom + 6}px`;
}, wait); };
addEventListener('pointerover', (e) => { const t = e.target.closest?.('[data-tip]'); if (t) showTip(t, 400); else hideTip(); });
addEventListener('focusin', (e) => { if (e.target.matches?.('[data-tip]:focus-visible')) showTip(e.target, 200); });
for (const type of ['pointerdown', 'scroll', 'keydown']) addEventListener(type, hideTip, true);

// With `undo`, `later` only runs once the offer to undo is gone.
export function toast(text, { undo, later, bad, action, ms = bad ? 6000 : 2200 } = {}) {
  const node = el('div', { className: 'toast', role: 'status' }, icon(bad ? 'alert' : 'check'), text, undo && el('button', { className: 'link', textContent: 'Undo', onclick() { undo(); clearTimeout(timer); node.remove(); } }), action && el('button', { className: 'link', textContent: action[0], onclick() { clearTimeout(timer); node.remove(); Promise.resolve().then(action[1]).catch((e) => toast(e.message, { bad: true })); } }));
  const timer = setTimeout(() => { node.remove(); later?.(); }, undo ? 6000 : ms);
  $('toasts').append(node);
}
export async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('Could not copy. Click inside NetScope and try again.', { bad: true }); }
}
export function drag(handle, move) {
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation(); handle.setPointerCapture(e.pointerId); handle.classList.add('on');
    const onMove = (m) => move(m, e), end = () => { handle.classList.remove('on'); handle.removeEventListener('pointermove', onMove); };
    handle.addEventListener('pointermove', onMove); handle.addEventListener('lostpointercapture', end, { once: true });
  });
}
// Shortcuts are stored as Ctrl everywhere; on a Mac that key is ⌘.
export const MAC = /Mac/.test(navigator.platform), keyLabel = (key) => MAC ? key.replace('Ctrl', '⌘') : key;
export const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(`ns-${k}`)) ?? d; } catch { return d; } }, set(k, v) { try { if (v === undefined) localStorage.removeItem(`ns-${k}`); else localStorage.setItem(`ns-${k}`, JSON.stringify(v)); } catch { /* not remembered */ } } };
export const size = (n) => n === undefined ? '' : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(n < 102400 ? 1 : 0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`;
export const time = (ms) => ms === undefined ? '' : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} m ${Math.round(ms % 60_000 / 1000)} s`;
// Things that move are redrawn often, so an animation picks up where it was instead of starting over.
const PULSE = 1600, FLASH = 900;
export const liveDot = () => el('span', { className: 'live-dot', style: `animation-delay:-${Date.now() % PULSE}ms`, 'aria-hidden': 'true' });
export const flash = (node, at) => { const age = Date.now() - at; if (age >= 0 && age < FLASH) { node.classList.add('flash'); node.style.animationDelay = `-${age}ms`; } return node; };
// The running time of something that is still open. All of them tick together, in place.
export const elapsed = (since) => el('span', { className: 'elapsed', 'data-since': since, textContent: time(Date.now() - since) });
setInterval(() => { for (const n of document.querySelectorAll('.elapsed')) n.textContent = time(Date.now() - n.dataset.since); }, 1000);
export const number = (n) => n.toLocaleString('en');
export const clock = (at) => new Date(at).toTimeString().slice(0, 8);
