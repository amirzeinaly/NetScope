import { formatJson, parseLines, textLines } from './json.js';
import { copy, el, icon, iconBtn, menu } from './ui.js';

const LINE = 20, WRAP_LIMIT = 5000;
const LONG = 5000;

// A read-only code view. Only the lines on screen are in the page, unless word wrap is on.
export class Viewer {
  constructor(text, { json = true, wrap = false, onWrap } = {}) {
    const formatted = json ? formatJson(text) : undefined;
    this.json = formatted !== undefined;
    this.onWrap = onWrap;
    this.source = text;
    this.lines = this.json ? parseLines(formatted) : textLines(text);
    this.folded = new Set(); this.hits = []; this.at = -1; this.query = '';
    this.inner = el('div', { className: 'in' });
    this.node = el('div', { className: 'code content', tabIndex: 0, role: 'region', 'aria-label': 'Body' }, this.inner);
    this.node.style.setProperty('--digits', String(this.lines.length).length);
    this.node.addEventListener('scroll', () => this.wrap || this.draw(), { passive: true });
    this.resize = new ResizeObserver(() => this.wrap || this.draw());
    this.resize.observe(this.node);
    this.node.addEventListener('click', (e) => this.click(e));
    this.node.addEventListener('contextmenu', (e) => this.context(e));
    this.width = this.lines.reduce((w, l) => Math.max(w, Math.min(l.text.length, LONG + 60)), 0);
    this.setWrap(wrap && this.canWrap);
  }
  get canWrap() { return this.lines.length <= WRAP_LIMIT; }
  setWrap(on) { this.wrap = on; this.node.classList.toggle('wrap', on); this.layout(); }
  layout() {
    this.shown = [];
    for (let i = 0; i < this.lines.length; i++) { this.shown.push(i); if (this.folded.has(i)) i = this.lines[i].end; }
    this.inner.style.height = this.wrap ? '' : `${this.shown.length * LINE + 8}px`;
    this.inner.style.width = this.wrap ? '' : `calc(${this.width}ch + 80px)`;
    this.draw(true);
  }
  draw() {
    const from = this.wrap ? 0 : Math.max(0, Math.floor(this.node.scrollTop / LINE) - 10), to = this.wrap ? this.shown.length : Math.min(this.shown.length, from + Math.ceil(this.node.clientHeight / LINE) + 20);
    this.inner.replaceChildren(...this.shown.slice(from, to).map((i, n) => this.line(i, from + n)));
  }
  line(i, row) {
    const line = this.lines[i], shut = this.folded.has(i), hits = this.query ? this.hits.filter((h) => h.i === i) : [];
    let pos = line.depth * 2;
    const part = (text, cls) => {
      if (!text) return [];
      // A value such as an embedded image can be megabytes long.
      if (text.length > LONG) text = `${text.slice(0, LONG)}… ${(text.length - LONG).toLocaleString('en')} more characters`;
      const start = pos, out = []; let last = 0; pos += text.length;
      for (const h of hits) {
        const a = Math.max(0, h.from - start), b = Math.min(text.length, h.to - start);
        if (a < b) { out.push(text.slice(last, a), el('mark', { className: this.hits[this.at] === h ? 'now' : '', textContent: text.slice(a, b) })); last = b; }
      }
      out.push(text.slice(last));
      return el('span', { className: cls }, out);
    };
    // The quotes stay outside the isolated text, so Persian strings can't reorder the JSON around them.
    const string = (t, cls) => [part('"', cls), el('bdi', {}, part(t.slice(1, -1), cls)), part('"', cls)];
    let body;
    if (!this.json) body = part(line.text, '');
    else {
      const { key, value } = line;
      const close = shut ? this.lines[line.end] : undefined;
      body = [key && [string(key, 'tk'), part(': ', 'tp')],
        value[0] === '"' ? string(value, 'ts') : /^[-\d]/.test(value) ? part(value, 'tn') : /^[tfn]/.test(value) ? part(value, 'tb') : this.bracket(value, i, line, part),
        shut && [el('button', { className: 'fold-note', textContent: `${line.count} ${line.count === 1 ? 'item' : 'items'}`, 'data-fold': i }), el('span', { className: 'tp', textContent: close.text.trim() })],
        !shut && line.text.endsWith(',') && part(',', 'tp')];
    }
    const node = el('div', { className: 'ln', 'data-i': i },
      el('span', { className: 'no' }, String(i + 1), line.end !== undefined && el('button', { className: `arrow ${shut ? 'shut' : ''}`, 'data-fold': i, 'aria-label': shut ? 'Expand' : 'Collapse', 'aria-expanded': String(!shut) }, icon('down'))),
      el('span', { className: 'tx' }, Array.from({ length: line.depth }, () => el('span', { className: 'guide' })), body));
    if (!this.wrap) node.style.top = `${row * LINE}px`;
    return node;
  }
  bracket(value, i, line, part) {
    const node = part(value, 'tp br'); if (!node.dataset) return node;
    node.dataset.br = i; if (this.pair?.includes(i)) node.classList.add('match');
    return node;
  }
  click(e) {
    const fold = e.target.closest('[data-fold]'), br = e.target.closest('[data-br]');
    if (fold) return this.toggle(Number(fold.dataset.fold));
    const i = br && Number(br.dataset.br), next = br ? [i, this.lines[i].end ?? this.lines[i].start] : undefined;
    if (next || this.pair) { this.pair = next && this.pair?.[0] === next[0] ? undefined : next; this.draw(); }
  }
  toggle(i) { if (!this.folded.delete(i)) this.folded.add(i); this.layout(); }
  expandAll() { this.folded.clear(); this.layout(); }
  collapseAll() { this.lines.forEach((l, i) => { if (l.end !== undefined && l.depth > 0) this.folded.add(i); }); this.layout(); this.node.scrollTop = 0; }
  valueAt(i) {
    const { value, end, depth } = this.lines[i];
    return end === undefined ? (value[0] === '"' ? JSON.parse(value) : value) : this.lines.slice(i, end + 1).map((l, n) => n ? l.text.slice(depth * 2) : l.value).join('\n').replace(/,$/, '');
  }
  context(e) {
    const row = e.target.closest('.ln'); if (!row || !this.json) return;
    e.preventDefault();
    let i = Number(row.dataset.i); i = this.lines[i].start ?? i;
    const line = this.lines[i];
    menu([line.key && { label: 'Copy key', icon: 'copy', run: () => copy(JSON.parse(line.key), 'Key copied') }, { label: 'Copy value', icon: 'copy', run: () => copy(this.valueAt(i), 'Value copied') },
      { label: 'Copy JSON path', icon: 'code', run: () => copy(line.path, `${line.path} copied`) }, line.end !== undefined && '-', line.end !== undefined && { label: this.folded.has(i) ? 'Expand' : 'Collapse', icon: 'fold', run: () => this.toggle(i) }], { x: e.clientX, y: e.clientY });
  }
  search(query) {
    this.query = query.toLowerCase(); this.hits = []; this.at = -1;
    if (this.query) for (const [i, l] of this.lines.entries()) { const t = l.text.toLowerCase(); for (let p = t.indexOf(this.query); p >= 0 && this.hits.length < 10000; p = t.indexOf(this.query, p + this.query.length)) this.hits.push({ i, from: p, to: p + this.query.length }); }
    if (this.hits.length) this.next(1); else this.draw();
  }
  next(step) {
    if (!this.hits.length) return;
    this.at = (this.at + step + this.hits.length) % this.hits.length;
    const { i } = this.hits[this.at]; let opened = false;
    for (const f of [...this.folded]) if (f < i && this.lines[f].end >= i) { this.folded.delete(f); opened = true; }
    if (opened) this.layout();
    if (this.wrap) { this.draw(); this.inner.querySelector('mark.now')?.scrollIntoView({ block: 'center' }); return; }
    const y = this.shown.indexOf(i) * LINE, box = this.node;
    if (y < box.scrollTop + LINE || y > box.scrollTop + box.clientHeight - 2 * LINE) box.scrollTop = y - box.clientHeight / 2;
    this.draw();
  }
  get text() { return this.json ? this.lines.map((l) => l.text).join('\n') : this.source; }
  destroy() { this.resize.disconnect(); }
}

// Search box plus the small actions that belong to a viewer.
export function viewerTools(viewer, { onFull, onDownload }) {
  const hits = el('span', { className: 'hits', role: 'status' });
  const show = () => { hits.textContent = !input.value ? '' : viewer.hits.length ? `${viewer.at + 1}/${viewer.hits.length}` : 'None'; for (const n of [hits, prev, next]) n.hidden = !input.value; };
  const go = (step) => { viewer.next(step); show(); };
  const input = el('input', { type: 'search', className: 'field find', placeholder: 'Find', 'aria-label': 'Find in body', oninput() { viewer.search(input.value); show(); }, onkeydown(e) { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } } });
  const wrap = iconBtn('wrap', viewer.canWrap ? 'Word wrap' : 'Too large to wrap', () => { viewer.setWrap(!viewer.wrap); viewer.onWrap?.(viewer.wrap); wrap.setAttribute('aria-pressed', viewer.wrap); }, { 'aria-pressed': String(viewer.wrap), disabled: !viewer.canWrap });
  const prev = iconBtn('up', 'Previous match (Shift+Enter)', () => go(-1)), next = iconBtn('down', 'Next match (Enter)', () => go(1)); show();
  return [input, hits, prev, next, el('span', { className: 'sep' }), wrap,
    viewer.json && iconBtn('unfold', 'Expand all', () => viewer.expandAll()), viewer.json && iconBtn('fold', 'Collapse all', () => viewer.collapseAll()),
    iconBtn('copy', 'Copy body', () => copy(viewer.text, 'Body copied')), onDownload && iconBtn('download', 'Download body', onDownload), iconBtn('max', 'Full screen (Esc to leave)', onFull)].filter(Boolean);
}
