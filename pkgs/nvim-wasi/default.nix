# Neovim compiled to wasm32-wasi.
#
# Uses Neovim's own cross-compile support: all core code generation runs on the
# *build* machine via a host lua + host-built nlua0.so (see nlua0.nix and
# src/nvim/CMakeLists.txt's NLUA0_HOST_PRG hook), while every object file is
# compiled by the wasi clang against our six prebuilt wasi static libs.
#
# What WASI can't provide is shimmed, not ported:
#   - shims/netdb.h, shims/termios.h: headers absent from wasi-libc, found via
#     -idirafter (real wasi-libc headers always win).
#   - shims/wasi_nvim_compat.h: force-included into every TU; struct winsize,
#     SIG_SETMASK, dup/dup2/umask/pthread_exit decls, F_DUPFD_CLOEXEC.
#   - shim.c: the no-op bodies for the above (WASI has no signals, no dup, no
#     terminal line discipline).
#   - pty_proc_unix.c: whole-TU replacement — the PTY process backend
#     (forkpty/grantpt/STREAMS) is unshimmable, so `:terminal` spawn reports
#     ENOSYS. Same path/filename so the *.c.generated.h codegen still applies.
#
# Lua's (and thus Neovim's) setjmp error handling needs the LLVM sjlj lowering,
# which emits legacy wasm EH; wasm-opt rewrites it to standardized exnref.
# Run the result with: wasmtime run -W exceptions=y nvim.wasm
{
  stdenv,
  buildPackages,
  neovim-unwrapped,
  wasilibc,
  nlua0,
  libuv-wasi,
  lua51-wasi,
  luv-wasi,
  utf8proc-wasi,
  lpeg-wasi,
  tree-sitter-wasi,
}:
stdenv.mkDerivation {
  pname = "nvim-wasi";
  inherit (neovim-unwrapped) version src;

  nativeBuildInputs = [
    buildPackages.cmake
    buildPackages.ninja
    buildPackages.gnumake
    buildPackages.lua5_1
    buildPackages.binaryen
  ];

  toolchainFile = ./toolchain-wasi.cmake;
  shimSrc = ./shim.c;
  ptyStub = ./pty_proc_unix.c;
  shimDir = ./shims;

  dontUseCmakeConfigure = true;

  postPatch = ''
    cp "$ptyStub" src/nvim/os/pty_proc_unix.c

    # --embed re-homes the stdio RPC channel with fcntl(F_DUPFD_CLOEXEC) and
    # then points fds 0/1 at stderr, so stray writes can't corrupt RPC. WASI
    # has no dup at all, so keep the channel directly on fds 0/1 instead.
    substituteInPlace src/nvim/channel.c \
      --replace-fail \
        'stdin_dup_fd = fcntl(STDIN_FILENO, F_DUPFD_CLOEXEC, STDERR_FILENO + 1);' \
        'stdin_dup_fd = STDIN_FILENO;' \
      --replace-fail \
        'stdout_dup_fd = fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, STDERR_FILENO + 1);' \
        'stdout_dup_fd = STDOUT_FILENO;' \
      --replace-fail 'dup2(STDERR_FILENO, STDOUT_FILENO);' ';' \
      --replace-fail 'dup2(STDERR_FILENO, STDIN_FILENO);' ';'
  '';

  configurePhase = ''
    runHook preConfigure

    export WASI_SHIM_DIR="$shimDir"
    export WASI_COMPAT_H="$shimDir/wasi_nvim_compat.h"
    export WASI_SHIM_OBJ="$PWD/shim.o"

    # The toolchain file bakes $WASI_SHIM_OBJ into the linker flags, so the
    # object must exist before configure-time try_compile links run.
    $CC -c -O2 -D_WASI_EMULATED_SIGNAL \
      -idirafter "$WASI_SHIM_DIR" -include "$WASI_COMPAT_H" \
      "$shimSrc" -o "$WASI_SHIM_OBJ"

    # CMAKE_FIND_ROOT_PATH only re-roots absolute paths; the prefixes must also
    # be in CMAKE_PREFIX_PATH to be searched at all. The wasilibc dev output is
    # included so find_path locates iconv.h in the sysroot.
    prefixes="${lua51-wasi};${libuv-wasi};${luv-wasi};${utf8proc-wasi};${lpeg-wasi};${tree-sitter-wasi};${wasilibc.dev}"

    cmake -S . -B build -G Ninja \
      -DCMAKE_TOOLCHAIN_FILE="$toolchainFile" \
      -DCMAKE_BUILD_TYPE=RelWithDebInfo \
      -DCMAKE_FIND_ROOT_PATH="$prefixes" \
      -DCMAKE_PREFIX_PATH="$prefixes" \
      -DPREFER_LUA=ON \
      -DENABLE_WASMTIME=OFF -DENABLE_UNIBILIUM=OFF -DENABLE_LIBINTL=OFF -DENABLE_LTO=OFF \
      -DCOMPILE_LUA=OFF \
      -DLUA_PRG="$(command -v lua)" \
      -DLUA_GEN_PRG="$(command -v lua)" \
      -DNLUA0_HOST_PRG="${nlua0}/lib/nlua0.so" \
      -DLUA_INCLUDE_DIR="${lua51-wasi}/include" \
      -DLUV_INCLUDE_DIR="${luv-wasi}/include"

    runHook postConfigure
  '';

  buildPhase = ''
    runHook preBuild

    cmake --build build --target nvim_bin

    # sjlj emits legacy wasm exception handling; rewrite to exnref.
    wasm-opt -all --emit-exnref build/bin/nvim -o nvim.wasm

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out
    cp nvim.wasm $out/
    # $VIMRUNTIME for headless runs; mount it and set VIMRUNTIME to its guest
    # path (the flake check does exactly this).
    cp -r runtime $out/runtime

    runHook postInstall
  '';

  dontStrip = true;
}
