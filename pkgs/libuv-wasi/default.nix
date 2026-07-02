# libuv as a static library for wasm32-wasi.
#
# WASI has no sockets, subprocesses, TTY/termios, signals or threads, so libuv's
# real unix backend cannot be compiled here. Rather than fight the upstream
# build (a tower of header shims that ultimately dead-ends at wasi-libc's
# deliberately-absent signal masking API), we replace the whole library: we keep
# libuv's *public headers* and compile a single, self-contained `stub.c` that
# reimplements the public API on top of what WASI actually provides — a
# userspace event loop (timers/idle/prepare/check/async/close) plus real
# filesystem ops, with ENOSYS for the rest.
#
# Only three POSIX headers libuv's include/uv/unix.h pulls in are missing from
# wasi-libc (<netdb.h>, <termios.h>, <pwd.h>); we drop those includes on
# __wasi__, add a platform branch so the loop struct gets its fields, and strip
# `struct termios` from the (unused) TTY handle. The result is a libuv.a whose
# event loop and fs are real — exactly what Neovim's core needs under wasmtime.
{ stdenv, libuv }:
stdenv.mkDerivation {
  pname = "libuv-wasi";
  inherit (libuv) version;

  # We only consume libuv's public headers; the archive is built from our stub.
  src = libuv.src;

  dontConfigure = true;

  stub = ./stub.c;
  stubExt = ./stub_ext.c;

  patchPhase = ''
    runHook prePatch

    # wasi-libc omits <netdb.h> (no DNS), <termios.h> (no TTY) and <pwd.h> (no
    # user db). They are pulled into every unix translation unit by unix.h; drop
    # them on __wasi__. The three #includes are consecutive in the header.
    sed -i 's|#include <netdb.h>  /\* MAXHOSTNAMELEN on Solaris \*/|#if !defined(__wasi__)\n#include <netdb.h>|' \
      include/uv/unix.h
    sed -i '0,/#include <pwd.h>/s|#include <pwd.h>|#include <pwd.h>\n#endif|' \
      include/uv/unix.h

    # unix.h has no platform-header branch for wasi, so uv_loop_t would be
    # missing its UV_PLATFORM_LOOP_FIELDS. uv/posix.h supplies a portable set.
    # The ^...$ anchor matches only the backend-selection #if, not the later
    # `#if defined(__linux__) && defined(__arm__)`.
    sed -i 's|^#if defined(__linux__)$|#if defined(__wasi__)\n# include "uv/posix.h"\n#elif defined(__linux__)|' \
      include/uv/unix.h

    # The TTY handle embeds `struct termios`, which does not exist on wasi.
    # Redefine UV_TTY_PRIVATE_FIELDS (a preprocessor directive can't live inside
    # the original multi-line macro, so override it after the fact — this runs
    # before uv.h defines struct uv_tty_s).
    cat >> include/uv/unix.h <<'EOF'
#if defined(__wasi__)
# undef UV_TTY_PRIVATE_FIELDS
# define UV_TTY_PRIVATE_FIELDS int mode;
#endif
EOF

    runHook postPatch
  '';

  buildPhase = ''
    runHook preBuild

    # signal.h is present in wasi-libc but errors out unless emulation is asked
    # for; uv.h includes it. _WASI_EMULATED_SIGNAL ungates the header (we never
    # call the signal API). The matching -lwasi-emulated-signal is a link-time
    # concern for whoever links this archive.
    $CC -c -O2 -std=gnu11 -Iinclude \
      -D_WASI_EMULATED_SIGNAL \
      "$stub" -o stub.o

    # stub_ext.c: generated type-correct stubs (mostly UV_ENOSYS) for the rest
    # of libuv's public API — sockets/subprocess/TTY/threads/DNS — that WASI
    # can't back but that luv and Neovim reference. Completes the archive so
    # they link; regenerate with gen_stubs.py when the referenced surface grows.
    $CC -c -O2 -std=gnu11 -Iinclude \
      -D_WASI_EMULATED_SIGNAL \
      "$stubExt" -o stub_ext.o

    $AR rcs libuv.a stub.o stub_ext.o

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib $out/include
    cp libuv.a $out/lib/
    cp -r include/uv.h include/uv $out/include/

    runHook postInstall
  '';

  dontStrip = true;
}
