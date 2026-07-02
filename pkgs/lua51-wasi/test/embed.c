/* Milestone probe: embed PUC Lua 5.1 and run a script under wasmtime.
 *
 * Creates a lua_State, opens the standard libraries, evaluates a chunk that
 * exercises the VM (a loop + string.format) and prints the result. Proves the
 * VM, garbage collector, auxlib and standard libraries all link and run on
 * wasm32-wasi. */

#include <stdio.h>

#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

static const char* kScript =
    "local sum = 0\n"
    "for i = 1, 10 do sum = sum + i end\n"
    "return string.format('sum=%d lua=%s', sum, _VERSION)\n";

int main(void) {
  lua_State* L = luaL_newstate();
  if (L == NULL) {
    fprintf(stderr, "luaL_newstate failed\n");
    return 1;
  }
  luaL_openlibs(L);

  if (luaL_dostring(L, kScript) != 0) {
    fprintf(stderr, "lua error: %s\n", lua_tostring(L, -1));
    lua_close(L);
    return 1;
  }

  printf("%s\n", lua_tostring(L, -1));
  lua_close(L);
  return 0;
}
