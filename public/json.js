// Pure text functions behind the code viewer, shared by the page, its worker and the tests.
// Numbers keep their source text: a plain round trip would turn 100.00 into 100 and round large integers.
const keepNumber = (_, value, { source }) => typeof value === 'number' ? JSON.rawJSON(source) : value;
export const formatJson = (text) => { try { return JSON.stringify(JSON.parse(text, keepNumber), null, 2); } catch { return undefined; } };
export const pretty = (text) => formatJson(text) ?? text;

// Indents XML without touching the text inside elements.
export function formatXml(text) {
  if (!/^\s*</.test(text)) return undefined;
  const parts = text.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g) ?? [], lines = [];
  let depth = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.trim()) continue;
    if (/^<\//.test(part)) depth = Math.max(0, depth - 1);
    const opens = /^<[^!?/][^>]*[^/]>$|^<[^!?/]>$/.test(part), value = parts[i + 1], close = parts[i + 2];
    if (opens && value !== undefined && !value.startsWith('<') && close?.startsWith('</')) { lines.push('  '.repeat(depth) + part + value.trim() + close); i += 2; continue; }
    if (opens && value?.startsWith('</')) { lines.push('  '.repeat(depth) + part + value); i++; continue; }
    lines.push('  '.repeat(depth) + part.trim());
    if (opens) depth++;
  }
  return lines.join('\n');
}

const PIECE = 2000;
// Finds where every line starts. Very long lines, such as minified scripts, are cut into pieces a browser can lay out.
export function textIndex(text) {
  const starts = [0];
  for (let at = 0; at < text.length;) {
    const next = text.indexOf('\n', at), end = next < 0 ? text.length : next;
    for (let p = at + PIECE; p < end; p += PIECE) starts.push(p);
    if (next < 0) break;
    starts.push(at = next + 1);
  }
  return { starts: Uint32Array.from(starts) };
}
// The same for formatted JSON, plus the line where each block ends and the block each line is in.
export function jsonIndex(text) {
  const { starts } = lineStarts(text), ends = new Int32Array(starts.length).fill(-1), parents = new Int32Array(starts.length).fill(-1), stack = [];
  for (let i = 0; i < starts.length; i++) {
    let first = starts[i], last = (i + 1 < starts.length ? starts[i + 1] - 1 : text.length) - 1;
    while (text.charCodeAt(first) === 32) first++;
    const open = text[last], close = text[first];
    if (close === '}' || close === ']') { const start = stack.pop(); ends[start] = i; parents[i] = parents[start]; continue; }
    parents[i] = stack.at(-1) ?? -1;
    // Strings end in a quote, so a line ending in a bracket can only open a block.
    if (open === '{' || open === '[') stack.push(i);
  }
  return { starts, ends, parents };
}
function lineStarts(text) {
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count++;
  const starts = new Uint32Array(count);
  for (let i = 1, at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts[i++] = at + 1;
  return { starts };
}

// Formatted text with its index. Everything about a single line is worked out when it is needed.
export class Lines {
  constructor(text, { starts, ends, parents }) { Object.assign(this, { text, starts, ends, parents, length: starts.length, json: !!ends }); }
  at(i) {
    const end = i + 1 < this.length ? this.starts[i + 1] : this.text.length, line = this.text.slice(this.starts[i], end);
    return line.endsWith('\n') ? line.slice(0, -1) : line;
  }
  parts(i) {
    const [, pad, key, , value, comma] = /^( *)(?:("(?:\\.|[^"\\])*")(: ))?(.*?)(,?)$/s.exec(this.at(i));
    return { depth: pad.length / 2, key, value, comma };
  }
  end(i) { return this.ends?.[i] ?? -1; }
  children(i) {
    let n = 0;
    for (let c = i + 1; c < this.ends[i]; c = Math.max(c, this.ends[c]) + 1) n++;
    return n;
  }
  start(i) {
    if (!/^\s*[}\]]/.test(this.at(i))) return i;
    let s = i - 1;
    while (s >= 0 && this.ends[s] !== i) s = this.ends[s] < 0 && this.parents[s] !== this.parents[i] && this.parents[s] >= 0 ? this.parents[s] : s - 1;
    return s;
  }
  path(i) {
    const parent = this.parents[i];
    if (parent < 0) return '$';
    const { key } = this.parts(i);
    if (key) { const name = JSON.parse(key); return this.path(parent) + (/^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${key}]`); }
    let n = 0;
    for (let c = parent + 1; c < i; c = Math.max(c, this.ends[c]) + 1) n++;
    return `${this.path(parent)}[${n}]`;
  }
  // The value of a line as text: a string without its quotes, or a whole block with its own indentation.
  value(i) {
    const { value, depth } = this.parts(i), end = this.end(i);
    if (end < 0) return value[0] === '"' ? JSON.parse(value) : value;
    return Array.from({ length: end - i + 1 }, (_, n) => n ? this.at(i + n).slice(depth * 2) : value).join('\n').replace(/,$/, '');
  }
  lineAt(offset) {
    let low = 0, high = this.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (this.starts[mid] <= offset) low = mid; else high = mid - 1; }
    return low;
  }
}
// What a body looks like when formatted: JSON, XML, or nothing.
export function prepare(text, mode) {
  if (mode === 'json') { const formatted = formatJson(text); if (formatted !== undefined) return { text: formatted, index: jsonIndex(formatted), format: 'json' }; }
  if (mode === 'xml') { const formatted = formatXml(text); if (formatted !== undefined) return { text: formatted, index: textIndex(formatted), format: 'xml' }; }
  return { text, index: textIndex(text), format: 'text' };
}
