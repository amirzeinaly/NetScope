import { drag, el, icon, menu, store } from './ui.js';

const ROWS = { compact: 28, comfortable: 34 }, SPARE = 8, MIN_WIDTH = 44, ROOMY = 780;

// A virtual data grid: only visible rows exist, and what the user looks at keeps its place when others arrive.
export class Grid {
  constructor({ columns, menuItems, onOpen, onContext, onSelect, onToggle, onSort, onScroll }) {
    Object.assign(this, { columns, menuItems, onOpen, onContext, onSelect, onToggle, onSort, items: [], places: undefined, selected: new Set(), cursor: undefined, sort: store.get('order', undefined) });
    this.defaults = () => ({ density: 'compact', hidden: columns.filter((c) => c.off).map((c) => c.id), order: columns.map((c) => c.id), widths: {} });
    this.prefs = { ...this.defaults(), ...store.get('columns', {}) };
    this.head = el('div', { className: 'gridhead', role: 'row' });
    this.space = el('div');
    this.scroll = el('div', { className: 'scroll', tabIndex: 0, role: 'grid', 'aria-label': 'Requests', 'aria-multiselectable': 'true' }, this.space);
    this.node = el('div', { className: 'grid' }, this.head, this.scroll);
    this.scroll.addEventListener('scroll', () => { this.draw(); onScroll(); }, { passive: true });
    new ResizeObserver(() => { const stay = this.atEnd; this.layout(); this.draw(); if (stay && this.follow) this.toEnd(); }).observe(this.scroll);
    this.scroll.addEventListener('click', (e) => this.click(e));
    this.scroll.addEventListener('dblclick', () => this.onOpen());
    this.scroll.addEventListener('contextmenu', (e) => { const id = this.idOf(e); if (!id) return; e.preventDefault(); if (!this.selected.has(id)) this.select(id); this.onContext({ x: e.clientX, y: e.clientY }); });
    this.scroll.addEventListener('keydown', (e) => this.key(e));
    this.scroll.addEventListener('pointerdown', (e) => { this.pressed = !!e.target.closest('.row'); });
    for (const type of ['pointerup', 'pointercancel', 'dragend']) addEventListener(type, () => { if (!this.pressed) return; this.pressed = false; setTimeout(() => { if (this.late) { this.late = false; this.draw(); } }); });
    this.head.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(this.menuItems(), { x: e.clientX, y: e.clientY }); });
    this.layout();
  }
  get rowHeight() { return ROWS[this.prefs.density]; }
  // The place of every id, worked out once per list and only when something asks for it.
  get index() { return this.places ??= new Map(this.items.map((x, i) => [x.id, i])); }
  get atEnd() { return this.scroll.scrollTop + this.scroll.clientHeight >= this.items.length * this.rowHeight - 4; }
  toEnd() { this.scroll.scrollTop = this.items.length * this.rowHeight; }
  save(change) { Object.assign(this.prefs, change); store.set('columns', this.prefs); this.layout(); this.draw(); }
  reset() { this.sort = undefined; store.set('order', undefined); this.save(this.defaults()); }
  columnItems() {
    return [{ title: 'Columns' }, ...this.columns.filter((c) => !c.fixed).map((c) => ({ label: c.label, checked: !this.prefs.hidden.includes(c.id), run: () => this.save({ hidden: this.prefs.hidden.includes(c.id) ? this.prefs.hidden.filter((h) => h !== c.id) : [...this.prefs.hidden, c.id] }) }))];
  }
  widths() { return this.visible.map((c) => c.id === 'path' ? 'minmax(90px, 1fr)' : `${this.prefs.widths[c.id] ?? (this.scroll.clientWidth < ROOMY && c.narrow || c.width)}px`).join(' '); }
  // Drops the least useful columns when space is short: size, then number, and last the host moves into the path.
  layout() {
    const width = this.scroll.clientWidth || 800, hidden = new Set(this.prefs.hidden);
    if (width < 620) hidden.add('n');
    if (width < 580) hidden.add('size');
    if (width < 520) hidden.add('host');
    this.hostInPath = hidden.has('host');
    this.visible = this.prefs.order.map((id) => this.columns.find((c) => c.id === id)).filter((c) => c && !hidden.has(c.id));
    this.node.style.setProperty('--cols', this.widths());
    this.node.style.setProperty('--row', `${this.rowHeight}px`);
    this.head.replaceChildren(...this.visible.map((c) => this.heading(c)));
  }
  heading(c) {
    const active = this.sort?.id === c.id;
    const th = el('div', { className: `th c-${c.id}`, role: 'columnheader', 'aria-label': c.label, 'aria-sort': active ? (this.sort.down ? 'descending' : 'ascending') : 'none', draggable: true, onclick: () => this.setSort(c.id) }, c.id === 'n' ? '' : c.label, active && icon(this.sort.down ? 'down' : 'up'));
    th.ondragstart = (e) => e.dataTransfer.setData('text/plain', c.id);
    th.ondragover = (e) => { e.preventDefault(); th.classList.add('drop'); };
    th.ondragleave = () => th.classList.remove('drop');
    th.ondrop = (e) => {
      e.preventDefault();
      th.classList.remove('drop');
      const from = e.dataTransfer.getData('text/plain'), order = this.prefs.order.filter((x) => x !== from);
      if (from === c.id || order.length === this.prefs.order.length) return;
      order.splice(order.indexOf(c.id), 0, from);
      this.save({ order });
    };
    if (c.id === 'path') return th;
    const grip = el('span', { className: 'size', onclick: (e) => e.stopPropagation(), ondblclick: () => { delete this.prefs.widths[c.id]; this.save({}); } });
    let start;
    grip.addEventListener('pointerdown', () => { start = th.offsetWidth; });
    drag(grip, (m, s) => { this.prefs.widths[c.id] = Math.max(MIN_WIDTH, start + m.clientX - s.clientX); store.set('columns', this.prefs); this.node.style.setProperty('--cols', this.widths()); });
    th.append(grip);
    return th;
  }
  // Ascending, descending, then back to the order of arrival.
  setSort(id) {
    this.sort = this.sort?.id !== id ? { id, down: false } : this.sort.down ? undefined : { id, down: true };
    store.set('order', this.sort);
    this.layout();
    this.onSort();
  }
  set(items) {
    const h = this.rowHeight, top = this.scroll.scrollTop, first = Math.floor(top / h), anchor = this.items[first]?.id, stay = this.follow && this.atEnd;
    this.items = items;
    this.places = undefined;
    this.space.style.height = `${items.length * h}px`;
    this.scroll.setAttribute('aria-rowcount', items.length);
    if (stay) this.toEnd();
    // Rows are added at the end, so the first visible one only moves when something above it went or came.
    else if (anchor !== undefined && items[first]?.id !== anchor && this.index.has(anchor)) this.scroll.scrollTop = this.index.get(anchor) * h + top % h;
    this.draw();
  }
  draw() {
    // A row that is replaced while the mouse button is down never gets its click.
    if (this.pressed) { this.late = true; return; }
    const h = this.rowHeight, from = Math.max(0, Math.floor(this.scroll.scrollTop / h) - SPARE), to = Math.min(this.items.length, from + Math.ceil(this.scroll.clientHeight / h) + 2 * SPARE), rows = [];
    for (let i = from; i < to; i++) {
      const item = this.items[i], chosen = this.selected.has(item.id);
      const row = el('div', { className: `row ${chosen ? 'sel' : ''} ${item.id === this.cursor ? 'cur' : ''} ${item.child ? 'child' : ''}`, role: 'row', id: `r-${item.id.replaceAll(' ', '_')}`, 'aria-selected': String(chosen), 'aria-rowindex': i + 1, 'data-id': item.id }, this.visible.map((c) => c.cell(item, this)));
      row.style.top = `${i * h}px`;
      rows.push(row);
    }
    this.space.style.height = `${this.items.length * h}px`;
    this.space.replaceChildren(...rows);
    if (this.cursor) this.scroll.setAttribute('aria-activedescendant', `r-${this.cursor.replaceAll(' ', '_')}`);
  }
  idOf(e) { return e.target.closest('.row')?.dataset.id; }
  click(e) {
    const id = this.idOf(e); if (!id) return;
    if (e.target.closest('.expand')) return this.onToggle(this.items[this.index.get(id)]);
    this.select(id, { add: e.ctrlKey || e.metaKey, range: e.shiftKey });
  }
  select(id, { add, range } = {}) {
    if (range && this.cursor) { const [a, b] = [this.index.get(this.anchor ?? this.cursor), this.index.get(id)].sort((x, y) => x - y); this.selected = new Set(this.items.slice(a, b + 1).map((x) => x.id)); }
    else if (add) { if (!this.selected.delete(id)) this.selected.add(id); this.anchor = id; } else { this.selected = new Set([id]); this.anchor = id; }
    this.cursor = id; this.reveal(id); this.draw(); this.onSelect(this.items[this.index.get(id)]);
  }
  reveal(id) { const y = this.index.get(id) * this.rowHeight, box = this.scroll; if (y < box.scrollTop) box.scrollTop = y; else if (y + this.rowHeight > box.scrollTop + box.clientHeight) box.scrollTop = y + this.rowHeight - box.clientHeight; }
  selectAll() { this.selected = new Set(this.items.map((x) => x.id)); this.draw(); }
  key(e) {
    const page = Math.floor(this.scroll.clientHeight / this.rowHeight) - 1, step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key];
    if (step && this.items.length) { e.preventDefault(); const at = this.index.get(this.cursor) ?? -1; this.select(this.items[Math.max(0, Math.min(this.items.length - 1, at + step))].id, { range: e.shiftKey }); }
    else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.selectAll(); }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) this.onOpen();
  }
}
