# tree-sitter runtime as a static library for wasm32-wasi.
#
# Neovim uses the tree-sitter runtime for its parsing/highlighting. The library
# builds from a single amalgamation TU (lib/src/lib.c #includes the rest) of
# plain C99 with no OS dependencies of its own. We build it WITHOUT
# TREE_SITTER_FEATURE_WASM — that feature loads grammars compiled to wasm via an
# embedded wasmtime, which we can't nest inside our own wasm (and Neovim's
# ENABLE_WASMTIME is off for us); wasm_store.c then compiles to nothing.
#
# Grammars themselves (tree-sitter-c/lua/vim/…) are separate generated parsers
# compiled directly into Neovim; this package is just the runtime they plug into.
{ stdenv, tree-sitter }:
stdenv.mkDerivation {
  pname = "tree-sitter-wasi";
  inherit (tree-sitter) version src;

  dontConfigure = true;

  buildPhase = ''
    runHook preBuild

    $CC -c -O2 -std=gnu11 \
      -I lib/include -I lib/src \
      lib/src/lib.c -o tree-sitter.o
    $AR rcs libtree-sitter.a tree-sitter.o

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/lib $out/include
    cp libtree-sitter.a $out/lib/
    cp -r lib/include/tree_sitter $out/include/

    runHook postInstall
  '';

  dontStrip = true;
}
