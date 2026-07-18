// Kitty graphics protocol support for the web client, DOM-free (tested by
// graphics.test.mjs under plain node).
//
// Two halves:
//
//   * GraphicsParser — a byte-stream filter for the guest's stderr. Programs
//     inside nvim (plugins writing to v:stderr) speak the kitty graphics
//     protocol by emitting APC escapes: ESC _G <keys>[;<payload>] ESC \.
//     The parser turns those into commands (transmit / delete / query, with
//     m=1...m=0 chunked payload reassembly) and passes every other byte
//     through untouched, so ordinary stderr output still reaches the console.
//
//   * Unicode-placeholder decoding + fit math for the renderer. A transmitted
//     image with a virtual placement (U=1) is displayed by ordinary text
//     cells: U+10EEEE with combining diacritics encoding (row, col) of the
//     image grid, the image id in the cell's foreground color (optionally
//     extended by a third diacritic carrying bits 24-31). The image is fitted
//     into its cols x rows cell box preserving aspect ratio, centered.
//
// Reference: https://sw.kovidgoyal.net/kitty/graphics-protocol/

// kitty's gen/rowcolumn-diacritics.txt: 297 combining characters; index 0
// encodes row/column 0. Generated data, do not hand-edit.
export const ROWCOL_DIACRITICS = [
  0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f,
  0x0346, 0x034a, 0x034b, 0x034c, 0x0350, 0x0351, 0x0352, 0x0357,
  0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369,
  0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f, 0x0483, 0x0484,
  0x0485, 0x0486, 0x0487, 0x0592, 0x0593, 0x0594, 0x0595, 0x0597,
  0x0598, 0x0599, 0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1,
  0x05a8, 0x05a9, 0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611,
  0x0612, 0x0613, 0x0614, 0x0615, 0x0616, 0x0617, 0x0657, 0x0658,
  0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6, 0x06d7, 0x06d8,
  0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2,
  0x06e4, 0x06e7, 0x06e8, 0x06eb, 0x06ec, 0x0730, 0x0732, 0x0733,
  0x0735, 0x0736, 0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743,
  0x0745, 0x0747, 0x0749, 0x074a, 0x07eb, 0x07ec, 0x07ed, 0x07ee,
  0x07ef, 0x07f0, 0x07f1, 0x07f3, 0x0816, 0x0817, 0x0818, 0x0819,
  0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822,
  0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a, 0x082b, 0x082c,
  0x082d, 0x0951, 0x0953, 0x0954, 0x0f82, 0x0f83, 0x0f86, 0x0f87,
  0x135d, 0x135e, 0x135f, 0x17dd, 0x193a, 0x1a17, 0x1a75, 0x1a76,
  0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d,
  0x1b6e, 0x1b6f, 0x1b70, 0x1b71, 0x1b72, 0x1b73, 0x1cd0, 0x1cd1,
  0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
  0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1,
  0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5, 0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9,
  0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1,
  0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1,
  0x20d4, 0x20d5, 0x20d6, 0x20d7, 0x20db, 0x20dc, 0x20e1, 0x20e7,
  0x20e9, 0x20f0, 0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2,
  0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea,
  0x2deb, 0x2dec, 0x2ded, 0x2dee, 0x2def, 0x2df0, 0x2df1, 0x2df2,
  0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
  0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d,
  0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1, 0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5,
  0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9, 0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed,
  0xa8ee, 0xa8ef, 0xa8f0, 0xa8f1, 0xaab0, 0xaab2, 0xaab3, 0xaab7,
  0xaab8, 0xaabe, 0xaabf, 0xaac1, 0xfe20, 0xfe21, 0xfe22, 0xfe23,
  0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186, 0x1d187,
  0x1d188, 0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac, 0x1d1ad, 0x1d242, 0x1d243,
  0x1d244,
];

export const PLACEHOLDER = 0x10eeee;

const DIACRITIC_INDEX = new Map(ROWCOL_DIACRITICS.map((cp, i) => [cp, i]));

// A placeholder cell's text → { row, col, idMsb } (all from its combining
// diacritics: row, then col, then optionally bits 24-31 of the image id), or
// null when the cell is not an addressable placeholder. col is null when the
// column diacritic is absent (the protocol allows inferring it from the cell
// to the left; the renderer does that).
export function decodePlaceholder(text) {
  if (text.length === 0 || text.codePointAt(0) !== PLACEHOLDER) return null;
  const marks = [];
  for (let i = 2; i < text.length; ) {
    const cp = text.codePointAt(i);
    marks.push(DIACRITIC_INDEX.get(cp) ?? null);
    i += cp > 0xffff ? 2 : 1;
  }
  if (marks.length === 0 || marks[0] === null) return null;
  return {
    row: marks[0],
    col: marks.length > 1 ? marks[1] : null,
    idMsb: marks.length > 2 && marks[2] !== null ? marks[2] : 0,
  };
}

// Aspect-preserving fit of an imgW x imgH image into a boxW x boxH box,
// centered (kitty letterboxes virtual placements the same way).
export function fitRect(imgW, imgH, boxW, boxH) {
  const scale = Math.min(boxW / imgW, boxH / imgH);
  const w = imgW * scale;
  const h = imgH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

// base64 → bytes without atob's binary-string detour (and portable to node).
export function decodeBase64(b64) {
  const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(128);
  for (let i = 0; i < ALPHA.length; i++) lookup[ALPHA.charCodeAt(i)] = i;
  let len = b64.length;
  while (len > 0 && b64[len - 1] === "=") len--;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < len; i++) {
    acc = (acc << 6) | lookup[b64.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}

const ESC = 0x1b;
const APC = 0x5f; // '_'
const ST = 0x5c; // '\'
const G = 0x47; // 'G'

// Parse "G<keys>[;<payload>]" APC control data into a command, folding
// chunked transmissions (m=1 continuations carry only their payload) into
// one command via the parser's pending state.
function parseControl(data, pending, onCommand) {
  const semi = data.indexOf(";");
  const keyPart = semi === -1 ? data.slice(1) : data.slice(1, semi);
  const payload = semi === -1 ? "" : data.slice(semi + 1);
  const keys = {};
  for (const kv of keyPart.split(",")) {
    if (kv === "") continue;
    const eq = kv.indexOf("=");
    if (eq === -1) continue;
    keys[kv.slice(0, eq)] = kv.slice(eq + 1);
  }
  const more = keys.m === "1";
  if (pending.active) {
    pending.parts.push(payload);
    if (more) return;
    const head = pending.keys;
    const full = pending.parts.join("");
    pending.active = false;
    pending.parts = [];
    emit(head, full, onCommand);
    return;
  }
  if (more) {
    pending.active = true;
    pending.keys = keys;
    pending.parts = [payload];
    return;
  }
  emit(keys, payload, onCommand);
}

function emit(keys, payload, onCommand) {
  const id = keys.i !== undefined ? Number(keys.i) : null;
  const action = keys.a ?? "t";
  if (action === "T" || action === "t") {
    onCommand({
      action: "transmit",
      id,
      cols: keys.c !== undefined ? Number(keys.c) : null,
      rows: keys.r !== undefined ? Number(keys.r) : null,
      payload,
    });
  } else if (action === "d") {
    onCommand({ action: "delete", id });
  } else if (action === "q") {
    onCommand({ action: "query", id });
  }
  // unknown actions are dropped: they were addressed to a terminal feature
  // this renderer does not implement, and passing the raw escape through
  // would only spam the console
}

// Streaming filter over stderr bytes. push() may be called with arbitrary
// chunk boundaries: escapes split anywhere (including inside the two-byte
// terminator) are buffered until complete. Non-graphics bytes are forwarded
// to onText as they are resolved, in order.
export class GraphicsParser {
  constructor({ onCommand, onText }) {
    this.onCommand = onCommand;
    this.onText = onText ?? (() => {});
    // "ground" | "esc" (ESC seen) | "apc-first" (ESC _ seen) | "apc" | "apc-esc"
    this.state = "ground";
    this.apcBytes = []; // control data of the APC being collected
    this.pending = { active: false, keys: null, parts: [] };
    this.decoder = new TextDecoder();
  }

  push(bytes) {
    let text = []; // resolved passthrough bytes for this push
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      switch (this.state) {
        case "ground":
          if (b === ESC) this.state = "esc";
          else text.push(b);
          break;
        case "esc":
          if (b === APC) {
            this.state = "apc-first";
          } else {
            // not an APC: the ESC and this byte were ordinary output
            text.push(ESC, b);
            this.state = "ground";
          }
          break;
        case "apc-first":
          if (b === G) {
            this.state = "apc";
            this.apcBytes = [b];
          } else {
            // a foreign APC: replay the prefix and fall back to passthrough
            text.push(ESC, APC, b);
            this.state = "ground";
          }
          break;
        case "apc":
          if (b === ESC) this.state = "apc-esc";
          else this.apcBytes.push(b);
          break;
        case "apc-esc":
          if (b === ST) {
            const data = String.fromCharCode(...this.apcBytes);
            this.apcBytes = [];
            this.state = "ground";
            parseControl(data, this.pending, this.onCommand);
          } else {
            // ESC inside APC data that is not the terminator: keep both
            this.apcBytes.push(ESC, b);
            this.state = "apc";
          }
          break;
      }
    }
    if (text.length > 0) this.onText(new Uint8Array(text));
  }
}
