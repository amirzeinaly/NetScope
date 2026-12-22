import { drag, el, icon, menu, store } from './ui.js';

const ROWS = { compact: 30, comfortable: 40 }, SPARE = 8;

// A virtual data grid: only visible rows exist, and each keeps its place when others arrive.
export class Grid {
  constructor({ columns, onOpen, onContext, onSelect, onToggle }) {
    Object.assign(this, { columns, onOpen, onContext, onSelect, onToggle, items: [], index: new Map(), selected: new Set(), cursor: undefined, sort: store.get('sort', { id: 'time', down: true }) });
    this.defaults = () => ({ density: 'compact', hidden: columns.filter((c) => c.off).map((c) => c.id), order: columns.map((c) => c.id), widths: {} });
    this.prefs = { ...this.defaults(), ...store.get('grid', {}) };
    this.head = el('div', { className: 'gridhead', role: 'row' });
    this.space = el('div');
    this.scroll = el('div', { className: 'scroll', tabIndex: 0, role: 'grid', 'aria-label': 'Requests', 'aria-multiselectable': 'true' }, this.space);
    this.node = el('div', { className: 'grid' }, this.head, this.scroll);
    this.scroll.addEventListener('scroll', () => this.draw(), { passive: true });
    new ResizeObserver(() => { this.layout(); this.draw(); }).observe(this.scroll);
    this.scroll.addEventListener('click', (e) => this.click(e));
    this.scroll.addEventListener('contextmenu', (e) => { const id = this.idOf(e); if (!id) return; e.preventDefault(); if (!this.selected.has(id)) this.select(id); this.onContext({ x: e.clientX, y: e.clientY }); });
    this.scroll.addEventListener('keydown', (e) => this.key(e));
    this.head.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(this.columnItems(), { x: e.clientX, y: e.clientY }); });
  }
  get rowHeight() { return ROWS[this.prefs.density]; }
  save(change) { Object.assign(this.prefs, change); store.set('grid', this.prefs); this.layout(); this.draw(); }
  reset() { this.save(this.defaults()); }
  columnItems() {
    return [{ title: 'Columns' }, ...this.columns.filter((c) => !c.fixed).map((c) => ({ label: c.label, checked: !this.prefs.hidden.includes(c.id), run: () => this.save({ hidden: this.prefs.hidden.includes(c.id) ? this.prefs.hidden.filter((h) => h !== c.id) : [...this.prefs.hidden, c.id] }) }))];
  }
  // Drops the least useful columns when space is short: time, then size, and last the host moves into the path.
  layout() {
    const width = this.scroll.clientWidth || 800;
    const hidden = new Set(this.prefs.hidden); if (width < 700) hidden.add('time'); if (width < 610) hidden.add('size'); if (width < 540) hidden.add('host');
    this.hostInPath = hidden.has('host');
    this.visible = this.prefs.order.map((id) => this.columns.find((c) => c.id === id)).filter((c) => c && !hidden.has(c.id));
    this.node.style.setProperty('--cols', this.visible.map((c) => c.id === 'path' ? 'minmax(80px, 1fr)' : `${this.prefs.widths[c.id] ?? c.width}px`).join(' '));
    this.node.style.setProperty('--row', `${this.rowHeight}px`);
    this.head.replaceChildren(...this.visible.map((c) => {
      const active = this.sort.id === c.id;
      const th = el('div', { className: `th ${c.num ? 'num' : ''}`, role: 'columnheader', 'aria-sort': active ? (this.sort.down ? 'descending' : 'ascending') : 'none', draggable: true, onclick: () => this.setSort(c.id) }, c.label, active && icon(this.sort.down ? 'down' : 'up'));
      th.ondragstart = (e) => e.dataTransfer.setData('text/plain', c.id);
      th.ondragover = (e) => { e.preventDefault(); th.classList.add('drop'); };
      th.ondragleave = () => th.classList.remove('drop');
      th.ondrop = (e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/plain'), order = this.prefs.order.filter((x) => x !== from); if (from === c.id || order.length === this.prefs.order.length) return th.classList.remove('drop'); order.splice(order.indexOf(c.id), 0, from); this.save({ order }); };
      if (c.id !== 'path') {
        const grip = el('span', { className: 'size', onclick: (e) => e.stopPropagation() }); let start;
        grip.addEventListener('pointerdown', () => { start = th.offsetWidth; });
        drag(grip, (m, s) => { this.prefs.widths[c.id] = Math.max(44, start + m.clientX - s.clientX); store.set('grid', this.prefs); this.node.style.setProperty('--cols', this.visible.map((v) => v.id === 'path' ? 'minmax(80px, 1fr)' : `${this.prefs.widths[v.id] ?? v.width}px`).join(' ')); });
        th.append(grip);
      }
      return th;
    }));
  }
  setSort(id) { this.sort = { id, down: this.sort.id === id ? !this.sort.down : id === 'time' || id === 'duration' || id === 'size' }; store.set('sort', this.sort); this.layout(); this.onSort(); }
  // Keeps the first visible row where it is, unless the user is at the very top and wants to follow new traffic.
  set(items) {
    const top = this.scroll.scrollTop, first = top > 4 ? Math.floor(top / this.rowHeight) : -1, anchor = this.items[first]?.id;
    this.items = items; this.index = new Map(items.map((x, i) => [x.id, i]));
    this.space.style.height = `${items.length * this.rowHeight}px`;
    this.scroll.setAttribute('aria-rowcount', items.length);
    if (anchor !== undefined && this.index.has(anchor)) this.scroll.scrollTop = this.index.get(anchor) * this.rowHeight + top % this.rowHeight;
    this.draw();
  }
  draw() {
    const h = this.rowHeight, from = Math.max(0, Math.floor(this.scroll.scrollTop / h) - SPARE), to = Math.min(this.items.length, from + Math.ceil(this.scroll.clientHeight / h) + 2 * SPARE);
    this.space.style.height = `${this.items.length * h}px`;
    this.space.replaceChildren(...this.items.slice(from, to).map((item, n) => {
      const cur = item.id === this.cursor, row = el('div', { className: `row ${this.selected.has(item.id) ? 'sel' : ''} ${cur ? 'cur' : ''} ${item.child ? 'child' : ''}`, role: 'row', id: `r-${item.id.replaceAll(' ', '_')}`, 'aria-selected': String(this.selected.has(item.id)), 'aria-rowindex': from + n + 1, 'data-id': item.id }, this.visible.map((c) => c.cell(item, this)));
      row.style.top = `${(from + n) * h}px`;
      return row;
    }));
    if (this.cursor) this.scroll.setAttribute('aria-activedescendant', `r-${this.cursor.replaceAll(' ', '_')}`);
  }
  idOf(e) { return e.target.closest('.row')?.dataset.id; }
  click(e) {
    const id = this.idOf(e); if (!id) return;
    if (e.target.closest('.fold')) return this.onToggle(this.items[this.index.get(id)]);
    this.select(id, { add: e.ctrlKey || e.metaKey, range: e.shiftKey });
  }
  select(id, { add, range } = {}) {
    if (range && this.cursor) { const [a, b] = [this.index.get(this.anchor ?? this.cursor), this.index.get(id)].sort((x, y) => x - y); this.selected = new Set(this.items.slice(a, b + 1).map((x) => x.id)); }
    else if (add) { if (!this.selected.delete(id)) this.selected.add(id); this.anchor = id; } else { this.selected = new Set([id]); this.anchor = id; }
    this.cursor = id; this.reveal(id); this.draw(); this.onSelect(this.items[this.index.get(id)]);
  }
  reveal(id) { const y = this.index.get(id) * this.rowHeight, box = this.scroll; if (y < box.scrollTop) box.scrollTop = y; else if (y + this.rowHeight > box.scrollTop + box.clientHeight) box.scrollTop = y + this.rowHeight - box.clientHeight; }
  key(e) {
    const page = Math.floor(this.scroll.clientHeight / this.rowHeight) - 1, step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key];
    if (step && this.items.length) { e.preventDefault(); const at = this.index.get(this.cursor) ?? -1; this.select(this.items[Math.max(0, Math.min(this.items.length - 1, at + step))].id, { range: e.shiftKey }); }
    else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.selected = new Set(this.items.map((x) => x.id)); this.draw(); }
    else if (e.key === 'Enter') this.onOpen();
  }
}
