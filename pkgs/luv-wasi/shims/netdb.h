/* Minimal <netdb.h> for wasm32-wasi, just enough to compile luv.
 *
 * wasi-libc omits <netdb.h> by design (no DNS, no protocol database). luv's
 * dns.c/constants.c still #include it: they need `struct addrinfo` + the AI_/NI_
 * flag constants to build uv_getaddrinfo/uv_getnameinfo requests (the actual
 * resolution is delegated to libuv, which ENOSYS-stubs it here), and constants.c
 * calls getprotobyname/getprotobynumber directly (stubbed in wasi_net_stub.c).
 *
 * This declares types and constants only; no real networking exists on WASI. */

#ifndef _WASI_NETDB_SHIM_H
#define _WASI_NETDB_SHIM_H

#include <sys/socket.h> /* struct sockaddr, socklen_t */

struct addrinfo {
  int ai_flags;
  int ai_family;
  int ai_socktype;
  int ai_protocol;
  socklen_t ai_addrlen;
  struct sockaddr* ai_addr;
  char* ai_canonname;
  struct addrinfo* ai_next;
};

struct protoent {
  char* p_name;
  char** p_aliases;
  int p_proto;
};

/* getaddrinfo() ai_flags */
#define AI_PASSIVE 0x0001
#define AI_CANONNAME 0x0002
#define AI_NUMERICHOST 0x0004
#define AI_NUMERICSERV 0x0008
#define AI_V4MAPPED 0x0800
#define AI_ALL 0x0100
#define AI_ADDRCONFIG 0x0400

/* getnameinfo() buffer sizes and flags */
#define NI_MAXHOST 1025
#define NI_MAXSERV 32
#define NI_NUMERICHOST 0x01
#define NI_NUMERICSERV 0x02
#define NI_NOFQDN 0x04
#define NI_NAMEREQD 0x08
#define NI_DGRAM 0x10

#ifdef __cplusplus
extern "C" {
#endif

struct protoent* getprotobyname(const char* name);
struct protoent* getprotobynumber(int proto);

#ifdef __cplusplus
}
#endif

#endif /* _WASI_NETDB_SHIM_H */
