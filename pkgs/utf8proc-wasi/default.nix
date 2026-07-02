# utf8proc as a static library for wasm32-wasi.
#
# Neovim uses utf8proc for Unicode normalisation/case-folding/width. It's a
# self-contained two-file C library (utf8proc.c #includes the generated
# utf8proc_data.c) with no OS dependencies, so it cross-compiles as-is.
# UTF8PROC_STATIC keeps the header from emitting dllexport decorations.
{ stdenv, utf8proc }:
stdenv.mkDerivation {
  pname = "utf8proc-wasi";
  inherit (utf8proc) version src;

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild

    $CC -c -O2 -DUTF8PROC_STATIC utf8proc.c -o utf8proc.o
    $AR rcs libutf8proc.a utf8proc.o

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib $out/include
    cp libutf8proc.a $out/lib/
    cp utf8proc.h $out/include/

    runHook postInstall
  '';

  dontStrip = true;
}
