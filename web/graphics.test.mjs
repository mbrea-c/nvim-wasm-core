// Unit tests for the DOM-free kitty-graphics support module (web/graphics.js).
// Run with `node --test web/graphics.test.mjs`; wired into `nix flake check`
// as checks.web-mouse-unit alongside the other web client units.
//
// The module has two halves, both pure:
//   * GraphicsParser — a byte-stream filter for the guest's stderr: kitty
//     graphics APC sequences (ESC _G ... ESC \) become commands (transmit /
//     delete / query, with chunked payload reassembly), everything else
//     passes through untouched.
//   * placeholder decoding + fit math — the Unicode-placeholder side the
//     renderer uses: U+10EEEE cells whose combining diacritics encode
//     (row, col) and whose foreground color carries the image id, plus the
//     aspect-preserving fit of an image into its cols x rows cell box.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GraphicsParser,
  ROWCOL_DIACRITICS,
  decodePlaceholder,
  fitRect,
  decodeBase64,
} from "./graphics.js";

const enc = new TextEncoder();
const dec = new TextDecoder();

function make() {
  const commands = [];
  const text = [];
  const p = new GraphicsParser({
    onCommand: (c) => commands.push(c),
    onText: (bytes) => text.push(dec.decode(bytes)),
  });
  return { p, commands, text };
}

const apc = (body) => `\x1b_G${body}\x1b\\`;

// --- GraphicsParser: APC command parsing ---

test("single transmit-and-display command", () => {
  const { p, commands, text } = make();
  p.push(enc.encode(apc("a=T,U=1,f=100,t=d,q=2,i=123,c=4,r=2;QUJD")));
  assert.deepEqual(commands, [
    { action: "transmit", id: 123, cols: 4, rows: 2, payload: "QUJD" },
  ]);
  assert.deepEqual(text, []);
});

test("chunked transmission reassembles m=1 ... m=0 into one command", () => {
  const { p, commands } = make();
  p.push(enc.encode(apc("a=T,U=1,f=100,t=d,q=2,i=9,c=1,r=1,m=1;QUJD")));
  assert.deepEqual(commands, []);
  p.push(enc.encode(apc("m=1;RUZH")));
  assert.deepEqual(commands, []);
  p.push(enc.encode(apc("m=0;SA==")));
  assert.deepEqual(commands, [
    { action: "transmit", id: 9, cols: 1, rows: 1, payload: "QUJDRUZHSA==" },
  ]);
});

test("delete command", () => {
  const { p, commands } = make();
  p.push(enc.encode(apc("a=d,d=I,i=7")));
  assert.deepEqual(commands, [{ action: "delete", id: 7 }]);
});

test("capability query is surfaced as a query command", () => {
  const { p, commands } = make();
  p.push(enc.encode(apc("a=q,i=42,s=1,v=1,t=d,f=24;AAAA")));
  assert.equal(commands.length, 1);
  assert.equal(commands[0].action, "query");
  assert.equal(commands[0].id, 42);
});

test("escape split across push boundaries, including a split ST", () => {
  const { p, commands } = make();
  const bytes = enc.encode(apc("a=T,U=1,f=100,t=d,q=2,i=5,c=2,r=2;QUJD"));
  // feed one byte at a time: the parser must buffer partial ESC prefixes
  // and the ESC of the terminator without emitting anything early
  for (const b of bytes) p.push(new Uint8Array([b]));
  assert.deepEqual(commands, [
    { action: "transmit", id: 5, cols: 2, rows: 2, payload: "QUJD" },
  ]);
});

// --- GraphicsParser: passthrough of everything that is not graphics ---

test("plain text passes through around commands", () => {
  const { p, commands, text } = make();
  p.push(enc.encode(`before ${apc("a=d,d=I,i=1")}after`));
  assert.deepEqual(commands, [{ action: "delete", id: 1 }]);
  assert.equal(text.join(""), "before after");
});

test("non-APC escape sequences pass through untouched", () => {
  const { p, commands, text } = make();
  p.push(enc.encode("\x1b[c plain \x1b]5522;x\x07"));
  assert.deepEqual(commands, []);
  assert.equal(text.join(""), "\x1b[c plain \x1b]5522;x\x07");
});

test("foreign (non-G) APC passes through untouched", () => {
  const { p, commands, text } = make();
  p.push(enc.encode("\x1b_Xsomething\x1b\\"));
  assert.deepEqual(commands, []);
  assert.equal(text.join(""), "\x1b_Xsomething\x1b\\");
});

test("trailing lone ESC is held, then resolved by the next push", () => {
  const { p, text } = make();
  p.push(enc.encode("abc\x1b"));
  assert.equal(text.join(""), "abc");
  p.push(enc.encode("[m tail"));
  assert.equal(text.join(""), "abc\x1b[m tail");
});

// --- placeholder decoding ---

test("placeholder cluster decodes row, col and id msb", () => {
  const cell = String.fromCodePoint(
    0x10eeee,
    ROWCOL_DIACRITICS[2],
    ROWCOL_DIACRITICS[5]
  );
  assert.deepEqual(decodePlaceholder(cell), { row: 2, col: 5, idMsb: 0 });
  const withMsb = String.fromCodePoint(
    0x10eeee,
    ROWCOL_DIACRITICS[0],
    ROWCOL_DIACRITICS[1],
    ROWCOL_DIACRITICS[3]
  );
  assert.deepEqual(decodePlaceholder(withMsb), { row: 0, col: 1, idMsb: 3 });
});

test("placeholder without a column diacritic reports col null", () => {
  const cell = String.fromCodePoint(0x10eeee, ROWCOL_DIACRITICS[4]);
  assert.deepEqual(decodePlaceholder(cell), { row: 4, col: null, idMsb: 0 });
});

test("non-placeholder cells decode to null", () => {
  assert.equal(decodePlaceholder("A"), null);
  assert.equal(decodePlaceholder(" "), null);
  assert.equal(decodePlaceholder(""), null);
  // placeholder char alone (no row diacritic) is not addressable
  assert.equal(decodePlaceholder(String.fromCodePoint(0x10eeee)), null);
});

test("diacritics table matches the kitty spec shape", () => {
  assert.equal(ROWCOL_DIACRITICS.length, 297);
  assert.equal(ROWCOL_DIACRITICS[0], 0x0305);
  assert.equal(ROWCOL_DIACRITICS[296], 0x1d244);
});

// --- fit math ---

test("fitRect letterboxes preserving aspect ratio, centered", () => {
  // wide image into a square box: full width, vertically centered
  assert.deepEqual(fitRect(200, 100, 80, 80), { x: 0, y: 20, w: 80, h: 40 });
  // tall image into a wide box: full height, horizontally centered
  assert.deepEqual(fitRect(50, 100, 200, 100), { x: 75, y: 0, w: 50, h: 100 });
  // exact fit
  assert.deepEqual(fitRect(40, 20, 80, 40), { x: 0, y: 0, w: 80, h: 40 });
});

// --- base64 ---

test("decodeBase64 round-trips bytes", () => {
  const b64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]).toString("base64");
  assert.deepEqual(
    Array.from(decodeBase64(b64)),
    [0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]
  );
});
