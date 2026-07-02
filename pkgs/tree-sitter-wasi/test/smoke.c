/* Milestone probe: the tree-sitter runtime links and runs under wasmtime.
 *
 * Without a grammar the runtime can't parse, so this exercises the parser
 * lifecycle (which drives the internal allocator) and reports the compiled-in
 * ABI version — enough to prove the amalgamation links and executes on
 * wasm32-wasi. Grammars plug in later, compiled into Neovim. */

#include <stdio.h>

#include "tree_sitter/api.h"

int main(void) {
  TSParser* parser = ts_parser_new();
  if (parser == NULL) {
    fprintf(stderr, "ts_parser_new failed\n");
    return 1;
  }

  /* No language set yet — language() is NULL until one is assigned. */
  const TSLanguage* lang = ts_parser_language(parser);

  printf("ts_abi=%d parser=%s language=%s\n", TREE_SITTER_LANGUAGE_VERSION,
         parser != NULL ? "ok" : "null", lang == NULL ? "none" : "set");

  ts_parser_delete(parser);
  return 0;
}
