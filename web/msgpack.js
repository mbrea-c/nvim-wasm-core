// Minimal msgpack codec for the Neovim msgpack-RPC channel. Self-written from
// the msgpack spec (https://github.com/msgpack/msgpack/blob/master/spec.md);
// covers exactly what the RPC needs: nil/bool/int/float64/str/bin/array/map
// plus ext (Neovim Buffer/Window/Tabpage handles), decoded as
// { ext: type, data: Uint8Array }.

export function encode(value) {
  const out = new Writer();
  encodeInto(out, value);
  return out.bytes();
}

class Writer {
  constructor() {
    this.buf = new Uint8Array(256);
    this.view = new DataView(this.buf.buffer);
    this.len = 0;
  }
  need(n) {
    if (this.len + n <= this.buf.length) return;
    const grown = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    grown.set(this.buf.subarray(0, this.len));
    this.buf = grown;
    this.view = new DataView(grown.buffer);
  }
  u8(v) { this.need(1); this.buf[this.len++] = v; }
  u16(v) { this.need(2); this.view.setUint16(this.len, v); this.len += 2; }
  u32(v) { this.need(4); this.view.setUint32(this.len, v); this.len += 4; }
  f64(v) { this.need(8); this.view.setFloat64(this.len, v); this.len += 8; }
  raw(bytes) { this.need(bytes.length); this.buf.set(bytes, this.len); this.len += bytes.length; }
  bytes() { return this.buf.slice(0, this.len); }
}

const utf8encode = new TextEncoder();

function encodeInto(out, v) {
  if (v === null || v === undefined) return out.u8(0xc0);
  if (v === false) return out.u8(0xc2);
  if (v === true) return out.u8(0xc3);
  if (typeof v === "number") {
    if (Number.isSafeInteger(v)) {
      if (v >= 0) {
        if (v < 0x80) return out.u8(v);
        if (v < 0x100) { out.u8(0xcc); return out.u8(v); }
        if (v < 0x10000) { out.u8(0xcd); return out.u16(v); }
        if (v < 0x100000000) { out.u8(0xce); return out.u32(v); }
      } else {
        if (v >= -32) return out.u8(0x100 + v);
        if (v >= -0x80) { out.u8(0xd0); return out.u8(v & 0xff); }
        if (v >= -0x8000) { out.u8(0xd1); return out.u16(v & 0xffff); }
        if (v >= -0x80000000) { out.u8(0xd2); return out.u32(v >>> 0); }
      }
    }
    out.u8(0xcb);
    return out.f64(v);
  }
  if (typeof v === "string") {
    const b = utf8encode.encode(v);
    if (b.length < 32) out.u8(0xa0 | b.length);
    else if (b.length < 0x100) { out.u8(0xd9); out.u8(b.length); }
    else if (b.length < 0x10000) { out.u8(0xda); out.u16(b.length); }
    else { out.u8(0xdb); out.u32(b.length); }
    return out.raw(b);
  }
  if (v instanceof Uint8Array) {
    if (v.length < 0x100) { out.u8(0xc4); out.u8(v.length); }
    else if (v.length < 0x10000) { out.u8(0xc5); out.u16(v.length); }
    else { out.u8(0xc6); out.u32(v.length); }
    return out.raw(v);
  }
  if (Array.isArray(v)) {
    if (v.length < 16) out.u8(0x90 | v.length);
    else if (v.length < 0x10000) { out.u8(0xdc); out.u16(v.length); }
    else { out.u8(0xdd); out.u32(v.length); }
    for (const item of v) encodeInto(out, item);
    return;
  }
  if (typeof v === "object") {
    const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
    if (entries.length < 16) out.u8(0x80 | entries.length);
    else if (entries.length < 0x10000) { out.u8(0xde); out.u16(entries.length); }
    else { out.u8(0xdf); out.u32(entries.length); }
    for (const [k, val] of entries) {
      encodeInto(out, k);
      encodeInto(out, val);
    }
    return;
  }
  throw new TypeError(`msgpack: cannot encode ${typeof v}`);
}

// Streaming decoder: feed raw chunks as they arrive on the wire, get back
// every message that is complete so far. Incomplete trailing bytes are kept
// for the next push().
export class StreamDecoder {
  constructor() {
    this.buf = new Uint8Array(0);
  }

  push(chunk) {
    if (this.buf.length === 0) this.buf = chunk;
    else {
      const merged = new Uint8Array(this.buf.length + chunk.length);
      merged.set(this.buf);
      merged.set(chunk, this.buf.length);
      this.buf = merged;
    }
    const messages = [];
    const view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.length);
    let pos = 0;
    for (;;) {
      const r = new Reader(this.buf, view, pos);
      try {
        messages.push(r.value());
      } catch (e) {
        if (e === INCOMPLETE) break;
        throw e;
      }
      pos = r.pos;
    }
    this.buf = pos === 0 ? this.buf : this.buf.slice(pos);
    return messages;
  }
}

const INCOMPLETE = Symbol("incomplete");
const utf8decode = new TextDecoder("utf-8", { fatal: false });

class Reader {
  constructor(buf, view, pos) {
    this.buf = buf;
    this.view = view;
    this.pos = pos;
  }
  need(n) { if (this.pos + n > this.buf.length) throw INCOMPLETE; }
  u8() { this.need(1); return this.buf[this.pos++]; }
  u16() { this.need(2); const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.pos); this.pos += 4; return v; }
  take(n) { this.need(n); const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return v; }
  str(n) { return utf8decode.decode(this.take(n)); }
  arr(n) { const v = new Array(n); for (let i = 0; i < n; i++) v[i] = this.value(); return v; }
  map(n) {
    const v = {};
    for (let i = 0; i < n; i++) {
      const k = this.value();
      v[typeof k === "string" ? k : String(k)] = this.value();
    }
    return v;
  }
  ext(n) {
    this.need(1 + n);
    const type = this.view.getInt8(this.pos);
    this.pos += 1;
    return { ext: type, data: this.take(n).slice() };
  }
  value() {
    const c = this.u8();
    if (c < 0x80) return c;
    if (c >= 0xe0) return c - 0x100;
    if (c < 0x90) return this.map(c & 0x0f);
    if (c < 0xa0) return this.arr(c & 0x0f);
    if (c < 0xc0) return this.str(c & 0x1f);
    switch (c) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: return this.take(this.u8()).slice();
      case 0xc5: return this.take(this.u16()).slice();
      case 0xc6: return this.take(this.u32()).slice();
      case 0xc7: { const n = this.u8(); return this.ext(n); }
      case 0xc8: { const n = this.u16(); return this.ext(n); }
      case 0xc9: { const n = this.u32(); return this.ext(n); }
      case 0xca: { this.need(4); const v = this.view.getFloat32(this.pos); this.pos += 4; return v; }
      case 0xcb: { this.need(8); const v = this.view.getFloat64(this.pos); this.pos += 8; return v; }
      case 0xcc: return this.u8();
      case 0xcd: return this.u16();
      case 0xce: return this.u32();
      case 0xcf: { this.need(8); const v = this.view.getBigUint64(this.pos); this.pos += 8; return v <= Number.MAX_SAFE_INTEGER ? Number(v) : v; }
      case 0xd0: { this.need(1); const v = this.view.getInt8(this.pos); this.pos += 1; return v; }
      case 0xd1: { this.need(2); const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
      case 0xd2: { this.need(4); const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
      case 0xd3: { this.need(8); const v = this.view.getBigInt64(this.pos); this.pos += 8; return v >= Number.MIN_SAFE_INTEGER && v <= Number.MAX_SAFE_INTEGER ? Number(v) : v; }
      case 0xd4: return this.ext(1);
      case 0xd5: return this.ext(2);
      case 0xd6: return this.ext(4);
      case 0xd7: return this.ext(8);
      case 0xd8: return this.ext(16);
      case 0xd9: return this.str(this.u8());
      case 0xda: return this.str(this.u16());
      case 0xdb: return this.str(this.u32());
      case 0xdc: return this.arr(this.u16());
      case 0xdd: return this.arr(this.u32());
      case 0xde: return this.map(this.u16());
      case 0xdf: return this.map(this.u32());
      default: throw new Error(`msgpack: unhandled byte 0x${c.toString(16)}`);
    }
  }
}
