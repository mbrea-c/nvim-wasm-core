/*
 * Spike 0 — toolchain smoke test.
 *
 * Compiled to wasm32-wasi by the flake and executed under headless `wasmtime`
 * to prove the in-flake cross-compilation pipeline works end to end before we
 * point it at anything as large as Neovim. The exact string below is asserted
 * by `checks.hello-runs`.
 */
#include <stdio.h>

int main(void) {
  printf("hello from wasm32-wasi\n");
  return 0;
}
