// Unit tests for the DOM-free mouse/touch → nvim_input_mouse adapter
// (web/mouse.js). Run with `node --test web/mouse.test.mjs`; wired into
// `nix flake check` as checks.web-mouse-unit. The adapter is pure state +
// callbacks so it can be exercised here without a DOM: handlers take plain
// { x, y, ... } objects (px relative to the canvas) and emit
// send(button, action, modifier, row, col) calls — main.js adds the DOM
// event plumbing and the constant grid 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMouseAdapter } from "./mouse.js";

// cellW=10/cellH=20 keeps px→cell math easy to eyeball. `clock` fakes
// performance.now + requestAnimationFrame so fling physics run
// deterministically: step(dt) advances time and fires the pending frame.
function make() {
  const sent = [];
  let t = 0;
  let pending = [];
  const m = createMouseAdapter({
    cellW: 10,
    cellH: 20,
    send: (...args) => sent.push(args),
    now: () => t,
    schedule: (cb) => pending.push(cb),
  });
  const clock = {
    advance(dt) {
      t += dt;
    },
    step(dt) {
      t += dt;
      const frame = pending;
      pending = [];
      for (const cb of frame) cb();
    },
    get scheduled() {
      return pending.length > 0;
    },
  };
  return { m, sent, clock };
}

test("press/release map px to cells, buttons by index", () => {
  const { m, sent } = make();
  m.mousedown({ x: 35, y: 45, button: 0 });
  m.mouseup({ x: 35, y: 45, button: 0 });
  m.mousedown({ x: 5, y: 5, button: 2 });
  m.mouseup({ x: 5, y: 5, button: 2 });
  m.mousedown({ x: 5, y: 5, button: 1 });
  m.mouseup({ x: 5, y: 5, button: 1 });
  assert.deepEqual(sent, [
    ["left", "press", "", 2, 3],
    ["left", "release", "", 2, 3],
    ["right", "press", "", 0, 0],
    ["right", "release", "", 0, 0],
    ["middle", "press", "", 0, 0],
    ["middle", "release", "", 0, 0],
  ]);
});

test("modifier keys arrive as the S-/C-/A-/D- prefix string", () => {
  const { m, sent } = make();
  m.mousedown({ x: 0, y: 0, button: 0, ctrlKey: true, shiftKey: true });
  assert.deepEqual(sent, [["left", "press", "S-C-", 0, 0]]);
});

test("unpressed motion sends 'move', deduplicated per cell", () => {
  const { m, sent } = make();
  m.mousemove({ x: 3, y: 3 });
  m.mousemove({ x: 7, y: 9 }); // same cell (0,0): dropped
  m.mousemove({ x: 13, y: 3 }); // cell (0,1)
  assert.deepEqual(sent, [
    ["move", "", "", 0, 0],
    ["move", "", "", 0, 1],
  ]);
});

test("motion with a button held sends 'drag' with that button", () => {
  const { m, sent } = make();
  m.mousedown({ x: 5, y: 5, button: 0 });
  m.mousemove({ x: 7, y: 5 }); // same cell: dropped
  m.mousemove({ x: 25, y: 45 }); // cell (2,2)
  m.mouseup({ x: 25, y: 45, button: 0 });
  assert.deepEqual(sent, [
    ["left", "press", "", 0, 0],
    ["left", "drag", "", 2, 2],
    ["left", "release", "", 2, 2],
  ]);
});

test("wheel accumulates pixel deltas into one tick per cell height", () => {
  const { m, sent } = make();
  m.wheel({ x: 15, y: 25, deltaY: 12, deltaMode: 0 }); // acc 12 < 20: nothing
  m.wheel({ x: 15, y: 25, deltaY: 12, deltaMode: 0 }); // acc 24: one tick
  assert.deepEqual(sent, [["wheel", "down", "", 1, 1]]);
  m.wheel({ x: 15, y: 25, deltaY: -45, deltaMode: 0 }); // direction flip: two up
  assert.deepEqual(sent.slice(1), [
    ["wheel", "up", "", 1, 1],
    ["wheel", "up", "", 1, 1],
  ]);
});

test("line-mode wheel deltas count as whole cells", () => {
  const { m, sent } = make();
  m.wheel({ x: 0, y: 0, deltaY: 3, deltaMode: 1 }); // 3 lines
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[0], ["wheel", "down", "", 0, 0]);
});

test("a touch tap is a left click at the touched cell", () => {
  const { m, sent } = make();
  m.touchstart({ x: 35, y: 45 });
  m.touchmove({ x: 38, y: 47 }); // sub-slop jitter: still a tap
  m.touchend();
  assert.deepEqual(sent, [
    ["left", "press", "", 2, 3],
    ["left", "release", "", 2, 3],
  ]);
});

test("a touch drag scrolls: finger up = wheel down, and is not a tap", () => {
  const { m, sent, clock } = make();
  m.touchstart({ x: 5, y: 100 });
  clock.advance(16);
  m.touchmove({ x: 5, y: 75 }); // 25px up: one wheel down (cellH 20), acc 5
  clock.advance(16);
  m.touchmove({ x: 5, y: 35 }); // 40px more: two wheel down
  m.touchend();
  // ticks land at the CURRENT finger cell — that's the window being scrolled
  assert.deepEqual(sent.slice(0, 3), [
    ["wheel", "down", "", 3, 0],
    ["wheel", "down", "", 1, 0],
    ["wheel", "down", "", 1, 0],
  ]);
});

test("a fast swipe flings: ticks keep coming after touchend, then decay out", () => {
  const { m, sent, clock } = make();
  m.touchstart({ x: 5, y: 400 });
  // 2.5 px/ms upward — an emphatic flick
  clock.advance(16);
  m.touchmove({ x: 5, y: 360 });
  clock.advance(16);
  m.touchmove({ x: 5, y: 320 });
  clock.advance(16);
  m.touchmove({ x: 5, y: 280 });
  m.touchend();
  assert.ok(clock.scheduled, "no fling frame scheduled after a fast swipe");

  const before = sent.length;
  let frames = 0;
  while (clock.scheduled && frames < 1000) {
    clock.step(16);
    frames++;
  }
  assert.ok(frames < 1000, "fling never stopped");
  const extra = sent.slice(before);
  assert.ok(extra.length >= 3, `expected momentum ticks, got ${extra.length}`);
  // all momentum ticks continue the gesture: wheel down at the release cell
  for (const call of extra) {
    assert.deepEqual(call, ["wheel", "down", "", 14, 0]);
  }
});

test("a slow drag does not fling", () => {
  const { m, sent, clock } = make();
  m.touchstart({ x: 5, y: 100 });
  clock.advance(100);
  m.touchmove({ x: 5, y: 95 }); // 0.05 px/ms: a deliberate nudge
  clock.advance(100);
  m.touchmove({ x: 5, y: 90 });
  m.touchend();
  assert.equal(clock.scheduled, false);
});

test("touching down during a fling stops it, and that touch is not a tap", () => {
  const { m, sent, clock } = make();
  m.touchstart({ x: 5, y: 400 });
  clock.advance(16);
  m.touchmove({ x: 5, y: 350 });
  clock.advance(16);
  m.touchmove({ x: 5, y: 300 });
  m.touchend();
  assert.ok(clock.scheduled);
  clock.step(16); // fling is live

  m.touchstart({ x: 5, y: 200 }); // finger down: stop the scroll
  clock.step(16);
  const before = sent.length;
  clock.step(16);
  assert.equal(sent.length, before, "fling kept ticking after touchdown");
  m.touchend(); // the stopping touch must not click
  assert.equal(sent.length, before);
});

test("touchcancel abandons the gesture: no tap, no fling", () => {
  const { m, sent, clock } = make();
  m.touchstart({ x: 35, y: 45 });
  m.touchcancel();
  m.touchend();
  assert.deepEqual(sent, []);
  assert.equal(clock.scheduled, false);
});

test("cell metrics are read live from the options (pinch rescale)", () => {
  const sent = [];
  const opts = { cellW: 10, cellH: 20, send: (...args) => sent.push(args) };
  const m = createMouseAdapter(opts);
  opts.cellW = 20;
  opts.cellH = 40;
  m.mousedown({ x: 35, y: 45, button: 0 });
  assert.deepEqual(sent, [["left", "press", "", 1, 1]]);
});
