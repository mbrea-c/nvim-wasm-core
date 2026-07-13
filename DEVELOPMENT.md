## Development

nvim-wasm-core compiles upstream Neovim 0.12 to **wasm32-wasi** (no Emscripten)
so it runs entirely client-side in a browser, or under any WASI runtime such as
wasmtime. It is a self-contained library with no knowledge of fibrous, useful to
anyone embedding Neovim in the browser; fibrous-docs is merely one consumer. The
README covers the architecture (WASI shim, the setjmp to wasm-EH pipeline, JSPI
for blocking I/O, the msgpack-RPC UI). This file is the workflow.

### The build is the test

There is no Lua test suite here. Each artifact is verified by a **flake check**
that compiles a small program against it and runs it under wasmtime, asserting
the output. This is the reproducible, offline gate, and it is the analogue of
the Lua suites in the sibling repos.

| check              | proves                                                                  |
| ------------------ | ----------------------------------------------------------------------- |
| `hello-runs`       | the cross toolchain itself (Spike 0).                                   |
| `libuv-loop-runs`  | the userspace libuv event loop ticks and exits.                         |
| `lua-embed-runs`   | the PUC Lua 5.1 VM, GC, and stdlib link and run (setjmp path included). |
| `luv-runs`         | Lua drives libuv through luv (Neovim's `vim.uv` in miniature).          |
| `utf8proc-runs`    | Unicode width/case/normalisation.                                       |
| `lpeg-runs`        | LPeg (Neovim's `vim.lpeg`).                                             |
| `tree-sitter-runs` | the tree-sitter runtime.                                                |
| `nvim-runs`        | nvim.wasm boots and produces expected output.                           |

Add or change an artifact, add or change its check in the same commit. An
artifact that builds but is never run under wasmtime is not verified;
cross-compilation produces object files that trap only at runtime.

### Entry points

| command                                 | what it does                                                               |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `nix develop`                           | the wasm build toolchain (wasi32 clang, binaryen, wasmtime, cmake, ninja). |
| `nix build .#nvim-wasi`                 | the centerpiece: nvim.wasm plus its runtime tree.                          |
| `nix build .#<artifact>`                | any one dependency (`lua51-wasi`, `libuv-wasi`, `luv-wasi`, ...).          |
| `nix flake check`                       | run every wasmtime check (the full gate).                                  |
| `nix build .#checks.<system>.<name> -L` | one check, with its build log (e.g. `checks.x86_64-linux.luv-runs`).       |
| `nix build .#nvim-wasm-web`             | the static webroot that boots nvim.wasm.                                   |
| `nix run .#nvimwasm`                    | serve the demo webroot locally and open the printed URL.                   |

Run an artifact by hand inside the dev shell with
`wasmtime run -W exceptions=y <file>.wasm` (the exceptions flag is required for
anything built through the setjmp path).

### The three flags that decide run vs trap

Most wasm build failures here are not compile errors, they are runtime traps
from a missing flag. The checks encode the working combinations; the essentials:

- **setjmp / error handling (Lua and anything above it).** Compile with
  `-mllvm -wasm-enable-sjlj`, rewrite the emitted legacy exception handling to
  the standard form with `wasm-opt --emit-exnref -all`, then run with
  `wasmtime run -W exceptions=y`. Miss any step and the module fails to
  instantiate or traps on the first `longjmp`.
- **signals (anything including libuv/uv.h).** wasi-libc's `<signal.h>` is an
  `#error` unless you compile with `-D_WASI_EMULATED_SIGNAL` and link
  `-lwasi-emulated-signal`. luv also needs `-lwasi-emulated-getpid`.
- **blocking I/O.** In the browser the one blocking WASI import, `poll_oneoff`,
  is wrapped with JSPI (`WebAssembly.Suspending`). Binaryen's Asyncify is NOT an
  option: it crashes on wasm-EH modules. This is why JSPI (recent Firefox or
  Chromium) is a hard requirement for the interactive site.

### Codegen host tool

Neovim's build runs Lua codegen. That cannot run inside the wasm target, so
`nlua0` is built for the **host** machine and handed to the cross build via
`NLUA0_HOST_PRG`. If you bump Neovim, expect to touch `pkgs/nvim-wasi/nlua0.nix`
alongside the main derivation.

### Consumers

fibrous-docs builds its site with
`lib.<system>.mkNvimWasmWeb { plugins, initLua, extraLuaDirs, font, ... }`. A
change to that consumer API is a change to fibrous-docs' build, so update and
check both. To exercise a WIP engine against the real site, override the input
from fibrous-docs:
`nix build .#site --override-input nvim-wasm-core path:../nvim-wasm-core`.

### Requirements

`nix` with flakes. Everything else (the wasi32 clang, wasmtime, binaryen) comes
from `nix develop` or the derivations themselves.
