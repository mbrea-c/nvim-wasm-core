// Upstream Neovim (nvim.wasm, wasm32-wasi) in the browser via
// @bjorn3/browser_wasi_shim.
//
// Interactive path (needs JSPI — Firefox 152+, Chrome 137+): nvim runs as
// `nvim --embed`, a msgpack-RPC server on stdin/stdout — the same protocol
// every GUI (Neovide etc.) speaks. This page is the UI client: it renders
// ext_linegrid redraw events on a canvas and feeds keystrokes back as
// nvim_input. Blocking is bridged by wrapping poll_oneoff in
// WebAssembly.Suspending, so "wait for input" suspends the wasm stack and
// yields to the event loop instead of freezing the tab.
//
// Without JSPI the page shows the #nosupport panel (which browser/version to
// use) and falls back to a batch `nvim --version` proof-of-life run.
import {
  WASI,
  WASIProcExit,
  File,
  Directory,
  OpenFile,
  ConsoleStdout,
  PreopenDirectory,
} from "./wasi/index.js";
import { untar } from "./untar.js";
import { encode, StreamDecoder } from "./msgpack.js";
import { StdinDevice, StdoutDevice, makeAsyncPollOneoff } from "./nvim_io.js";
import { GraphicsParser, decodeBase64 } from "./graphics.js";
import { GridRenderer } from "./renderer.js";
import { keyToNvim } from "./keys.js";
import { createMouseAdapter } from "./mouse.js";
import { createKeyboardFocus } from "./keyboard.js";

const screen = document.getElementById("screen");

function println(text, cls = "out") {
  const span = document.createElement("span");
  span.className = cls;
  span.textContent = text + "\n";
  screen.appendChild(span);
  screen.scrollTop = screen.scrollHeight;
}

// ---------------------------------------------------------------------------
// Loading overlay (#loader): determinate bar for the big downloads, shimmer
// for compile/unpack, gone once the editor is live.

const loader = (() => {
  const el = document.getElementById("loader");
  const fill = el.querySelector(".fill");
  const status = el.querySelector(".status");
  const mb = (n) => (n / 1048576).toFixed(1);
  return {
    progress(label, loaded, total) {
      el.classList.remove("busy");
      if (total > 0) {
        fill.style.width = `${Math.min(100, (loaded / total) * 100)}%`;
        status.textContent = `${label} — ${mb(loaded)} / ${mb(total)} MB`;
      } else {
        el.classList.add("busy"); // no Content-Length: shimmer + byte count
        status.textContent = `${label} — ${mb(loaded)} MB`;
      }
    },
    busy(label) {
      el.classList.add("busy");
      status.textContent = label;
    },
    hide() {
      el.classList.add("hidden");
    },
  };
})();

// A fetch whose body reports download progress (counted before any
// decompression, so Content-Length and the count speak the same unit).
async function fetchWithProgress(url, onProgress) {
  const resp = await fetch(url);
  if (!resp.ok || !resp.body) return resp;
  const total = Number(resp.headers.get("Content-Length")) || 0;
  let loaded = 0;
  const counted = new TransformStream({
    transform(chunk, controller) {
      loaded += chunk.byteLength;
      onProgress(loaded, total);
      controller.enqueue(chunk);
    },
  });
  return new Response(resp.body.pipeThrough(counted), {
    status: resp.status,
    statusText: resp.statusText,
    headers: resp.headers,
  });
}

// Fullscreen needs a user gesture; the nix app opens Firefox in kiosk mode
// already, this is the fallback for a plain browser tab.
screen.addEventListener("click", () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
});

function toInodes(node) {
  if (node.type === "file") return new File(node.data, { readonly: true });
  const entries = new Map();
  for (const [name, child] of node.children) {
    entries.set(name, toInodes(child));
  }
  return new Directory(entries);
}

// Fetch a gzipped tar and return its contents as shim inodes; tarballs other
// than the runtime are optional (absent = empty mount).
async function loadTarball(name, describe) {
  const resp = await fetchWithProgress(name, (loaded, total) =>
    loader.progress(`downloading ${name}`, loaded, total)
  );
  if (!resp.ok) {
    if (describe) println(`[no ${name} (${resp.status}) — booting without ${describe}]`, "sys");
    return new Map();
  }
  const unzipped = resp.body.pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(unzipped).arrayBuffer());
  loader.busy(`unpacking ${name}…`);
  const inodes = toInodes(untar(bytes));
  return inodes.contents;
}

// Bundled font faces (config.font.faces, baked into the webroot's fonts/ by
// pkgs/nvim-wasm-web): FontFace-load them BEFORE the renderer exists — cell
// metrics come from measureText, and measuring against a fallback font would
// bake the wrong cell size into the whole session. A face that fails to load
// just leaves the fallback stack in charge.
async function loadFonts(font) {
  const faces = font?.faces ?? [];
  if (faces.length === 0 || !font.family) return;
  loader.busy("loading font…");
  await Promise.all(
    faces.map(async (f) => {
      try {
        const face = new FontFace(font.family, `url(${f.url})`, {
          weight: f.weight ?? "normal",
          style: f.style ?? "normal",
        });
        document.fonts.add(await face.load());
      } catch (err) {
        console.warn(`[font] ${f.url} failed to load:`, err);
      }
    })
  );
}

// Build-time page configuration (font, extra guest env) baked into the
// webroot by pkgs/nvim-wasm-web; absent fields fall back to defaults.
async function loadConfig() {
  try {
    const resp = await fetch("config.json");
    if (resp.ok) return await resp.json();
  } catch {
    /* fall through */
  }
  return {};
}

function buildEnv(config) {
  const env = [
    "VIMRUNTIME=/runtime",
    "HOME=/work",
    "TMPDIR=/work",
    "USER=web",
    "NVIM_LOG_FILE=/work/nvim.log",
    // read-only config/plugins from the webroot's config.tar.gz; writable
    // state (swap/shada/logs) stays under HOME=/work.
    "XDG_CONFIG_HOME=/xdg/config",
    "XDG_DATA_HOME=/xdg/data",
  ];
  for (const [k, v] of Object.entries(config.env ?? {})) env.push(`${k}=${v}`);
  return env;
}

function hasJSPI() {
  return (
    typeof WebAssembly.Suspending === "function" &&
    typeof WebAssembly.promising === "function"
  );
}

// ---------------------------------------------------------------------------
// Virtual keyboard: the canvas is not a text field, so mobile browsers never
// summon the IME for it. #kbd is a visually-hidden textarea that acts as the
// input relay:
//   * physical keys are handled at the document level via keyToNvim —
//     preventDefault also stops the textarea from mutating, so nothing is
//     delivered twice;
//   * soft keyboards mostly bypass keydown (keyCode 229 / "Unidentified")
//     and speak through input/composition events: the textarea holds a
//     one-char sentinel so backspace always has something to delete, and
//     whatever lands after the sentinel is forwarded as nvim_input text.
// On touch devices focus (= keyboard visibility) is decided by the policy in
// keyboard.js: the guest's mode summons/dismisses it (with "replace" and
// friends neutral — nvim fakes replace mode-changes behind floats, so scroll
// would flicker the keyboard), and the #kbdbtn ⌨ button summons it inside a
// real tap gesture — the only context where mobile browsers reliably raise
// the OSK — and pins it up through normal-mode navigation (you can't type
// `i` without a keyboard). With a `interactive-widget=resizes-content`
// viewport + dvh sizing the grid re-fits above the keyboard through the
// normal resize path.

function attachKeyboard(sendInput) {
  const kbd = document.getElementById("kbd");
  const coarse = matchMedia("(pointer: coarse)").matches;
  const SENTINEL = " ";

  const arm = () => {
    kbd.value = SENTINEL;
    kbd.setSelectionRange(1, 1);
  };
  const escapeText = (s) => s.replace(/</g, "<lt>").replace(/\r\n|\r|\n/g, "<CR>");

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // the IME owns this one
    const keys = keyToNvim(e);
    if (keys === null) return;
    e.preventDefault();
    sendInput(keys);
  });

  let composing = false;
  kbd.addEventListener("compositionstart", () => {
    composing = true;
  });
  kbd.addEventListener("compositionend", (e) => {
    composing = false;
    if (e.data) sendInput(escapeText(e.data));
    arm();
  });
  kbd.addEventListener("input", (e) => {
    if (composing) return;
    const v = kbd.value;
    if (v === SENTINEL) return;
    if (!v.startsWith(SENTINEL)) {
      // sentinel gone = a deletion happened (soft backspace)
      sendInput("<BS>");
    } else {
      const text = v.slice(SENTINEL.length);
      if (text) sendInput(escapeText(text));
      else if (e.data) sendInput(escapeText(e.data));
    }
    arm();
  });

  arm();
  const policy = createKeyboardFocus({
    coarse,
    focus: () => {
      kbd.focus({ preventScroll: true });
      arm();
    },
    blur: () => kbd.blur(),
  });

  // The ⌨ toggle (touch only, per CSS). Handled on touchstart/mousedown —
  // inside the gesture, before the tap could steal focus from the relay;
  // preventDefault keeps the browser from focusing the button itself (and
  // touchstart's preventDefault suppresses the synthetic mousedown, so the
  // two listeners never both fire).
  const btn = document.getElementById("kbdbtn");
  const onToggle = (e) => {
    e.preventDefault();
    btn.classList.toggle("pinned", policy.toggle());
  };
  btn.addEventListener("touchstart", onToggle, { passive: false });
  btn.addEventListener("mousedown", onToggle);

  return {
    // called on canvas taps/clicks — a user gesture, so focusing from here
    // is allowed to raise the keyboard
    poke: () => policy.poke(),
    onMode: (mode) => policy.onMode(mode),
  };
}

// ---------------------------------------------------------------------------
// Interactive session: nvim --embed + canvas UI client.

async function runInteractive(module, runtimeContents, xdgContents, config) {
  const canvas = document.getElementById("grid");
  document.body.classList.add("interactive");
  // let layout settle so fitSize() sees the real viewport
  await new Promise((r) => requestAnimationFrame(r));

  const renderer = new GridRenderer(canvas, config.font ?? {});
  const { cols, rows } = renderer.fitSize();

  const stdin = new StdinDevice();
  const decoder = new StreamDecoder();
  let msgid = 0;
  const rpcRequest = (method, params) => {
    stdin.push(encode([0, ++msgid, method, params]));
  };

  const stdout = new StdoutDevice((chunk) => {
    for (const msg of decoder.push(chunk)) {
      if (msg[0] === 2 && msg[1] === "redraw") {
        renderer.handleRedraw(msg[2]);
      } else if (msg[0] === 1 && msg[2] !== null) {
        console.error("nvim RPC error:", msg[2]);
      }
      // requests from nvim (msg[0] === 0) would need responses; none are sent
      // for a plain ui_attach session.
    }
  });
  // stderr carries two things: ordinary diagnostics, and kitty graphics
  // escapes from guest programs that write images to v:stderr (the terminal
  // side channel). The parser turns the escapes into renderer images —
  // Unicode-placeholder cells in the grid then paint them — and forwards
  // everything else to the console as before.
  const stderrText = new TextDecoder();
  const graphics = new GraphicsParser({
    onText: (bytes) => console.warn("[nvim stderr]", stderrText.decode(bytes)),
    onCommand: async (cmd) => {
      if (cmd.action === "transmit" && cmd.id !== null) {
        try {
          const blob = new Blob([decodeBase64(cmd.payload)], { type: "image/png" });
          const bitmap = await createImageBitmap(blob);
          renderer.setImage(cmd.id, bitmap, cmd.cols, cmd.rows);
        } catch (err) {
          console.warn("[graphics] image decode failed:", err);
        }
      } else if (cmd.action === "delete" && cmd.id !== null) {
        renderer.deleteImage(cmd.id);
      }
      // queries want a terminal reply; there is no back channel into the
      // guest's input from here, so they time out guest-side (harmless)
    },
  });
  const stderr = new ConsoleStdout((buf) => graphics.push(buf.slice()));

  const fds = [
    stdin,
    stdout,
    stderr,
    new PreopenDirectory("/runtime", runtimeContents),
    new PreopenDirectory("/work", new Map()),
    new PreopenDirectory("/xdg", xdgContents),
  ];
  // debug: false is essential — the shim's default per-syscall console.log
  // buries the tab.
  const wasi = new WASI(["nvim", "--embed"], buildEnv(config), fds, { debug: false });

  let instance;
  const imports = {
    wasi_snapshot_preview1: {
      ...wasi.wasiImport,
      // the one blocking syscall: suspend the wasm stack while waiting
      poll_oneoff: new WebAssembly.Suspending(
        makeAsyncPollOneoff(() => instance.exports.memory, stdin)
      ),
    },
  };
  instance = await WebAssembly.instantiate(module, imports);

  // queue the attach before nvim starts reading
  rpcRequest("nvim_ui_attach", [cols, rows, { rgb: true, ext_linegrid: true }]);

  // keyboard: physical keys via document keydown, soft keyboards via the
  // hidden IME relay; on touch devices its focus tracks the guest's mode
  const kbd = attachKeyboard((keys) => stdin.push(encode([2, "nvim_input", [keys]])));
  renderer.onMode = (mode) => kbd.onMode(mode);

  // Grid re-fit shared by window resizes and pinch-zoom font changes,
  // debounced: nvim relayouts on every try_resize.
  let refitTimer = null;
  const requestRefit = () => {
    clearTimeout(refitTimer);
    refitTimer = setTimeout(() => {
      const size = renderer.fitSize();
      if (size.cols !== renderer.cols || size.rows !== renderer.rows) {
        rpcRequest("nvim_ui_try_resize", [size.cols, size.rows]);
      }
    }, 120);
  };
  window.addEventListener("resize", requestRefit);

  // Mouse + touch → nvim_input_mouse (grid 0: no ext_multigrid). The adapter
  // owns the px→cell math and tap/scroll/fling gestures; this is pure DOM
  // plumbing. mouseOpts is mutated in place when pinch-zoom rescales the font.
  const mouseOpts = {
    cellW: renderer.cellW,
    cellH: renderer.cellH,
    send: (button, action, modifier, row, col) =>
      stdin.push(encode([2, "nvim_input_mouse", [button, action, modifier, 0, row, col]])),
  };
  const mouse = createMouseAdapter(mouseOpts);
  const mouseArg = (e) => ({
    x: e.offsetX,
    y: e.offsetY,
    button: e.button,
    deltaX: e.deltaX,
    deltaY: e.deltaY,
    deltaMode: e.deltaMode,
    shiftKey: e.shiftKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    metaKey: e.metaKey,
  });
  // touches carry client coords only; make them canvas-relative like offsetX
  const touchArg = (e) => {
    const rect = canvas.getBoundingClientRect();
    const t = e.changedTouches[0];
    return { x: t.clientX - rect.left, y: t.clientY - rect.top };
  };
  canvas.style.touchAction = "none"; // the guest scrolls, not the page
  canvas.addEventListener("mousedown", (e) => {
    kbd.poke();
    e.preventDefault();
    mouse.mousedown(mouseArg(e));
  });
  canvas.addEventListener("mouseup", (e) => mouse.mouseup(mouseArg(e)));
  canvas.addEventListener("mousemove", (e) => mouse.mousemove(mouseArg(e)));
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    mouse.wheel(mouseArg(e));
  }, { passive: false });
  // right-click belongs to the guest ('mousemodel'), not the browser menu
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // Pinch-zoom: two fingers rescale the font (clamped), the grid re-fits to
  // the viewport at the new cell size via the debounced try_resize.
  let pinch = null; // { d0, px0 } while two fingers are down
  const pinchDist = (e) =>
    Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
  canvas.addEventListener("touchstart", (e) => {
    e.preventDefault();
    if (e.touches.length >= 2) {
      mouse.touchcancel(); // the single-finger gesture is off
      pinch = { d0: pinchDist(e), px0: renderer.fontPx };
      return;
    }
    mouse.touchstart(touchArg(e));
  }, { passive: false });
  canvas.addEventListener("touchmove", (e) => {
    e.preventDefault();
    if (pinch) {
      if (e.touches.length < 2) return;
      const px = Math.max(8, Math.min(40, Math.round((pinch.px0 * pinchDist(e)) / pinch.d0)));
      if (px !== renderer.fontPx) {
        renderer.setFontPx(px);
        mouseOpts.cellW = renderer.cellW;
        mouseOpts.cellH = renderer.cellH;
        requestRefit();
      }
      return;
    }
    mouse.touchmove(touchArg(e));
  }, { passive: false });
  canvas.addEventListener("touchend", (e) => {
    e.preventDefault();
    if (pinch) {
      if (e.touches.length === 0) pinch = null;
      return;
    }
    kbd.poke();
    mouse.touchend();
  }, { passive: false });
  canvas.addEventListener("touchcancel", () => {
    pinch = null;
    mouse.touchcancel();
  });

  // wasi.start() calls _start synchronously and cannot suspend; drive the
  // instance by hand through WebAssembly.promising instead.
  wasi.inst = instance;
  const start = WebAssembly.promising(instance.exports._start);
  loader.hide();
  try {
    await start();
    return 0;
  } catch (e) {
    if (e instanceof WASIProcExit) return e.code;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Batch fallback (no JSPI): headless nvim driven by startup commands.

// Line-buffered sink that can flush a trailing partial line — nvim's last
// message before exit often has no final newline and ConsoleStdout's
// lineBuffered would drop it.
function makeSink(print) {
  const decoder = new TextDecoder();
  let pending = "";
  const fd = new ConsoleStdout((buf) => {
    pending += decoder.decode(buf, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) print(line);
  });
  fd.flush = () => {
    if (pending !== "") print(pending);
    pending = "";
  };
  return fd;
}

async function runBatch(module, runtimeContents, args, print) {
  const stdout = makeSink((l) => print(l, "out"));
  const stderr = makeSink((l) => print(l, "err"));
  const fds = [
    new OpenFile(new File(new Uint8Array())), // stdin: empty
    stdout,
    stderr,
    new PreopenDirectory("/runtime", runtimeContents),
    new PreopenDirectory("/work", new Map()),
  ];
  const wasi = new WASI(["nvim", ...args], buildEnv({}), fds, { debug: false });
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  // Let the browser paint before the (synchronous) run blocks this thread.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const code = wasi.start(instance);
  stdout.flush();
  stderr.flush();
  return code;
}

// The JSPI-less path: a presentable panel saying which browser/version runs
// the editor, with a headless `nvim --version` streamed in as proof of life.
async function runUnsupported() {
  loader.hide();
  document.getElementById("nosupport").classList.add("shown");
  const out = document.getElementById("nsout");
  const print = (line) => {
    out.textContent += line + "\n";
  };
  try {
    print("$ nvim --version");
    const module = await WebAssembly.compileStreaming(fetch("nvim.wasm"));
    const runtimeResp = await fetch("runtime.tar.gz");
    let runtimeContents = new Map();
    if (runtimeResp.ok) {
      const unzipped = runtimeResp.body.pipeThrough(new DecompressionStream("gzip"));
      runtimeContents = toInodes(untar(new Uint8Array(await new Response(unzipped).arrayBuffer()))).contents;
    }
    await runBatch(module, runtimeContents, ["--version"], print);
  } catch (err) {
    print(String(err));
  }
}

// Failures inside Suspending imports or the promising _start surface as
// unhandled rejections, not exceptions in main() — show them on the page.
window.addEventListener("unhandledrejection", (e) => {
  document.body.classList.remove("interactive");
  loader.hide();
  println(`[unhandled rejection] ${e.reason && e.reason.stack ? e.reason.stack : e.reason}`, "err");
});
window.addEventListener("error", (e) => {
  document.body.classList.remove("interactive");
  loader.hide();
  println(`[error] ${e.message} (${e.filename}:${e.lineno})`, "err");
});

async function main() {
  try {
    if (!hasJSPI()) {
      // Don't boot nvim's event loop without JSPI: the shim's fallback
      // poll_oneoff busy-waits and locks the tab. --version is safe (no
      // event loop) and proves the engine itself runs.
      await runUnsupported();
      return;
    }

    const wasmResp = await fetchWithProgress("nvim.wasm", (loaded, total) =>
      loader.progress("downloading engine", loaded, total)
    );
    const module = await WebAssembly.compileStreaming(wasmResp);
    loader.busy("compiling engine…");
    const config = await loadConfig();
    await loadFonts(config.font);
    const runtimeContents = await loadTarball("runtime.tar.gz", "$VIMRUNTIME");
    const xdgContents = await loadTarball("config.tar.gz", null);

    loader.busy("starting nvim…");
    const code = await runInteractive(module, runtimeContents, xdgContents, config);
    document.body.classList.remove("interactive");
    println(`[nvim exited with code ${code} — reload to restart]`, "sys");
  } catch (err) {
    loader.hide();
    println(String(err && err.stack ? err.stack : err), "err");
  }
}

main();
