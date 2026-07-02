# LPeg (Lua parsing expression grammars) as a static library for wasm32-wasi.
#
# Neovim uses LPeg for vim.lpeg / vim.re (and internally for e.g. the runtime's
# parsing). It's a small set of plain C files that only depend on the Lua C API,
# so it cross-compiles against our lua51-wasi headers. It exposes luaopen_lpeg;
# there is no public C header to install — consumers register the module.
{ stdenv, lpeg, lua51-wasi }:
stdenv.mkDerivation {
  pname = "lpeg-wasi";
  inherit (lpeg) version src;

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild

    objs=""
    for c in lpvm lpcap lptree lpcode lpprint lpcset; do
      $CC -c -O2 -I ${lua51-wasi}/include "$c.c" -o "$c.o"
      objs="$objs $c.o"
    done

    $AR rcs liblpeg.a $objs

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib
    cp liblpeg.a $out/lib/

    runHook postInstall
  '';

  dontStrip = true;
}
