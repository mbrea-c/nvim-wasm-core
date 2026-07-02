// KeyboardEvent → nvim_input keycode string (:help key-notation).
// Returns null for events nvim should not see (bare modifiers, IME).

const SPECIAL = {
  Enter: "CR",
  Escape: "Esc",
  Backspace: "BS",
  Tab: "Tab",
  Delete: "Del",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  F1: "F1", F2: "F2", F3: "F3", F4: "F4", F5: "F5", F6: "F6",
  F7: "F7", F8: "F8", F9: "F9", F10: "F10", F11: "F11", F12: "F12",
};

export function keyToNvim(e) {
  if (e.isComposing || e.key === "Dead" || e.key === "Unidentified") return null;

  const special = SPECIAL[e.key];
  if (special !== undefined) {
    const mods =
      (e.shiftKey ? "S-" : "") +
      (e.ctrlKey ? "C-" : "") +
      (e.altKey ? "A-" : "") +
      (e.metaKey ? "D-" : "");
    return `<${mods}${special}>`;
  }

  // Printable keys arrive with shift already applied in e.key.
  if (e.key.length !== 1 && [...e.key].length !== 1) return null;
  const mods = (e.ctrlKey ? "C-" : "") + (e.altKey ? "A-" : "") + (e.metaKey ? "D-" : "");
  if (mods === "") {
    if (e.key === "<") return "<lt>";
    return e.key;
  }
  const key = e.key === "<" ? "lt" : e.key === " " ? "Space" : e.key;
  return `<${mods}${key}>`;
}
