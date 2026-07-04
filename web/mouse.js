// Mouse/touch → nvim_input_mouse adapter (:help nvim_input_mouse()).
//
// DOM-free by design: handlers take plain { x, y, ... } objects (px relative
// to the canvas) and emit send(button, action, modifier, row, col) — main.js
// wires DOM events in and adds the constant grid 0 (no ext_multigrid). Kept
// pure so checks.web-mouse-unit can drive it under node without a browser:
// time and animation frames are injectable (`now`, `schedule`), and cell
// metrics are read live from the options object so a pinch-zoom font rescale
// just mutates `opts.cellW/cellH` in place.
//
// The guest decides what events mean (fibrous' click-to-activate, 'mouse',
// 'mousemoveevent'); this side only translates faithfully:
//   buttons     press/drag/release with the cell deduplicated per motion —
//               nvim only cares about cell crossings, not px jitter.
//   move        unpressed motion, same dedupe; inert in the guest unless
//               'mousemoveevent' is set (fibrous' focus-follows-mouse).
//   wheel       px deltas accumulate into one tick per cell height (a
//               trackpad fires many tiny deltas; a tick per event would fly).
//   touch       a tap is a left click, a moved finger scrolls — finger up =
//               wheel down, like every touch UI. Ticks land at the current
//               finger cell (the window being scrolled). A fast release
//               flings: the scroll keeps its velocity and decays
//               exponentially (τ below), ticking at the release cell until it
//               stops or a finger lands. touchcancel (e.g. a second finger
//               starting a pinch) abandons the gesture outright.

const BUTTONS = ["left", "middle", "right"];
const TAP_SLOP_PX = 8;

// Fling physics: velocity is smoothed over the last touchmove samples; a
// release above MIN_V px/ms keeps scrolling, decaying as e^(-t/TAU) (the
// familiar iOS-ish feel) until it drops under STOP_V.
const FLING_MIN_V = 0.25;
const FLING_TAU_MS = 325;
const FLING_STOP_V = 0.02;

function mods(e) {
  return (
    (e.shiftKey ? "S-" : "") +
    (e.ctrlKey ? "C-" : "") +
    (e.altKey ? "A-" : "") +
    (e.metaKey ? "D-" : "")
  );
}

export function createMouseAdapter(opts) {
  const { send } = opts;
  const now = opts.now ?? (() => performance.now());
  const schedule = opts.schedule ?? ((cb) => requestAnimationFrame(cb));
  const cellOf = (e) => ({
    row: Math.floor(e.y / opts.cellH),
    col: Math.floor(e.x / opts.cellW),
  });

  let pressed = null; // button name while held
  let lastCell = null; // "row,col" of the last move/drag, for dedupe
  let wheelAccY = 0;
  let wheelAccX = 0;
  let touch = null; // { x0, y0, y, t, vy, moved, stopper, acc } while a finger is down
  let flingToken = 0; // bumping it orphans any scheduled fling frame
  let flingActive = false;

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

  // Momentum: integrate v(t) = v0·e^(-t/τ) frame by frame (the closed form,
  // so frame pacing doesn't change the total distance), draining px into
  // wheel ticks at the release cell.
  function fling(v, acc, cell) {
    const token = ++flingToken;
    flingActive = true;
    let last = now();
    const step = () => {
      if (token !== flingToken) return;
      const t = now();
      const decay = Math.exp(-(t - last) / FLING_TAU_MS);
      last = t;
      acc += v * FLING_TAU_MS * (1 - decay);
      v *= decay;
      acc = wheelTicks(acc, opts.cellH, "down", "up", "", cell);
      if (Math.abs(v) > FLING_STOP_V) {
        schedule(step);
      } else {
        flingActive = false;
      }
    };
    schedule(step);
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
      const scale = e.deltaMode === 1 ? opts.cellH : 1;
      const c = cellOf(e);
      const m = mods(e);
      wheelAccY = wheelTicks(wheelAccY + (e.deltaY ?? 0) * scale, opts.cellH, "down", "up", m, c);
      wheelAccX = wheelTicks(wheelAccX + (e.deltaX ?? 0) * scale, opts.cellW, "right", "left", m, c);
    },

    touchstart(e) {
      // a finger during a fling stops the scroll — and is consumed by that:
      // its release must not turn into a click
      const stopper = flingActive;
      flingToken++;
      flingActive = false;
      touch = { x0: e.x, y0: e.y, y: e.y, t: now(), vy: 0, moved: false, stopper, acc: 0 };
    },

    touchmove(e) {
      if (touch === null) return;
      const t = now();
      const dy = touch.y - e.y; // finger up = positive = scroll down
      const dt = t - touch.t;
      if (dt > 0) {
        const sample = dy / dt;
        touch.vy = touch.vy === 0 ? sample : 0.25 * touch.vy + 0.75 * sample;
      }
      touch.acc += dy;
      touch.y = e.y;
      touch.t = t;
      if (Math.abs(e.x - touch.x0) > TAP_SLOP_PX || Math.abs(e.y - touch.y0) > TAP_SLOP_PX) {
        touch.moved = true;
      }
      touch.acc = wheelTicks(touch.acc, opts.cellH, "down", "up", "", cellOf(e));
    },

    touchend() {
      if (touch === null) return;
      if (!touch.moved) {
        if (!touch.stopper) {
          const c = cellOf({ x: touch.x0, y: touch.y0 });
          send("left", "press", "", c.row, c.col);
          send("left", "release", "", c.row, c.col);
        }
      } else if (Math.abs(touch.vy) >= FLING_MIN_V) {
        fling(touch.vy, touch.acc, cellOf({ x: touch.x0, y: touch.y }));
      }
      touch = null;
    },

    touchcancel() {
      touch = null;
      flingToken++;
      flingActive = false;
    },
  };
}
