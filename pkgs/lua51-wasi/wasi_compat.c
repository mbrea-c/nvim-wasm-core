/* C-library functions Lua's os/io libraries reference that wasi-libc declares
 * but does not implement (WASI has no process spawning and no temp-file story).
 * We bake failing stubs into liblua.a so the archive links standalone; the
 * corresponding Lua calls (os.execute, os.tmpname, io.tmpfile) simply fail at
 * runtime, which is the correct behaviour in a sandbox with no OS underneath.
 *
 * clock() is genuinely useful, so we implement it on the monotonic clock
 * instead of stubbing it — os.clock() then measures elapsed time. */

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

int system(const char* command) {
  (void)command;
  return -1;
}

char* tmpnam(char* s) {
  (void)s;
  return NULL;
}

FILE* tmpfile(void) {
  return NULL;
}

clock_t clock(void) {
  struct timespec ts;
  if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0)
    return (clock_t)-1;
  return (clock_t)((uint64_t)ts.tv_sec * CLOCKS_PER_SEC +
                   (uint64_t)ts.tv_nsec / (1000000000ull / CLOCKS_PER_SEC));
}
