// What a bug report is packed with: a ZIP writer, a HAR cut down to what the report may show, and template texts. Pure functions.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
const UTF8_NAMES = 0x800, DEFLATE = 8, VERSION = 20, LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, MAX_SIZE = 0xffffffff;
// Files are { name, data }, where data is text or bytes. For files that fit in memory, so without ZIP64.
export async function zip(files, at = new Date()) {
  const parts = [], central = [], time = at.getHours() << 11 | at.getMinutes() << 5 | at.getSeconds() >> 1, date = Math.max(0, at.getFullYear() - 1980) << 9 | at.getMonth() + 1 << 5 | at.getDate();
  let offset = 0;
  for (const { name, data } of files) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data, packed = await deflate(bytes), title = new TextEncoder().encode(name);
    const common = (view, from) => { [[VERSION, 2], [UTF8_NAMES, 2], [DEFLATE, 2], [time, 2], [date, 2], [crc32(bytes), 4], [packed.length, 4], [bytes.length, 4], [title.length, 2]].reduce((p, [v, n]) => { if (n === 2) view.setUint16(p, v, true); else view.setUint32(p, v, true); return p + n; }, from); };
    const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, LOCAL, true); common(head, 4);
    entry.setUint32(0, CENTRAL, true); entry.setUint16(4, VERSION, true); common(entry, 6); entry.setUint32(42, offset, true);
    parts.push(head, title, packed);
    central.push(entry, title);
    offset += head.byteLength + title.length + packed.length;
    if (offset > MAX_SIZE) throw new Error('The report is too large for one ZIP file');
  }
  const end = new DataView(new ArrayBuffer(22)), size = central.reduce((n, p) => n + p.byteLength, 0);
  end.setUint32(0, END, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

// Leaves out the parts that are switched off and hides sensitive data. What is not text can't be cleaned, so it goes.
export function trimHar(har, { sections, redactor }) {
  const on = (k) => sections.includes(k), heads = (list, wanted) => !wanted ? [] : redactor ? list.map(({ name, value }) => ({ name, value: redactor.header(name, value) })) : list;
  const entry = (e) => {
    const { postData, ...request } = e.request, { text, encoding, ...content } = e.response.content, url = redactor ? redactor.url(request.url) : request.url, clean = (t) => redactor ? redactor.text(t) : t, readable = !redactor || !postData?.text.includes('\ufffd');
    return {
      ...e, ...(on('timing') ? {} : { timings: { send: -1, wait: -1, receive: -1 } }),
      request: { ...request, url, headers: heads(request.headers, on('requestHeaders')), queryString: [...(URL.parse(url)?.searchParams ?? [])].map(([name, value]) => ({ name, value })), ...(postData && on('requestBody') && readable ? { postData: { ...postData, text: clean(postData.text) } } : {}) },
      response: { ...e.response, redirectURL: clean(e.response.redirectURL), headers: heads(e.response.headers, on('responseHeaders')), content: { ...content, ...(text !== undefined && on('responseBody') && !(redactor && encoding) ? { text: clean(text), encoding } : {}) } },
    };
  };
  return { log: { ...har.log, entries: har.log.entries.map(entry) } };
}

/* Own templates */
export const FACTS = ['method', 'host', 'path', 'status', 'duration', 'environment', 'device'];
export const fillIn = (text, facts) => String(text ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (all, name) => FACTS.includes(name) ? String(facts[name] ?? 'N/A') : all);
export function checkReports(value) {
  const templates = Object.entries(value?.templates ?? {}).map(([name, t]) => {
    if (!name.trim() || name.length > 80) throw new Error('Enter a name of up to 80 characters for the template');
    return [name.trim(), Object.fromEntries(['title', 'severity', 'description', 'steps', 'expected', 'actual', 'notes'].map((k) => [k, String(t?.[k] ?? '').slice(0, 20_000)]))];
  });
  return { templates: Object.fromEntries(templates) };
}
