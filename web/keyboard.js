// Virtual-keyboard focus policy: decides when the hidden IME relay textarea
// gains or loses focus, which on touch devices is what shows/hides the OSK.
// DOM-free (focus/blur/timers are injected) so it unit-tests under plain
// node like the mouse adapter; main.js owns the textarea and the events.
//
// On a fine pointer the relay just holds focus forever (it exists to catch
// keydown). On touch the keyboard follows the guest's mode — entering a text
// field brings it up like a native app — with two hard-won rules:
//
//   * Only modes that DEFINITELY read text summon (insert/cmdline/terminal)
//     and only definite navigation modes dismiss (normal/visual/operator).
//     Everything else is NEUTRAL — crucially "replace", because nvim's
//     ui_flush fakes mode_change("replace") whenever the cursor sits behind
//     a higher-zindex float, so scrolling a float-heavy UI emits
//     replace/normal bursts that must not touch the keyboard.
//   * Mode alone can't bootstrap: you can't type `i` without a keyboard. So
//     toggle() (a visible ⌨ button) summons inside a real tap gesture — the
//     only context where mobile browsers reliably raise the OSK — and PINS
//     the keyboard up through normal-mode navigation until toggled again.
//
// Dismissal is debounced (BLUR_DELAY) so insert->normal->insert blips from
// remaps/autocmds don't cycle the OSK (each cycle also resizes the viewport
// under interactive-widget=resizes-content — visible churn).

const SUMMON = /^(insert|cmdline|terminal)/;
const DISMISS = /^(normal|visual|operator)/;
const BLUR_DELAY = 200;

export function createKeyboardFocus(opts) {
  const coarse = opts.coarse;
  const setTimer = opts.setTimeout ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimeout ?? ((id) => clearTimeout(id));

  let mode = "normal";
  let pinned = false;
  let up = false; // whether WE put the keyboard up (the OS can drop it)
  let blurTimer = null;

  const cancelBlur = () => {
    if (blurTimer !== null) {
      clearTimer(blurTimer);
      blurTimer = null;
    }
  };
  const summon = () => {
    cancelBlur();
    up = true;
    opts.focus();
  };
  const dismiss = () => {
    cancelBlur();
    up = false;
    opts.blur();
  };

  if (!coarse) opts.focus(); // desktop: hold focus for document keydown

  return {
    onMode(m) {
      mode = m;
      if (!coarse) return;
      if (SUMMON.test(m)) {
        summon();
      } else if (DISMISS.test(m) && !pinned && up && blurTimer === null) {
        blurTimer = setTimer(() => {
          blurTimer = null;
          up = false;
          opts.blur();
        }, BLUR_DELAY);
      }
      // anything else (replace, showmatch, ...): neutral by design
    },
    // canvas tap: re-summon if the guest still wants text — recovers from an
    // OSK dismissed with the system back button; on desktop, reclaim focus
    poke() {
      if (!coarse) opts.focus();
      else if (pinned || SUMMON.test(mode)) summon();
    },
    // the ⌨ button; returns the new pinned state for the button's styling
    toggle() {
      pinned = !pinned;
      if (pinned) summon();
      else dismiss();
      return pinned;
    },
  };
}
