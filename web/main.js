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
// Without JSPI the page falls back to the batch demo: nvim --headless driven
// by startup commands, stdout streamed to the page.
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
import { GridRenderer } from "./renderer.js";
import { keyToNvim } from "./keys.js";
import { createMouseAdapter } from "./mouse.js";

const screen = document.getElementById("screen");

function println(text, cls = "out") {
  const span = document.createElement("span");
  span.className = cls;
  span.textContent = text + "\n";
  screen.appendChild(span);
  screen.scrollTop = screen.scrollHeight;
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
  const resp = await fetch(name);
  if (!resp.ok) {
    if (describe) println(`[no ${name} (${resp.status}) — booting without ${describe}]`, "sys");
    return new Map();
  }
  const unzipped = resp.body.pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(unzipped).arrayBuffer());
  const inodes = toInodes(untar(bytes));
  println(`[unpacked ${name}: ${inodes.contents.size} top-level entries]`, "sys");
  return inodes.contents;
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
  const stderr = new ConsoleStdout((buf) =>
    console.warn("[nvim stderr]", new TextDecoder().decode(buf))
  );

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

  canvas.focus();
  canvas.addEventListener("keydown", (e) => {
    const keys = keyToNvim(e);
    if (keys === null) return;
    e.preventDefault();
    stdin.push(encode([2, "nvim_input", [keys]]));
  });

  // Mouse + touch → nvim_input_mouse (grid 0: no ext_multigrid). The adapter
  // owns the px→cell math and tap/scroll gestures; this is pure DOM plumbing.
  const mouse = createMouseAdapter({
    cellW: renderer.cellW,
    cellH: renderer.cellH,
    send: (button, action, modifier, row, col) =>
      stdin.push(encode([2, "nvim_input_mouse", [button, action, modifier, 0, row, col]])),
  });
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
    canvas.focus();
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
  canvas.addEventListener("touchstart", (e) => {
    canvas.focus();
    e.preventDefault();
    mouse.touchstart(touchArg(e));
  }, { passive: false });
  canvas.addEventListener("touchmove", (e) => {
    e.preventDefault();
    mouse.touchmove(touchArg(e));
  }, { passive: false });
  canvas.addEventListener("touchend", (e) => {
    e.preventDefault();
    mouse.touchend();
  }, { passive: false });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const size = renderer.fitSize();
      rpcRequest("nvim_ui_try_resize", [size.cols, size.rows]);
    }, 150);
  });

  // wasi.start() calls _start synchronously and cannot suspend; drive the
  // instance by hand through WebAssembly.promising instead.
  wasi.inst = instance;
  const start = WebAssembly.promising(instance.exports._start);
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
function makeSink(cls) {
  const decoder = new TextDecoder();
  let pending = "";
  const fd = new ConsoleStdout((buf) => {
    pending += decoder.decode(buf, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) println(line, cls);
  });
  fd.flush = () => {
    if (pending !== "") println(pending, cls);
    pending = "";
  };
  return fd;
}

async function runBatch(module, runtimeContents, args) {
  const stdout = makeSink("out");
  const stderr = makeSink("err");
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

function printJspiHelp() {
  println("This browser cannot run the interactive editor: it lacks JSPI", "err");
  println("(WebAssembly.Suspending / WebAssembly.promising).", "err");
  println("");
  println("How to get it:", "banner");
  println("  • Firefox 152+ or Chrome/Chromium 137+ — works out of the box.");
  println("  • Firefox 139–151: open about:config, set");
  println("      javascript.options.wasm_js_promise_integration = true");
  println("    then FULLY restart Firefox (the pref is read at startup).");
  println("  • Safari: not supported yet.");
  println("");
}

// Failures inside Suspending imports or the promising _start surface as
// unhandled rejections, not exceptions in main() — show them on the page.
window.addEventListener("unhandledrejection", (e) => {
  document.body.classList.remove("interactive");
  println(`[unhandled rejection] ${e.reason && e.reason.stack ? e.reason.stack : e.reason}`, "err");
});
window.addEventListener("error", (e) => {
  document.body.classList.remove("interactive");
  println(`[error] ${e.message} (${e.filename}:${e.lineno})`, "err");
});

async function main() {
  println("nvim.wasm — upstream Neovim on wasm32-wasi [ui-client build 2026-07-03 +mouse]", "banner");
  println("");
  try {
    if (!hasJSPI()) {
      // Don't boot nvim's event loop without JSPI: the shim's fallback
      // poll_oneoff busy-waits and locks the tab. --version below is safe
      // (no event loop) and proves the engine itself runs.
      printJspiHelp();
      println("[compiling nvim.wasm for a proof-of-life --version run…]", "sys");
      const module = await WebAssembly.compileStreaming(fetch("nvim.wasm"));
      const runtimeContents = await loadTarball("runtime.tar.gz", "$VIMRUNTIME");
      println("");
      println("$ nvim --version", "banner");
      await runBatch(module, runtimeContents, ["--version"]);
      println("");
      printJspiHelp();
      return;
    }

    println("[compiling nvim.wasm…]", "sys");
    const module = await WebAssembly.compileStreaming(fetch("nvim.wasm"));
    const config = await loadConfig();
    const runtimeContents = await loadTarball("runtime.tar.gz", "$VIMRUNTIME");
    const xdgContents = await loadTarball("config.tar.gz", null);

    println("[starting nvim --embed…]", "sys");
    const code = await runInteractive(module, runtimeContents, xdgContents, config);
    document.body.classList.remove("interactive");
    println(`[nvim exited with code ${code} — reload to restart]`, "sys");
  } catch (err) {
    println(String(err && err.stack ? err.stack : err), "err");
  }
}

main();
