import { Lines, prepare } from './json.js';
import { copy, el, icon, iconBtn, keyLabel, menu, number, toast } from './ui.js';
import { letter, prefs, remember } from './lib.js';
import { hint } from './convert.js';

const WRAP_LIMIT = 5000, MAX_HITS = 10_000, LONG = 5000, LINE = 1.54, NORMAL = 13, KEEP = 20_000, WORKER_FROM = 300_000, FONT = [10, 24], EDGE = 40;
// Browsers cannot scroll further than about 33 million pixels.
const MAX_HEIGHT = 30_000_000;

let worker, jobs = 0;
const waiting = new Map();
// Small texts are ready at once. Large ones are formatted next to the page, which stays usable.
function prepareText(text, mode) {
  if (text.length < WORKER_FROM) return prepare(text, mode);
  if (!worker) {
    worker = new Worker('format-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data); waiting.delete(data.id); };
  }
  return new Promise((resolve) => { waiting.set(++jobs, resolve); worker.postMessage({ id: jobs, text, mode }); });
}
export function applyFont() {
  const root = document.documentElement.style;
  root.setProperty('--code', `${prefs.textSize}px`);
  root.setProperty('--code-line', `${Math.round(prefs.textSize * LINE)}px`);
  dispatchEvent(new Event('codefont'));
}
export function zoom(step) {
  remember({ textSize: step ? Math.min(FONT[1], Math.max(FONT[0], prefs.textSize + step)) : NORMAL });
  applyFont();
}

// A read-only code view. Only the lines on screen are in the page, unless word wrap is on.
export class Viewer {
  constructor(text, mode = 'text') {
    this.source = text;
    this.folded = new Set();
    this.hits = [];
    this.hit = -1;
    this.active = -1;
    this.inner = el('div', { className: 'in' });
    this.node = el('div', { className: 'code content', tabIndex: 0, role: 'region', 'aria-label': 'Content' }, this.inner);
    this.stop = new AbortController();
    const on = (type, run, options) => this.node.addEventListener(type, run, options);
    on('scroll', () => this.wrap || this.draw(true), { passive: true });
    on('click', (e) => this.click(e));
    on('mousedown', (e) => { if (this.all && !e.button) { this.all = false; this.draw(); } this.gutter(e); });
    on('contextmenu', (e) => this.context(e));
    on('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const run = letter(e) === 'a' ? () => this.selectAll() : letter(e) === 'c' && !this.selecting && (() => copy(this.chosenText ?? this.text, this.chosenText === undefined ? 'All content copied' : 'Selection copied'));
      if (run) { e.preventDefault(); e.stopPropagation(); run(); }
    });
    // Dates and large numbers explain themselves on hover. The text itself stays as it was sent.
    on('mouseover', (e) => { const t = e.target.closest('.ts, .tn'); if (t && !t.title && t.textContent.length < 60) { const says = hint(t.textContent.replace(/^"|"$/g, ''), t.classList.contains('tn')); if (says) t.title = says; } });
    on('copy', (e) => this.copySelection(e));
    this.resize = new ResizeObserver(() => this.wrap || this.draw(true));
    this.resize.observe(this.node);
    addEventListener('codefont', () => this.lines && this.layout(), { signal: this.stop.signal });
    const ready = (result) => { if (!this.stop.signal.aborted) this.open(result); }, result = prepareText(text, mode);
    if (result instanceof Promise) { this.inner.append(el('p', { className: 'wait dim', textContent: 'Formatting…' })); this.ready = result.then(ready); } else { ready(result); this.ready = Promise.resolve(); }
  }
  open({ text, index, format }) {
    this.lines = new Lines(text, index);
    this.format = format;
    let width = 0;
    for (let i = 1; i < this.lines.length; i++) width = Math.max(width, this.lines.starts[i] - this.lines.starts[i - 1]);
    this.width = Math.min(Math.max(width, this.lines.at(this.lines.length - 1).length), LONG + 60);
    this.node.style.setProperty('--digits', Math.max(2, String(this.lines.length).length));
    this.setWrap(prefs.wrap);
  }
  get text() { return this.lines?.text ?? this.source; }
  get lineHeight() { return Math.round(prefs.textSize * LINE); }
  get canWrap() { return !this.lines || this.lines.length <= WRAP_LIMIT; }
  setWrap(on) { this.wrap = on && this.canWrap; this.node.classList.toggle('wrap', this.wrap); this.layout(); }
  layout() {
    // Without folds, row and line numbers are the same and no list is needed.
    this.rows = undefined;
    if (this.folded.size) {
      this.rows = [];
      for (let i = 0; i < this.lines.length; i++) { this.rows.push(i); if (this.folded.has(i)) i = this.lines.end(i); }
    }
    const limit = Math.floor(MAX_HEIGHT / this.lineHeight);
    this.count = Math.min(this.rows?.length ?? this.lines.length, limit);
    this.cut = (this.rows?.length ?? this.lines.length) > limit;
    this.inner.style.height = this.wrap ? '' : `${this.count * this.lineHeight + 8}px`;
    this.inner.style.width = this.wrap ? '' : `calc(${this.width * 1.1}ch + 100px)`;
    this.draw();
    this.onLayout?.();
  }
  rowOf(line) { return this.rows ? this.rows.indexOf(line) : line; }
  // Scrolling must not take away the lines a selection is on, so while there is one, lines are only added.
  draw(scrolled = false) {
    if (!this.lines) return;
    const h = this.lineHeight, rows = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => this.line(this.rows ? this.rows[a + i] : a + i, (a + i) * h)), from = this.wrap ? 0 : Math.max(0, Math.floor(this.node.scrollTop / h) - 10), to = this.wrap ? this.count : Math.min(this.count, from + Math.ceil(this.node.clientHeight / h) + 20);
    if (scrolled && this.selecting && Math.max(to, this.to) - Math.min(from, this.from) <= KEEP) {
      this.inner.prepend(...rows(from, this.from));
      this.inner.append(...rows(this.to, to));
      this.from = Math.min(from, this.from);
      this.to = Math.max(to, this.to);
      return;
    }
    [this.from, this.to] = [from, to];
    this.inner.replaceChildren(...rows(from, to));
  }
  line(i, top) {
    const start = this.lines.starts[i], shut = this.folded.has(i), end = this.lines.end(i), marks = this.marksIn(i);
    let at = 0;
    const part = (text, cls) => {
      if (!text) return undefined;
      const out = [], from = at;
      let last = 0;
      at += text.length;
      // A value such as an embedded image can be megabytes long.
      const shown = text.length > LONG ? text.slice(0, LONG) : text;
      for (const m of marks) {
        const a = Math.max(0, m.from - start - from), b = Math.min(shown.length, m.to - start - from);
        if (a < b) { out.push(shown.slice(last, a), el('mark', { className: m.now ? 'now' : '', textContent: shown.slice(a, b) })); last = b; }
      }
      out.push(shown.slice(last), shown !== text && el('span', { className: 'cutoff', textContent: `… ${number(text.length - LONG)} more characters` }));
      return el('span', { className: cls }, out);
    };
    // The quotes stay outside the isolated text, so Persian strings can't reorder the code around them.
    const string = (text, cls) => [part('"', cls), el('bdi', {}, part(text.slice(1, -1), cls)), part('"', cls)];
    let body, arrow;
    if (this.format === 'json') {
      const { depth, key, value, comma } = this.lines.parts(i);
      arrow = end >= 0 && el('button', { type: 'button', tabIndex: -1, className: `arrow ${shut ? 'shut' : ''}`, 'data-fold': i, 'aria-label': shut ? 'Expand' : 'Collapse', 'aria-expanded': String(!shut) }, icon('down'));
      at = depth * 2;
      const bracket = () => { const node = part(value, 'tp br'); node.dataset.line = i; if (this.pair?.includes(i)) node.classList.add('match'); return node; };
      const content = [key && [string(key, 'tk'), part(': ', 'tp')], value[0] === '"' ? string(value, 'ts') : /^[-\d]/.test(value) ? part(value, 'tn') : /^[tfn]/.test(value) ? part(value, 'tb') : bracket()];
      if (shut) { const n = this.lines.children(i); content.push(el('button', { type: 'button', tabIndex: -1, className: 'folded', 'data-fold': i, textContent: `${number(n)} ${n === 1 ? 'item' : 'items'}` }), el('span', { className: 'tp', textContent: this.lines.at(end).trim() })); }
      body = [Array.from({ length: depth }, () => el('span', { className: 'guide', textContent: '  ' })), content, !shut && part(comma, 'tp')];
    } else if (this.format === 'xml') body = this.lines.at(i).split(/(<[^>]*>)/).map((t) => part(t, t[0] === '<' ? 'tk' : 'ts'));
    else body = part(this.lines.at(i), '');
    const chosen = this.all || (this.range && i >= Math.min(...this.range) && i <= Math.max(...this.range));
    const node = el('div', { className: `ln ${i === this.active ? 'now' : ''} ${chosen ? 'chosen' : ''}`, 'data-line': i }, el('span', { className: 'no' }, i + 1, arrow), el('span', { className: 'tx' }, body));
    if (!this.wrap) node.style.top = `${top}px`;
    return node;
  }

  click(e) {
    const fold = e.target.closest('[data-fold]'), bracket = e.target.closest('.br'), row = e.target.closest('.ln');
    if (fold) return this.toggle(Number(fold.dataset.fold));
    if (!row || String(getSelection())) return;
    this.active = Number(row.dataset.line);
    const line = this.active, start = bracket && this.lines.start(line);
    this.pair = bracket ? [start, this.lines.end(start)] : undefined;
    this.draw();
  }
  toggle(i) { if (!this.folded.delete(i)) this.folded.add(i); this.layout(); }
  expandAll() { this.folded.clear(); this.layout(); }
  collapseAll() {
    // Everything below the first level closes with it, so only that level has to be marked.
    for (let i = 1; i < this.lines.length; i++) if (this.lines.end(i) >= 0 && this.lines.parents[i] === 0) { this.folded.add(i); i = this.lines.end(i); }
    this.layout();
    this.node.scrollTop = 0;
  }

  /* Selecting: text on screen as usual, whole lines from the line numbers, or everything with Ctrl+A. */
  selectAll() { this.all = true; this.range = undefined; getSelection().removeAllRanges(); this.draw(); }
  gutter(e) {
    const line = e.target.classList.contains('no') ? Number(e.target.parentElement.dataset.line) : undefined;
    if (line === undefined || e.button) { if (this.range && !e.button) { this.range = undefined; this.draw(); } return; }
    e.preventDefault();
    this.node.focus();
    this.range = e.shiftKey && this.range ? [this.range[0], line] : [line, line];
    this.draw();
    const move = (m) => {
      const box = this.node.getBoundingClientRect();
      if (m.clientY > box.bottom - EDGE) this.node.scrollTop += this.lineHeight; else if (m.clientY < box.top + EDGE) this.node.scrollTop -= this.lineHeight;
      const over = document.elementFromPoint(box.left + 10, Math.min(box.bottom - 5, Math.max(box.top + 5, m.clientY)))?.closest('.ln');
      if (over) { this.range = [this.range[0], Number(over.dataset.line)]; this.draw(); }
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', () => removeEventListener('mousemove', move), { once: true });
  }
  get selecting() { const s = getSelection(); return !s.isCollapsed && s.rangeCount > 0 && s.getRangeAt(0).intersectsNode(this.inner); }
  // Where a point on screen is in the text. Closed blocks and shortened values count in full once the selection passes them.
  offsetAt(node, offset) {
    const row = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('.ln');
    if (!row || !this.inner.contains(row)) return undefined;
    const i = Number(row.dataset.line), tx = row.querySelector('.tx'), start = this.lines.starts[i], before = document.createRange(), rest = tx.querySelector('.folded, .cutoff');
    before.setStart(tx, 0);
    before.setEnd(node, offset);
    if (rest && before.comparePoint(rest, 0) <= 0) { const last = this.folded.has(i) ? this.lines.end(i) : i; return this.lines.starts[last] + this.lines.at(last).length; }
    return start + (before.startContainer === tx ? before.toString().length : 0);
  }
  get selectedText() {
    if (!this.lines || !this.selecting) return this.chosenText;
    const r = getSelection().getRangeAt(0), first = this.inner.firstElementChild, last = this.inner.lastElementChild;
    return this.text.slice(this.offsetAt(r.startContainer, r.startOffset) ?? this.offsetAt(first, 0), this.offsetAt(r.endContainer, r.endOffset) ?? this.offsetAt(last, last.childNodes.length));
  }
  get chosenText() {
    if (this.all) return this.text;
    if (!this.range) return undefined;
    const [a, b] = this.range.toSorted((x, y) => x - y);
    return this.text.slice(this.lines.starts[a], b + 1 < this.lines.length ? this.lines.starts[b + 1] : undefined);
  }
  copySelection(e) {
    if (!this.selecting) return;
    e.preventDefault();
    e.stopPropagation();
    e.clipboardData.setData('text/plain', this.selectedText);
    toast('Selection copied');
  }
  context(e) {
    const row = e.target.closest('.ln');
    if (!row || !this.lines) return;
    e.preventDefault();
    const chosen = this.selectedText, line = this.lines.start(Number(row.dataset.line)), json = this.format === 'json', { key } = json ? this.lines.parts(line) : {}, block = this.lines.end(line) >= 0;
    menu([chosen && { label: 'Copy selection', icon: 'copy', key: 'Ctrl+C', run: () => copy(chosen, 'Selection copied') }, json && key && { label: 'Copy key', icon: 'copy', run: () => copy(JSON.parse(key), 'Key copied') }, json && { label: 'Copy value', icon: 'copy', run: () => copy(this.lines.value(line), 'Value copied') },
      json && { label: 'Copy JSON path', icon: 'code', run: () => { const path = this.lines.path(line); copy(path, `${path} copied`); } }, { label: 'Copy all', icon: 'copy', run: () => copy(this.text, 'All content copied') }, '-', block && { label: this.folded.has(line) ? 'Expand' : 'Collapse', icon: 'fold', run: () => this.toggle(line) },
      json && { label: 'Expand all', icon: 'unfold', run: () => this.expandAll() }, json && { label: 'Collapse all', icon: 'fold', run: () => this.collapseAll() }, json && '-', { label: 'Select all', icon: 'check', key: 'Ctrl+A', run: () => this.selectAll() },
      { label: 'Zoom in', icon: 'plus', key: 'Ctrl++', run: () => zoom(1) }, { label: 'Zoom out', icon: 'minus', key: 'Ctrl+-', run: () => zoom(-1) }, { label: 'Reset zoom', icon: 'resend', key: 'Ctrl+0', run: () => zoom(0) }], { x: e.clientX, y: e.clientY });
  }

  /* Searching the formatted text */
  search(query, { matchCase = false, regex = false } = {}) {
    this.hits = [];
    this.hit = -1;
    if (query && this.lines) {
      const pattern = new RegExp(regex ? query : query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), `g${matchCase ? '' : 'i'}`);
      for (const m of this.text.matchAll(pattern)) { if (m[0]) this.hits.push([m.index, m.index + m[0].length]); if (this.hits.length >= MAX_HITS) break; }
    }
    if (this.hits.length) this.next(1); else if (this.lines) this.draw();
  }
  marksIn(i) {
    if (!this.hits.length) return [];
    const from = this.lines.starts[i], to = i + 1 < this.lines.length ? this.lines.starts[i + 1] : this.text.length;
    let low = 0, high = this.hits.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.hits[mid][1] <= from) low = mid + 1; else high = mid; }
    const out = [];
    for (let n = low; n < this.hits.length && this.hits[n][0] < to; n++) out.push({ from: this.hits[n][0], to: this.hits[n][1], now: n === this.hit });
    return out;
  }
  next(step) {
    if (!this.hits.length) return;
    this.hit = (this.hit + step + this.hits.length) % this.hits.length;
    const line = this.lines.lineAt(this.hits[this.hit][0]);
    let opened = false;
    for (const f of [...this.folded]) if (f < line && this.lines.end(f) >= line) { this.folded.delete(f); opened = true; }
    if (opened) this.layout();
    this.active = line;
    const y = this.rowOf(line) * this.lineHeight, box = this.node;
    if (!this.wrap && (y < box.scrollTop + this.lineHeight || y > box.scrollTop + box.clientHeight - 2 * this.lineHeight)) box.scrollTop = y - box.clientHeight / 2;
    this.draw();
    this.inner.querySelector('mark.now')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  destroy() { this.resize.disconnect(); this.stop.abort(); }
}

// The find strip and the four buttons that belong to every viewer.
export function viewerTools(viewer, { full, copyText = () => viewer.text }) {
  const count = el('span', { className: 'hits', role: 'status' }), options = { matchCase: false, regex: false };
  const input = el('input', { type: 'text', className: 'field mono', placeholder: 'Find', 'aria-label': 'Find in content', spellcheck: false });
  const show = () => { count.textContent = !input.value ? '' : viewer.hits.length ? `${number(viewer.hit + 1)} of ${number(viewer.hits.length)}${viewer.hits.length >= MAX_HITS ? '+' : ''}` : 'No results'; };
  let timer;
  const search = () => {
    try { viewer.search(input.value, options); input.classList.remove('wrong'); show(); } catch { viewer.search(''); input.classList.add('wrong'); count.textContent = 'Invalid pattern'; }
  };
  const go = (step) => { viewer.next(step); show(); };
  const option = (name, text, tip) => { const b = el('button', { type: 'button', className: 'btn ghost icon text', 'data-tip': tip, 'aria-label': tip, 'aria-pressed': 'false', textContent: text, onclick() { options[name] = !options[name]; b.setAttribute('aria-pressed', options[name]); search(); } }); return b; };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(search, viewer.text.length > WORKER_FROM ? 200 : 0); };
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const strip = el('div', { className: 'findbar', hidden: true }, input, count, option('matchCase', 'Aa', 'Match case'), option('regex', '.*', 'Regular expression'), iconBtn('up', 'Previous match', () => go(-1), { 'data-key': 'Shift+Enter' }), iconBtn('down', 'Next match', () => go(1), { 'data-key': 'Enter' }), iconBtn('x', 'Close', () => close(), { 'data-key': 'Esc' }));
  const open = () => { strip.hidden = false; input.focus(); input.select(); }, close = () => { strip.hidden = true; input.value = ''; search(); viewer.node.focus(); };
  const find = iconBtn('search', 'Find', () => strip.hidden ? open() : close(), { 'data-key': 'Ctrl+F' });
  const wrap = iconBtn('wrap', 'Word wrap', () => { if (!viewer.canWrap) throw new Error('This content has too many lines to wrap'); remember({ wrap: !viewer.wrap }); viewer.setWrap(prefs.wrap); wrap.setAttribute('aria-pressed', viewer.wrap); }, { 'aria-pressed': String(prefs.wrap) });
  const fold = iconBtn('fold', 'Collapse all', () => { if (viewer.folded.size) viewer.expandAll(); else viewer.collapseAll(); }, { hidden: true });
  viewer.onLayout = () => { const shut = viewer.folded.size > 0, tip = shut ? 'Expand all' : 'Collapse all'; fold.hidden = viewer.format !== 'json' || viewer.lines.length < 3; fold.dataset.tip = tip; fold.setAttribute('aria-label', tip); fold.replaceChildren(icon(shut ? 'unfold' : 'fold')); };
  viewer.ready.then(viewer.onLayout);
  strip.openFind = open;
  return { strip, buttons: [find, wrap, fold, el('button', { type: 'button', className: 'btn', 'data-tip': keyLabel('Copy all (Ctrl+C in the content)'), onclick: () => copy(copyText(), 'All content copied') }, icon('copy'), 'Copy'), iconBtn('max', 'Full screen', full, { 'data-key': 'Esc to leave' })] };
}
