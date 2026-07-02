# nlua0 — Neovim's host-side codegen Lua module, built natively.
#
# Neovim's cross-compile hook (src/nvim/CMakeLists.txt: CMAKE_CROSSCOMPILING &&
# NLUA0_HOST_PRG) runs all core code generation with a *host* lua plus this
# host-built nlua0.so (mpack + bit, PREFER_LUA). nlua0 includes only lua.h and
# its own vendored mpack sources — none of the generated headers — so it can be
# built natively first with no chicken-and-egg problem.
#
# The full Neovim configure still runs here (find_package for every dep), so
# the native deps are provided even though only the nlua0 target is compiled.
{
  stdenv,
  cmake,
  ninja,
  gnumake,
  pkg-config,
  gettext,
  lua5_1,
  lua51Packages,
  libuv,
  tree-sitter,
  utf8proc,
  neovim-unwrapped,
}:
stdenv.mkDerivation {
  pname = "nlua0";
  inherit (neovim-unwrapped) version src;

  nativeBuildInputs = [
    cmake
    ninja
    gnumake
    pkg-config
    gettext
  ];
  buildInputs = [
    lua5_1
    lua51Packages.lpeg
    libuv
    tree-sitter
    utf8proc
  ];

  dontUseCmakeConfigure = true;

  configurePhase = ''
    runHook preConfigure

    # nixpkgs' lua51 luv is a rock shipping only lib/lua/5.1/luv.so (no
    # header); point FindLuv at it. The include dir is irrelevant for nlua0
    # (which doesn't use luv) — Neovim's own src/ tree satisfies the check.
    cmake -S . -B build -G Ninja \
      -DCMAKE_BUILD_TYPE=RelWithDebInfo \
      -DPREFER_LUA=ON \
      -DENABLE_WASMTIME=OFF -DENABLE_UNIBILIUM=OFF -DENABLE_LIBINTL=OFF -DENABLE_LTO=OFF \
      -DLUV_LIBRARY=${lua51Packages.luv}/lib/lua/5.1/luv.so \
      -DLUV_INCLUDE_DIR=$PWD/src

    runHook postConfigure
  '';

  buildPhase = ''
    runHook preBuild
    cmake --build build --target nlua0
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib
    # preload_nlua.lua loads it via package.cpath ("?.so"), so the module must
    # be named nlua0.so, without the lib prefix CMake gives it.
    cp build/lib/libnlua0.so $out/lib/nlua0.so
    runHook postInstall
  '';
}
