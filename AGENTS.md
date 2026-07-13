# AGENTS.md

Working agreement for changes to **nvim-wasm-core**, a self-contained library:
upstream Neovim compiled to wasm32-wasi so it runs in a browser (or any WASI
host such as wasmtime), driven over msgpack-RPC. It is independent of fibrous and
useful on its own; nothing here knows or cares about fibrous. fibrous-docs
happens to be one consumer (it embeds the engine via `mkNvimWasmWeb`), but that
is incidental. Every change completes the checklist below before it is considered
done.

## Read DEVELOPMENT.md and README.md first

Before writing any code, read [DEVELOPMENT.md](DEVELOPMENT.md) for the workflow
and [README.md](README.md) for the architecture (the wasm32-wasi toolchain, the
setjmp to wasm-EH pipeline, and the JSPI blocking-I/O model). The sharp edges
here are in the C build flags, not in Lua, so knowing them first saves hours.

## Every wasm artifact is proven by a wasmtime check

There is no Lua test suite. The equivalent discipline: **every build artifact has
a `checks.<name>-runs` that compiles a tiny program against it and runs it under
wasmtime, asserting the output.** `libuv-loop-runs` ticks the userspace event
loop, `lua-embed-runs` runs the Lua VM, `luv-runs` drives libuv from Lua,
`nvim-runs` boots nvim.wasm, and so on.

When you add or change an artifact (a new `pkgs/*-wasi`, a flag, a dependency),
add or update its check in the same change. An artifact that builds but is not
exercised under wasmtime is not done: cross-compilation happily produces object
files that trap the moment they run.

> **Snapshot caveat (read first).** `nix build` / `nix flake check` build from
> the flake's own snapshot of the source, which is what is **committed or
> staged**, not your dirty working tree. `git add` new files (a new `pkgs/`
> directory, a new test `.c`) before building, or nix will not see them.

## 1. Run the checks

```sh
nix flake check                                   # every artifact, run under wasmtime
nix build .#checks.x86_64-linux.luv-runs -L       # one check, with a build log
```

All checks must pass before sign-off. They are the gate CI runs.

## 2. Eyeball the runtime when you touch it

The checks assert program output, not the interactive UI. Anything that touches
the runtime tree, the web client, or `mkNvimWasmWeb` needs a look in a browser:

```sh
nix run .#nvimwasm      # serve the demo webroot locally, open the printed URL
```

Interactive nvim needs JSPI (recent Firefox or Chromium; see the README for the
version floor and the Firefox pref).

---

### Notes

- The build toolchain is `nix develop` (the `pkgsCross.wasi32` clang, binaryen's
  `wasm-opt`, wasmtime, cmake/ninja). Don't hand-install a wasm toolchain; the
  shell pins matching versions.
- The three flags that make wasm builds run rather than trap live in the checks
  and DEVELOPMENT.md: `-mllvm -wasm-enable-sjlj` then `wasm-opt --emit-exnref`
  then `wasmtime -W exceptions=y` for anything using setjmp (Lua), and
  `-D_WASI_EMULATED_SIGNAL` (plus `-lwasi-emulated-signal`) for anything that
  includes libuv headers. Asyncify is dead here; blocking I/O uses JSPI.
- This repo has no fibrous dependency and is not specific to it. `../fibrous-docs`
  is one consumer, via `lib.mkNvimWasmWeb`. To test a WIP engine against that
  site, override the input from there:
  `nix build .#site --override-input nvim-wasm-core path:../nvim-wasm-core` (a
  `path:` ref brings your untracked files along).
