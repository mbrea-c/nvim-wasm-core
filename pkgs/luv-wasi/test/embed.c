/* Milestone probe: Lua drives libuv through luv, under wasmtime.
 *
 * Preloads the luv module into a Lua state, then runs a script that creates a
 * uv timer, ticks it three times and stops. This is the real integration test:
 * lua51-wasi (VM) + luv (bindings) + libuv-wasi (event loop) linked together
 * and executing — i.e. Neovim's vim.uv path in miniature. */

#include <stdio.h>

#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

int luaopen_luv(lua_State* L);

static const char* kScript =
    "local uv = require('luv')\n"
    "local n = 0\n"
    "local t = uv.new_timer()\n"
    "t:start(5, 5, function()\n"
    "  n = n + 1\n"
    "  print('tick '..n)\n"
    "  if n >= 3 then t:stop(); t:close() end\n"
    "end)\n"
    "uv.run()\n"
    "print('luv done after '..n..' ticks')\n";

int main(void) {
  lua_State* L = luaL_newstate();
  luaL_openlibs(L);

  /* package.preload.luv = luaopen_luv */
  lua_getglobal(L, "package");
  lua_getfield(L, -1, "preload");
  lua_pushcfunction(L, luaopen_luv);
  lua_setfield(L, -2, "luv");
  lua_pop(L, 2);

  if (luaL_dostring(L, kScript) != 0) {
    fprintf(stderr, "lua error: %s\n", lua_tostring(L, -1));
    lua_close(L);
    return 1;
  }

  lua_close(L);
  return 0;
}
