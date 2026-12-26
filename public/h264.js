// Cuts the H.264 stream of screenrecord into pictures for the browser's decoder. No page access, so the tests can use it.
const SLICE = 1, KEY_SLICE = 5, SPS = 7, PPS = 8;
const join = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const START = Uint8Array.of(0, 0, 0, 1);

export class Pictures {
  rest = new Uint8Array(0);
  settings = new Map();
  slices = [];
  key = false;
  // The parameters of the stream, as the decoder names them. Known after the first settings.
  codec;
  // Every unit starts with 00 00 01. The last one is only complete when the next begins, or when `flush` says so.
  push(bytes) {
    const all = this.rest.length ? join([this.rest, bytes]) : bytes, out = [];
    let from = -1;
    for (let i = 0; i + 2 < all.length; i++) {
      if (all[i + 2] > 1) { i += 2; continue; }
      if (all[i] || all[i + 1] || all[i + 2] !== 1) continue;
      if (from >= 0) this.unit(all.subarray(from, i), out);
      from = i + 3;
      i += 2;
    }
    this.rest = from >= 0 ? all.slice(from - 3) : all.slice();
    return out;
  }
  // Nothing more came for a moment, so what is here is whole. Without this a still screen would lag one picture behind.
  flush() {
    const out = [], { rest } = this;
    if (rest.length > 4 && !rest[0] && !rest[1] && rest[2] === 1) { this.unit(rest.subarray(3), out); this.rest = new Uint8Array(0); }
    this.picture(out);
    return out;
  }
  unit(raw, out) {
    let end = raw.length;
    while (end && !raw[end - 1]) end--;
    if (end < 2) return;
    const nal = raw.slice(0, end), type = nal[0] & 31;
    if (type === SPS || type === PPS) {
      this.picture(out);
      this.settings.set(type, nal);
      if (type === SPS && nal.length > 3) this.codec = `avc1.${[...nal.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    } else if (type === SLICE || type === KEY_SLICE) {
      // A picture may be several slices. The first says it starts at block 0, which is a single 1 bit.
      if (nal[1] & 0x80) this.picture(out);
      this.slices.push(nal);
      this.key = type === KEY_SLICE;
    }
  }
  picture(out) {
    if (!this.slices.length) return;
    const units = [...(this.key ? this.settings.values() : []), ...this.slices];
    out.push({ key: this.key, data: join(units.flatMap((u) => [START, u])) });
    this.slices = [];
  }
}
