/* Milestone probe: LPeg runs inside Lua under wasmtime.
 *
 * Preloads the lpeg module, then compiles and runs a small grammar
 * (one-or-more digits) against an input string. Proves LPeg's VM links against
 * lua51-wasi and executes. Uses the same setjmp/EH + wasm-opt pipeline as the
 * other Lua-embedding checks. */

#include <stdio.h>

#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

int luaopen_lpeg(lua_State* L);

static const char* kScript =
    "local lpeg = require('lpeg')\n"
    "local digits = lpeg.R('09')^1\n"
    "local n = digits:match('12345abc')\n" /* -> position after digits: 6 */
    "return string.format('lpeg=%s match=%d', lpeg.version, n)\n";

int main(void) {
  lua_State* L = luaL_newstate();
  luaL_openlibs(L);

  lua_getglobal(L, "package");
  lua_getfield(L, -1, "preload");
  lua_pushcfunction(L, luaopen_lpeg);
  lua_setfield(L, -2, "lpeg");
  lua_pop(L, 2);

  if (luaL_dostring(L, kScript) != 0) {
    fprintf(stderr, "lua error: %s\n", lua_tostring(L, -1));
    lua_close(L);
    return 1;
  }

  printf("%s\n", lua_tostring(L, -1));
  lua_close(L);
  return 0;
}
