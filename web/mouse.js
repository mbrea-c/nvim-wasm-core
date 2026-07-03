// Mouse/touch → nvim_input_mouse adapter (:help nvim_input_mouse()).
//
// DOM-free by design: handlers take plain { x, y, ... } objects (px relative
// to the canvas) and emit send(button, action, modifier, row, col) — main.js
// wires DOM events in and adds the constant grid 0 (no ext_multigrid). Kept
// pure so checks.web-mouse-unit can drive it under node without a browser.
//
// The guest decides what events mean (fibrous' click-to-activate, 'mouse',
// 'mousemoveevent'); this side only translates faithfully:
//   buttons     press/drag/release with the cell deduplicated per motion —
//               nvim only cares about cell crossings, not px jitter.
//   move        unpressed motion, same dedupe; inert in the guest unless
//               'mousemoveevent' is set (fibrous' focus-follows-mouse).
//   wheel       px deltas accumulate into one tick per cell height (a
//               trackpad fires many tiny deltas; a tick per event would fly).
//   touch       minimal mobile support: a tap is a left click, a moved finger
//               scrolls — finger up = wheel down, like every touch UI. Ticks
//               land at the current finger cell (the window being scrolled).

const BUTTONS = ["left", "middle", "right"];
const TAP_SLOP_PX = 8;

function mods(e) {
  return (
    (e.shiftKey ? "S-" : "") +
    (e.ctrlKey ? "C-" : "") +
    (e.altKey ? "A-" : "") +
    (e.metaKey ? "D-" : "")
  );
}

export function createMouseAdapter({ cellW, cellH, send }) {
  const cellOf = (e) => ({ row: Math.floor(e.y / cellH), col: Math.floor(e.x / cellW) });

  let pressed = null; // button name while held
  let lastCell = null; // "row,col" of the last move/drag, for dedupe
  let wheelAccY = 0;
  let wheelAccX = 0;
  let touch = null; // { x0, y0, y, moved, acc } while a finger is down

  // Drain a px accumulator into whole-cell wheel ticks; returns the remainder.
  function wheelTicks(acc, unit, fwd, back, modifier, cell) {
    while (acc >= unit) {
      send("wheel", fwd, modifier, cell.row, cell.col);
      acc -= unit;
    }
    while (acc <= -unit) {
      send("wheel", back, modifier, cell.row, cell.col);
      acc += unit;
    }
    return acc;
  }

  return {
    mousedown(e) {
      const button = BUTTONS[e.button];
      if (button === undefined) return;
      const c = cellOf(e);
      pressed = button;
      lastCell = `${c.row},${c.col}`;
      send(button, "press", mods(e), c.row, c.col);
    },

    mouseup(e) {
      const button = BUTTONS[e.button];
      pressed = null;
      if (button === undefined) return;
      const c = cellOf(e);
      send(button, "release", mods(e), c.row, c.col);
    },

    mousemove(e) {
      const c = cellOf(e);
      const key = `${c.row},${c.col}`;
      if (key === lastCell) return;
      lastCell = key;
      if (pressed !== null) {
        send(pressed, "drag", mods(e), c.row, c.col);
      } else {
        send("move", "", mods(e), c.row, c.col);
      }
    },

    wheel(e) {
      // deltaMode 1 = lines (Firefox with a real wheel); 0 = pixels
      const scale = e.deltaMode === 1 ? cellH : 1;
      const c = cellOf(e);
      const m = mods(e);
      wheelAccY = wheelTicks(wheelAccY + (e.deltaY ?? 0) * scale, cellH, "down", "up", m, c);
      wheelAccX = wheelTicks(wheelAccX + (e.deltaX ?? 0) * scale, cellW, "right", "left", m, c);
    },

    touchstart(e) {
      touch = { x0: e.x, y0: e.y, y: e.y, moved: false, acc: 0 };
    },

    touchmove(e) {
      if (touch === null) return;
      touch.acc += touch.y - e.y; // finger up = positive = scroll down
      touch.y = e.y;
      if (Math.abs(e.x - touch.x0) > TAP_SLOP_PX || Math.abs(e.y - touch.y0) > TAP_SLOP_PX) {
        touch.moved = true;
      }
      touch.acc = wheelTicks(touch.acc, cellH, "down", "up", "", cellOf(e));
    },

    touchend() {
      if (touch === null) return;
      if (!touch.moved) {
        const c = cellOf({ x: touch.x0, y: touch.y0 });
        send("left", "press", "", c.row, c.col);
        send("left", "release", "", c.row, c.col);
      }
      touch = null;
    },
  };
}
