# PUC Lua 5.1 as a static library for wasm32-wasi.
#
# Neovim embeds PUC Lua 5.1 (not LuaJIT — there is no JIT on wasm). nixpkgs'
# lua5_1 can't cross-compile to wasi: it pulls in readline (a TUI dependency we
# don't want and which fails to link under wasm-ld anyway). So we build the
# reference interpreter's library ourselves, straight from the same source
# tarball, in strict-ANSI mode.
#
# LUA_ANSI keeps Lua to portable C89 + the C standard library, which is exactly
# what wasi-libc offers: no <dlfcn.h> loadlib (loadlib.c degrades to "dynamic
# libraries not enabled"), no popen, no POSIX signal handling. The handful of
# libc calls Lua's os/io libraries make that WASI stubs out (system, popen,
# tmpnam) are only pulled in if a script actually uses os.execute/io.popen, so
# the archive links cleanly for typical embeddings.
#
# Lua's error handling is setjmp/longjmp-based. On wasm that requires lowering
# to exception-handling: we compile with `-mllvm -wasm-enable-sjlj` (which emits
# the helper calls satisfied by wasi-libc's libsetjmp.a). That lowering produces
# *legacy* EH `try` instructions, so a consumer's final linked module must be
# post-processed with `wasm-opt --emit-exnref -all` and run under an engine with
# the exceptions proposal (`wasmtime -W exceptions=y`). Consumers therefore link
# `-lsetjmp` and run that wasm-opt pass; see the lua-embed-runs flake check.
{ stdenv, lua5_1 }:
stdenv.mkDerivation {
  pname = "lua51-wasi";
  inherit (lua5_1) version src;

  dontConfigure = true;

  # Stubs for os/io libc functions WASI lacks (see wasi_compat.c).
  compat = ./wasi_compat.c;

  buildPhase = ''
    runHook preBuild

    cd src
    # Everything except the two standalone programs: lua.c (interpreter) and
    # luac.c + print.c (bytecode compiler). What's left is the core VM plus the
    # standard libraries — i.e. liblua.
    objs=""
    for c in *.c; do
      case "$c" in
        lua.c|luac.c|print.c) continue ;;
      esac
      # wasi-libc declares tmpnam() (as a no-op stub) but omits the L_tmpnam
      # buffer-size macro that Lua's os.tmpname path sizes an array with; supply
      # a value. os.tmpname itself just returns nothing useful on WASI.
      $CC -c -O2 -DLUA_ANSI -DL_tmpnam=260 -mllvm -wasm-enable-sjlj \
        -o "''${c%.c}.o" "$c"
      objs="$objs ''${c%.c}.o"
    done

    # Bake the WASI compat stubs into the archive so it links standalone.
    $CC -c -O2 -Wno-deprecated-declarations -o wasi_compat.o "$compat"
    objs="$objs wasi_compat.o"

    $AR rcs liblua.a $objs
    cd ..

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib $out/include
    cp src/liblua.a $out/lib/
    cp src/lua.h src/luaconf.h src/lauxlib.h src/lualib.h $out/include/

    runHook postInstall
  '';

  dontStrip = true;
}
