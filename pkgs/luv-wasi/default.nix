# luv (libuv bindings for Lua) as a static library for wasm32-wasi.
#
# luv IS Neovim's `vim.uv`/`vim.loop`; it's a hard-required dependency. It's
# distributed as a single amalgamation translation unit (src/luv.c #includes
# every module .c), which makes it easy to cross-compile: point it at our
# libuv-wasi and lua51-wasi headers plus the bundled lua-compat-5.3 shim (which
# back-fills the Lua 5.2/5.3 C API onto PUC 5.1) and archive the result.
#
# The archive references the full libuv API surface — including the tcp/pipe/
# process/tty/signal/thread functions our libuv-wasi stubs as ENOSYS. Those are
# undefined-but-unreferenced until final link; this is precisely how we discover
# the exact symbol set Neovim needs (we add any missing ones to libuv's stub.c).
#
# Consumers link `-luv` (this) + `-llua -lsetjmp -lm` and, at the final link,
# our libuv archive.
{ stdenv, luv, libuv-wasi, lua51-wasi }:
stdenv.mkDerivation {
  pname = "luv-wasi";
  inherit (luv) version src;

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild

    compat=deps/lua-compat-5.3/c-api

    # The shims dir supplies a WASI <netdb.h> (absent by design) and is
    # force-included via wasi_compat.h to also cover luv's process-credential
    # and header-ordering gaps (see shims/wasi_compat.h). Only holds headers
    # WASI omits, so it can't shadow real wasi-libc ones.
    #
    # LUA_COMPAT_5_3 (via the bundled shim) is what lets luv's 5.3-style C API
    # calls resolve on our PUC 5.1.
    $CC -c -O2 \
      -I src -I "$compat" \
      -I ${lua51-wasi}/include \
      -I ${libuv-wasi}/include \
      -I ${./shims} -include wasi_compat.h \
      -D_WASI_EMULATED_SIGNAL \
      src/luv.c -o luv.o

    # The compat shim's out-of-line functions (lua_absindex, luaL_setfuncs, …).
    $CC -c -O2 -I ${lua51-wasi}/include -I "$compat" \
      "$compat/compat-5.3.c" -o compat-5.3.o

    # Libc stubs WASI lacks (getprotoby*, get/setuid/gid); see wasi_stub.c.
    $CC -c -O2 -I ${./shims} ${./wasi_stub.c} -o wasi_stub.o

    $AR rcs libluv.a luv.o compat-5.3.o wasi_stub.o

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib $out/include/luv
    cp libluv.a $out/lib/
    cp src/luv.h $out/include/luv/

    runHook postInstall
  '';

  dontStrip = true;
}
