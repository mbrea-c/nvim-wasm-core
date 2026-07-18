{
  description = "nvim-wasm-core — upstream Neovim compiled to wasm32-wasi for the browser";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems =
        f: nixpkgs.lib.genAttrs systems (system: f system (import nixpkgs { inherit system; }));
    in
    {
      # `nix develop` — the WASM build toolchain. `wasiStdenv.cc` is a clang
      # wrapper that targets wasm32-unknown-wasi; binaryen provides `wasm-opt`
      # (for the Asyncify pass); wasmtime runs the artifacts headless for tests.
      devShells = forAllSystems (
        system: pkgs:
        let
          wasiPkgs = pkgs.pkgsCross.wasi32;
        in
        {
          default = pkgs.mkShell {
            packages = [
              wasiPkgs.stdenv.cc # wasm32-wasi clang
              pkgs.binaryen # wasm-opt --asyncify
              pkgs.wasmtime # headless WASI runner (tests)
              pkgs.cmake
              pkgs.ninja
              pkgs.pkg-config
            ];
          };
        }
      );

      # Build artifacts. `hello` is Spike 0 — the trivial C program that proves
      # the cross toolchain. Neovim's own `nvim.wasm` derivation lands here next.
      packages = forAllSystems (
        system: pkgs:
        let
          wasiPkgs = pkgs.pkgsCross.wasi32;
        in
        {
          hello = wasiPkgs.stdenv.mkDerivation {
            pname = "hello-wasi";
            version = "0.0.0";
            src = ./spike;
            dontConfigure = true;
            buildPhase = ''
              runHook preBuild
              $CC -O2 hello.c -o hello.wasm
              runHook postBuild
            '';
            installPhase = ''
              runHook preInstall
              mkdir -p $out
              cp hello.wasm $out/
              runHook postInstall
            '';
          };

          # libuv.a for wasm32-wasi: a self-contained stub of libuv's public API
          # (userspace event loop + real fs), since the real unix backend can't
          # exist on WASI. See pkgs/libuv-wasi.
          libuv-wasi = wasiPkgs.callPackage ./pkgs/libuv-wasi {
            libuv = wasiPkgs.libuv;
          };

          # PUC Lua 5.1 static lib for wasm32-wasi (Neovim's embedded Lua; no
          # LuaJIT on wasm). Built ANSI, readline-free. See pkgs/lua51-wasi.
          lua51-wasi = wasiPkgs.callPackage ./pkgs/lua51-wasi {
            lua5_1 = wasiPkgs.lua5_1;
          };

          # luv — libuv's Lua bindings (Neovim's vim.uv). Links libuv-wasi +
          # lua51-wasi. See pkgs/luv-wasi.
          luv-wasi = wasiPkgs.callPackage ./pkgs/luv-wasi {
            luv = wasiPkgs.lua51Packages.luv;
            libuv-wasi = self.packages.${system}.libuv-wasi;
            lua51-wasi = self.packages.${system}.lua51-wasi;
          };

          # utf8proc — Unicode normalisation/case/width. Self-contained C.
          utf8proc-wasi = wasiPkgs.callPackage ./pkgs/utf8proc-wasi {
            utf8proc = wasiPkgs.utf8proc;
          };

          # LPeg — parsing expression grammars (Neovim's vim.lpeg). Links
          # lua51-wasi. See pkgs/lpeg-wasi.
          lpeg-wasi = wasiPkgs.callPackage ./pkgs/lpeg-wasi {
            lpeg = wasiPkgs.lua51Packages.lpeg;
            lua51-wasi = self.packages.${system}.lua51-wasi;
          };

          # tree-sitter runtime (Neovim's parser engine). Plain C99, built
          # without the wasm-grammar feature. See pkgs/tree-sitter-wasi.
          tree-sitter-wasi = wasiPkgs.callPackage ./pkgs/tree-sitter-wasi {
            tree-sitter = wasiPkgs.tree-sitter;
          };

          # nlua0 — Neovim's codegen Lua module, built for the *build* machine.
          # The nvim-wasi cross build hands it to Neovim's NLUA0_HOST_PRG hook
          # so all code generation runs host-side. See pkgs/nvim-wasi/nlua0.nix.
          nlua0 = pkgs.callPackage ./pkgs/nvim-wasi/nlua0.nix { };

          # The centerpiece: upstream Neovim 0.12 as nvim.wasm (+ its runtime/
          # tree), runnable with `wasmtime run -W exceptions=y`. See
          # pkgs/nvim-wasi.
          nvim-wasi = wasiPkgs.callPackage ./pkgs/nvim-wasi {
            neovim-unwrapped = pkgs.neovim-unwrapped;
            wasilibc = wasiPkgs.wasilibc;
            inherit (self.packages.${system})
              nlua0
              libuv-wasi
              lua51-wasi
              luv-wasi
              utf8proc-wasi
              lpeg-wasi
              tree-sitter-wasi
              ;
          };

          # Static webroot that boots nvim.wasm in a browser. Default (empty)
          # configuration of lib.<system>.mkNvimWasmWeb — see
          # pkgs/nvim-wasm-web for the plugin/init.lua/font API. Served by
          # `nix run .#nvimwasm`.
          nvim-wasm-web = self.lib.${system}.mkNvimWasmWeb { };
        }
      );

      # Consumer API: build customized webroots (plugins, init.lua, fonts) —
      #   inputs.nvim-wasm-core.lib.${system}.mkNvimWasmWeb { ... }
      lib = forAllSystems (
        system: pkgs: {
          mkNvimWasmWeb = pkgs.callPackage ./pkgs/nvim-wasm-web {
            nvim-wasi = self.packages.${system}.nvim-wasi;
          };
        }
      );

      # `nix run .#nvimwasm` — serve the webroot locally and open Firefox on it
      # fullscreen (kiosk mode).
      apps = forAllSystems (
        system: pkgs:
        let
          serve = pkgs.writeShellApplication {
            name = "nvimwasm";
            runtimeInputs = [ pkgs.python3 ];
            text = ''
              web=${self.packages.${system}.nvim-wasm-web}
              # Not 8397: pages cached from that origin predate the no-store
              # header below and browsers may serve them heuristically-fresh
              # for years (nix mtime 1970); a new port = a new, clean cache.
              port="''${PORT:-8402}"
              url="http://127.0.0.1:$port/"

              echo "nvim.wasm playground"
              echo "  webroot: $web"
              echo "  url:     $url"
              echo "Open the url in a browser; Ctrl-C here to stop serving."
              echo "Interactive nvim needs JSPI: Chromium 137+ / Firefox 152+ have it by default;"
              echo "Firefox 151 and earlier: about:config -> javascript.options.wasm_js_promise_integration = true."

              # Not plain `python3 -m http.server`: nix-store files have mtime
              # 1970, and heuristic HTTP caching (10% of Last-Modified age)
              # would let the browser serve a years-stale main.js/nvim.wasm
              # without ever revalidating.
              python3 - "$web" "$port" >/dev/null 2>&1 <<'PY' &
              import functools, http.server, sys
              class Handler(http.server.SimpleHTTPRequestHandler):
                  def end_headers(self):
                      self.send_header("Cache-Control", "no-store")
                      super().end_headers()
              http.server.test(
                  HandlerClass=functools.partial(Handler, directory=sys.argv[1]),
                  port=int(sys.argv[2]),
                  bind="127.0.0.1",
              )
              PY
              server=$!
              trap 'kill "$server" 2>/dev/null' EXIT
              sleep 0.5

              wait "$server"
            '';
          };
        in
        {
          nvimwasm = {
            type = "app";
            program = "${serve}/bin/nvimwasm";
          };
        }
      );

      # `nix flake check` — runs each wasm artifact under wasmtime and asserts
      # its output, so the toolchain is verified in the build sandbox (offline,
      # reproducible) exactly like the fibrous Lua suite.
      checks = forAllSystems (
        system: pkgs:
        let
          wasiPkgs = pkgs.pkgsCross.wasi32;
          libuvWasi = self.packages.${system}.libuv-wasi;
          lua51Wasi = self.packages.${system}.lua51-wasi;
          luvWasi = self.packages.${system}.luv-wasi;
          utf8procWasi = self.packages.${system}.utf8proc-wasi;
          lpegWasi = self.packages.${system}.lpeg-wasi;
          treeSitterWasi = self.packages.${system}.tree-sitter-wasi;
        in
        {
          # Compile a uv_timer program against our libuv.a and run it under
          # wasmtime: proves the userspace event loop actually ticks and then
          # exits when no handles remain.
          libuv-loop-runs =
            pkgs.runCommandLocal "libuv-loop-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                # uv.h pulls in <signal.h>, which on wasi-libc is an #error
                # unless signal emulation is requested — so every consumer of
                # these headers compiles with -D_WASI_EMULATED_SIGNAL and links
                # -lwasi-emulated-signal (Neovim will do the same).
                wasm32-unknown-wasi-cc -O2 \
                  -D_WASI_EMULATED_SIGNAL \
                  -I${libuvWasi}/include \
                  ${./pkgs/libuv-wasi/test/timer.c} \
                  -L${libuvWasi}/lib -luv -lwasi-emulated-signal \
                  -o timer.wasm

                result="$(wasmtime run timer.wasm)"
                echo "wasmtime output:"
                echo "$result"
                last="$(echo "$result" | tail -n1)"
                if [ "$last" != "loop done after 3 ticks" ]; then
                  echo "FAIL: loop did not tick as expected" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # Embed PUC Lua 5.1 and run a script under wasmtime: proves the VM,
          # GC, auxlib and stdlib link and execute on wasm32-wasi. Lua's error
          # handling is setjmp-based, which on wasm lives in libsetjmp.a.
          lua-embed-runs =
            pkgs.runCommandLocal "lua-embed-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.binaryen
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                wasm32-unknown-wasi-cc -O2 -mllvm -wasm-enable-sjlj \
                  -I${lua51Wasi}/include \
                  ${./pkgs/lua51-wasi/test/embed.c} \
                  -L${lua51Wasi}/lib -llua -lsetjmp -lm \
                  -o embed.raw.wasm

                # Lua's setjmp lowering emits legacy EH; rewrite it to the
                # standardized exnref form wasmtime implements.
                wasm-opt --emit-exnref -all embed.raw.wasm -o embed.wasm

                result="$(wasmtime run -W exceptions=y embed.wasm)"
                echo "wasmtime output:"
                echo "$result"
                if [ "$result" != "sum=55 lua=Lua 5.1" ]; then
                  echo "FAIL: unexpected Lua output" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # The integration milestone: Lua drives libuv through luv. Links
          # lua51-wasi + luv-wasi + libuv-wasi and runs a uv timer from a Lua
          # script under wasmtime — Neovim's vim.uv path in miniature.
          luv-runs =
            pkgs.runCommandLocal "luv-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.binaryen
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                wasm32-unknown-wasi-cc -O2 -mllvm -wasm-enable-sjlj \
                  -D_WASI_EMULATED_SIGNAL \
                  -I${lua51Wasi}/include -I${luvWasi}/include/luv \
                  ${./pkgs/luv-wasi/test/embed.c} \
                  -L${luvWasi}/lib -lluv \
                  -L${lua51Wasi}/lib -llua \
                  -L${libuvWasi}/lib -luv \
                  -lsetjmp -lwasi-emulated-signal -lwasi-emulated-getpid -lm \
                  -o luv.raw.wasm

                wasm-opt --emit-exnref -all luv.raw.wasm -o luv.wasm

                result="$(wasmtime run -W exceptions=y luv.wasm)"
                echo "wasmtime output:"
                echo "$result"
                last="$(echo "$result" | tail -n1)"
                if [ "$last" != "luv done after 3 ticks" ]; then
                  echo "FAIL: luv timer did not run as expected" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # utf8proc: case-folding + NFC normalization under wasmtime. Pure C,
          # no Lua/setjmp, so it links and runs directly.
          utf8proc-runs =
            pkgs.runCommandLocal "utf8proc-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                wasm32-unknown-wasi-cc -O2 \
                  -I${utf8procWasi}/include \
                  ${./pkgs/utf8proc-wasi/test/roundtrip.c} \
                  -L${utf8procWasi}/lib -lutf8proc \
                  -o utf8proc.wasm

                result="$(wasmtime run utf8proc.wasm)"
                echo "wasmtime output: $result"
                if [ "$result" != "version=2.11.3 toupper_a=65 toupper_e=201 nfc_ok=1" ]; then
                  echo "FAIL: unexpected utf8proc output" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # LPeg: compile+run a digit grammar inside Lua under wasmtime.
          lpeg-runs =
            pkgs.runCommandLocal "lpeg-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.binaryen
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                wasm32-unknown-wasi-cc -O2 -mllvm -wasm-enable-sjlj \
                  -I${lua51Wasi}/include \
                  ${./pkgs/lpeg-wasi/test/embed.c} \
                  -L${lpegWasi}/lib -llpeg \
                  -L${lua51Wasi}/lib -llua \
                  -lsetjmp -lm \
                  -o lpeg.raw.wasm

                wasm-opt --emit-exnref -all lpeg.raw.wasm -o lpeg.wasm

                result="$(wasmtime run -W exceptions=y lpeg.wasm)"
                echo "wasmtime output: $result"
                if [ "$result" != "lpeg=LPeg 1.1.0 match=6" ]; then
                  echo "FAIL: unexpected lpeg output" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # tree-sitter runtime: parser lifecycle + ABI version under wasmtime.
          # Pure C, no Lua/setjmp.
          tree-sitter-runs =
            pkgs.runCommandLocal "tree-sitter-runs"
              {
                nativeBuildInputs = [
                  wasiPkgs.stdenv.cc
                  pkgs.wasmtime
                ];
              }
              ''
                export HOME="$TMPDIR"
                wasm32-unknown-wasi-cc -O2 \
                  -I${treeSitterWasi}/include \
                  ${./pkgs/tree-sitter-wasi/test/smoke.c} \
                  -L${treeSitterWasi}/lib -ltree-sitter \
                  -o tree-sitter.wasm

                result="$(wasmtime run tree-sitter.wasm)"
                echo "wasmtime output: $result"
                if [ "$result" != "ts_abi=15 parser=ok language=none" ]; then
                  echo "FAIL: unexpected tree-sitter output" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # The Tier 2 milestone: Neovim itself boots under wasmtime. Asserts
          # the version banner, then a full headless session — insert text into
          # a buffer and :wq it out through the WASI filesystem.
          nvim-runs =
            pkgs.runCommandLocal "nvim-runs"
              {
                nativeBuildInputs = [ pkgs.wasmtime ];
                nvimWasi = self.packages.${system}.nvim-wasi;
              }
              ''
                export HOME="$TMPDIR"
                run() {
                  wasmtime run -W exceptions=y \
                    --dir "$nvimWasi/runtime::/runtime" --dir "$TMPDIR::/work" \
                    --env VIMRUNTIME=/runtime --env HOME=/work --env TMPDIR=/work \
                    "$nvimWasi/nvim.wasm" "$@"
                }

                version="$(run --version | head -n1)"
                echo "version: $version"
                case "$version" in
                  "NVIM v"*) ;;
                  *) echo "FAIL: unexpected version banner" >&2; exit 1 ;;
                esac

                run -u NONE -i NONE --headless \
                  +'normal ihello from nvim.wasm' +'wq /work/hello.txt'
                content="$(cat "$TMPDIR/hello.txt")"
                echo "roundtrip: $content"
                if [ "$content" != "hello from nvim.wasm" ]; then
                  echo "FAIL: buffer did not round-trip through :wq" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # The consumer config tree: initLua + extraLuaFiles/extraLuaDirs all
          # land on the Lua rtp of the shipped XDG tree. Untars config.tar.gz,
          # asserts the layout, then boots nvim.wasm against it — init.lua
          # require()s a module from each surface and writes the markers out
          # through the WASI fs.
          web-config-rtp =
            let
              webroot = self.lib.${system}.mkNvimWasmWeb {
                initLua = ''
                  local ok, out = pcall(function()
                    return require("site.util") .. " " .. require("mods.marker")
                  end)
                  vim.fn.writefile({ ok and out or ("ERR " .. tostring(out)) }, "/work/rtp.txt")
                  vim.cmd("qa!")
                '';
                extraLuaFiles = {
                  "mods/marker.lua" = ./pkgs/nvim-wasm-web/test/marker.lua;
                };
                extraLuaDirs = [ ./pkgs/nvim-wasm-web/test/lua ];
              };
            in
            pkgs.runCommandLocal "web-config-rtp"
              {
                nativeBuildInputs = [ pkgs.wasmtime ];
                nvimWasi = self.packages.${system}.nvim-wasi;
              }
              ''
                mkdir xdg work
                tar -xzf ${webroot}/config.tar.gz -C xdg
                for f in config/nvim/init.lua config/nvim/lua/mods/marker.lua config/nvim/lua/site/util.lua; do
                  if [ ! -f "xdg/$f" ]; then
                    echo "FAIL: $f missing from config.tar.gz" >&2
                    exit 1
                  fi
                done

                export HOME="$TMPDIR"
                wasmtime run -W exceptions=y \
                  --dir "$nvimWasi/runtime::/runtime" --dir xdg::/xdg --dir work::/work \
                  --env VIMRUNTIME=/runtime --env HOME=/work --env TMPDIR=/work \
                  --env XDG_CONFIG_HOME=/xdg/config --env XDG_DATA_HOME=/xdg/data \
                  "$nvimWasi/nvim.wasm" --headless
                content="$(cat work/rtp.txt)"
                echo "rtp modules: $content"
                if [ "$content" != "from-dir from-file" ]; then
                  echo "FAIL: rtp modules did not load" >&2
                  exit 1
                fi
                touch "$out"
              '';

          # The web client's DOM-free logic modules run under plain node:
          # mouse.js (px→cell, drag/move dedupe, wheel accumulation, tap vs
          # touch-scroll, fling), keyboard.js (the virtual-keyboard focus
          # policy — mode-driven summon/dismiss with the behind-float fake
          # "replace" neutral, ⌨-button pinning) and graphics.js (the kitty
          # graphics APC stream parser + Unicode-placeholder decoding behind
          # in-browser images).
          web-mouse-unit =
            pkgs.runCommandLocal "web-mouse-unit"
              {
                nativeBuildInputs = [ pkgs.nodejs ];
              }
              ''
                node --test ${./web}/mouse.test.mjs ${./web}/keyboard.test.mjs ${./web}/graphics.test.mjs
                touch "$out"
              '';

          hello-runs =
            pkgs.runCommandLocal "hello-runs"
              {
                nativeBuildInputs = [ pkgs.wasmtime ];
              }
              ''
                export HOME="$TMPDIR"
                result="$(wasmtime run ${self.packages.${system}.hello}/hello.wasm)"
                echo "wasmtime output: $result"
                if [ "$result" != "hello from wasm32-wasi" ]; then
                  echo "FAIL: unexpected output" >&2
                  exit 1
                fi
                touch "$out"
              '';
        }
      );
    };
}
