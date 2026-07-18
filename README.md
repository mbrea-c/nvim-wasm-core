# nvim-wasm-core

Upstream [Neovim](https://github.com/neovim/neovim) compiled to **wasm32-wasi**
so it can run entirely client-side in a web browser (or under any WASI runtime
such as wasmtime). It is a self-contained library: just Neovim-in-WASM, driven
over msgpack-RPC, useful to anyone embedding Neovim in the browser. The
`fibrous-docs` site is one consumer (it embeds the engine via `mkNvimWasmWeb`),
but the engine has no dependency on or knowledge of it.

## Architecture

Chosen so the result can be served from any static host with **no
SharedArrayBuffer and no COOP/COEP headers**:

- **Compile** upstream Neovim 0.12 as `wasm32-unknown-wasi` using the
  `pkgsCross.wasi32` clang toolchain (no Emscripten). Lua's setjmp error
  handling uses the LLVM sjlj → wasm-EH pipeline (`wasm-opt --emit-exnref`).
- **Run** in the browser via [`@bjorn3/browser_wasi_shim`](https://github.com/bjorn3/browser_wasi_shim),
  with `$VIMRUNTIME` (and any configured plugins/init.lua) shipped as gzipped
  tarballs unpacked into the in-memory WASI filesystem.
- **Suspend** on blocking I/O with **JSPI**: the one blocking WASI import,
  `poll_oneoff`, is wrapped in `WebAssembly.Suspending`, so "wait for input"
  yields to the browser event loop instead of freezing the tab. (Binaryen's
  Asyncify cannot be used — it crashes on wasm-EH modules.) Needs Firefox 152+
  or Chrome 137+; Firefox 139–151 works with the
  `javascript.options.wasm_js_promise_integration` pref.
- **Drive** the UI over Neovim's msgpack-RPC: nvim runs as `nvim --embed`
  (the same server every GUI talks to) and `web/` is the UI client — a canvas
  `ext_linegrid` renderer, keyboard → `nvim_input`, and mouse/touch →
  `nvim_input_mouse` (buttons, drag, wheel with px accumulation; on
  touchscreens a tap is a left click and a finger drag scrolls). The renderer
  also implements the kitty graphics protocol's Unicode placeholders: guest
  programs that transmit PNGs over stderr APC escapes (as they would to a real
  kitty/ghostty terminal) get their images painted onto the canvas.

## Usage

```sh
nix run .#nvimwasm    # serve the demo webroot locally, open the printed URL
```

### Building a customized webroot

`lib.<system>.mkNvimWasmWeb` produces a static webroot (plain files — host it
anywhere) with your own config baked in:

```nix
inputs.nvim-wasm-core.lib.${system}.mkNvimWasmWeb {
  # Lua string or a file; becomes /xdg/config/nvim/init.lua (XDG_CONFIG_HOME).
  initLua = ./init.lua;

  # Extra modules on the rtp lua/ path, so init.lua can be split into files
  # without shipping a plugin. Keys are paths under lua/ (values: file or Lua
  # string); dirs are whole trees overlaid onto lua/.
  extraLuaFiles = { "site/util.lua" = ./util.lua; };  # require("site.util")
  extraLuaDirs = [ ./lua ];

  # Plugin runtime dirs; installed under pack/web/start/* on the packpath.
  plugins = [ pkgs.vimPlugins.mini-nvim ];

  # Canvas renderer font (falls back to a bundled monospace stack).
  font = { family = "Iosevka"; px = 18; };

  # Extra guest environment variables.
  env = { NVIM_APPNAME = "demo"; };

  # Escape hatch: a directory overlaid onto the whole /xdg tree.
  extraXdg = ./xdg;
}
```

Guest filesystem layout: `/runtime` = `$VIMRUNTIME` (read-only), `/xdg` =
config + plugins (read-only, `XDG_CONFIG_HOME=/xdg/config`,
`XDG_DATA_HOME=/xdg/data`), `/work` = writable home (swap/state/logs).

Other artifacts: `packages.nvim-wasi` is the raw engine (`nvim.wasm` +
`runtime/`), runnable outside the browser with
`wasmtime run -W exceptions=y --dir runtime::/runtime --env VIMRUNTIME=/runtime nvim.wasm`.

## Development

Requires [Nix](https://nixos.org) with flakes enabled.

```sh
nix develop          # drop into the wasm build toolchain
nix build .#nvim-wasi
nix flake check      # build + run every wasm artifact under wasmtime
```

`nix flake check` is the test gate: each artifact is executed headless under
`wasmtime` in the build sandbox and its output asserted.
