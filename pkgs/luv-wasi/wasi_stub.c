/* Libc stubs luv references that wasm32-wasi lacks, baked into libluv.a so the
 * archive links standalone.
 *
 *   - getprotobyname/getprotobynumber: no protocol database on WASI → NULL.
 *   - getuid/getgid/setuid/setgid: a WASI sandbox has no user/group model →
 *     report uid/gid 0 and treat set* as no-op success. luv exposes these as
 *     uv.getuid()/uv.setuid(); scripts that probe them just see root. */

#include <netdb.h>
#include <sys/types.h>

struct protoent* getprotobyname(const char* name) {
  (void)name;
  return 0;
}

struct protoent* getprotobynumber(int proto) {
  (void)proto;
  return 0;
}

uid_t getuid(void) {
  return 0;
}

gid_t getgid(void) {
  return 0;
}

int setuid(uid_t uid) {
  (void)uid;
  return 0;
}

int setgid(gid_t gid) {
  (void)gid;
  return 0;
}
