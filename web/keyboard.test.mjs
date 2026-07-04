// Unit tests for the DOM-free virtual-keyboard focus policy (web/keyboard.js).
// Run with `node --test web/keyboard.test.mjs`; wired into `nix flake check`
// as checks.web-mouse-unit. The policy decides WHEN the hidden IME relay gains or
// loses focus (= when the mobile OSK shows/hides); main.js supplies the
// actual textarea focus/blur and the DOM events.
//
// The load-bearing cases come from a real Android failure:
//   * nvim's ui_flush hardcodes mode_change("replace") whenever the cursor
//     sits behind a higher-zindex float, so scrolling a float-heavy UI emits
//     replace/normal bursts — treating "replace" as a summon made the
//     keyboard flicker on scroll. Unrecognized modes must be NEUTRAL.
//   * you can't reach insert mode without a keyboard (chicken and egg), so a
//     toggle button pins the keyboard up through normal-mode navigation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyboardFocus } from "./keyboard.js";

function make(opts = {}) {
  const log = [];
  let timers = [];
  let nextId = 1;
  const kb = createKeyboardFocus({
    coarse: true,
    focus: () => log.push("focus"),
    blur: () => log.push("blur"),
    setTimeout: (cb, ms) => {
      const id = nextId++;
      timers.push({ id, cb, ms });
      return id;
    },
    clearTimeout: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    ...opts,
  });
  const runTimers = () => {
    const due = timers;
    timers = [];
    for (const t of due) t.cb();
  };
  return { kb, log, runTimers, pendingTimers: () => timers.length };
}

test("desktop (fine pointer): focused at attach, mode changes never blur", () => {
  const { kb, log, runTimers } = make({ coarse: false });
  assert.deepEqual(log, ["focus"]);
  kb.onMode("normal");
  kb.onMode("visual");
  runTimers();
  assert.deepEqual(log, ["focus"]);
});

test("touch: insert summons immediately, normal dismisses after the grace delay", () => {
  const { kb, log, runTimers } = make();
  assert.deepEqual(log, []); // no keyboard until the guest wants text
  kb.onMode("insert");
  assert.deepEqual(log, ["focus"]);
  kb.onMode("normal");
  assert.deepEqual(log, ["focus"]); // not yet — dismissal is debounced
  runTimers();
  assert.deepEqual(log, ["focus", "blur"]);
});

test("cmdline and terminal also summon", () => {
  const { kb, log } = make();
  kb.onMode("cmdline_normal");
  kb.onMode("terminal");
  assert.deepEqual(log, ["focus", "focus"]);
});

test("replace (the behind-float artifact) and unknown modes are neutral", () => {
  const { kb, log, runTimers } = make();
  // gliding in normal mode across floats: replace/normal bursts
  for (let i = 0; i < 3; i++) {
    kb.onMode("replace");
    kb.onMode("normal");
  }
  kb.onMode("showmatch");
  runTimers();
  assert.deepEqual(log, []); // keyboard was down and stays down — no flicker
});

test("an insert -> normal -> insert burst never blurs", () => {
  const { kb, log, runTimers } = make();
  kb.onMode("insert");
  kb.onMode("normal");
  kb.onMode("insert"); // cancels the pending dismissal
  runTimers();
  assert.deepEqual(log.filter((x) => x === "blur"), []);
});

test("toggle pins the keyboard up through normal mode, second toggle drops it", () => {
  const { kb, log, runTimers } = make();
  assert.equal(kb.toggle(), true);
  assert.deepEqual(log, ["focus"]);
  kb.onMode("normal");
  kb.onMode("visual");
  runTimers();
  assert.deepEqual(log, ["focus"]); // pinned: mode changes cannot dismiss
  assert.equal(kb.toggle(), false);
  assert.deepEqual(log, ["focus", "blur"]);
  // unpinned again: mode-driven dismissal resumes
  kb.onMode("insert");
  kb.onMode("normal");
  runTimers();
  assert.deepEqual(log, ["focus", "blur", "focus", "blur"]);
});

test("poke refocuses when the guest still wants text (OSK dismissed via back button)", () => {
  const { kb, log } = make();
  kb.onMode("insert");
  kb.poke(); // tap the canvas while still in insert
  assert.deepEqual(log, ["focus", "focus"]);
});

test("poke refocuses when pinned, and is inert in plain normal mode", () => {
  const { kb, log } = make();
  kb.poke();
  assert.deepEqual(log, []); // normal mode, unpinned: taps just move the cursor
  kb.toggle();
  kb.onMode("normal");
  kb.poke();
  assert.deepEqual(log, ["focus", "focus"]);
});

test("poke does not cancel a pending dismissal (Esc then tap = done editing)", () => {
  const { kb, log, runTimers, pendingTimers } = make();
  kb.onMode("insert");
  kb.onMode("normal");
  assert.equal(pendingTimers(), 1);
  kb.poke();
  runTimers();
  assert.deepEqual(log, ["focus", "blur"]);
});
