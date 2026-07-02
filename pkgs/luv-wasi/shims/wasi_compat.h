/* Force-included into luv's amalgamation on wasm32-wasi.
 *
 * Two gaps to paper over:
 *   1. luv's constants.c uses getprotobyname/getprotobynumber (and struct
 *      protoent) but does not itself #include <netdb.h> — on a normal system it
 *      arrives transitively via uv.h, which our libuv-wasi patch strips on WASI.
 *      Pull our netdb.h shim in up front so it's visible everywhere.
 *   2. wasi-libc's <unistd.h> omits the process-credential calls luv's misc.c
 *      exposes as uv.getuid/setuid/etc. Declare them here; wasi_stub.c stubs
 *      them (a sandbox has no uid/gid model). */

#ifndef WASI_LUV_COMPAT_H
#define WASI_LUV_COMPAT_H

#include <sys/types.h>
#include <netdb.h> /* our shim: struct addrinfo/protoent + AI_/NI_ constants */

uid_t getuid(void);
gid_t getgid(void);
int setuid(uid_t uid);
int setgid(gid_t gid);

#endif /* WASI_LUV_COMPAT_H */
