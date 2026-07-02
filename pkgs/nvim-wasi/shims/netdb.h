/* Minimal <netdb.h> for wasm32-wasi, just enough to compile Neovim.
 *
 * wasi-libc omits <netdb.h> by design (no DNS, no protocol/host database), yet
 * Neovim's os/os_defs.h -> unix_defs.h unconditionally #includes it, and a few
 * TUs (server address parsing, socket helpers) reference getaddrinfo/gethostbyname
 * and `struct addrinfo`. On WASI there is no network name resolution, so these
 * are declared here and stubbed (EAI_FAIL / NULL) in nvim-wasi's shim.c — Neovim
 * only exercises them for TCP/hostname RPC endpoints, which the browser host
 * does not provide.
 *
 * Types and declarations only; no real networking exists on WASI. */

#ifndef _WASI_NVIM_NETDB_SHIM_H
#define _WASI_NVIM_NETDB_SHIM_H

#include <netinet/in.h> /* struct sockaddr_in, in_addr */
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

struct hostent {
  char* h_name;
  char** h_aliases;
  int h_addrtype;
  int h_length;
  char** h_addr_list;
};
#define h_addr h_addr_list[0]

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

/* getaddrinfo() error codes */
#define EAI_BADFLAGS -1
#define EAI_NONAME -2
#define EAI_AGAIN -3
#define EAI_FAIL -4
#define EAI_FAMILY -6
#define EAI_SOCKTYPE -7
#define EAI_SERVICE -8
#define EAI_MEMORY -10
#define EAI_SYSTEM -11
#define EAI_OVERFLOW -12

#ifdef __cplusplus
extern "C" {
#endif

int getaddrinfo(const char* node, const char* service,
                const struct addrinfo* hints, struct addrinfo** res);
void freeaddrinfo(struct addrinfo* res);
int getnameinfo(const struct sockaddr* addr, socklen_t addrlen, char* host,
                socklen_t hostlen, char* serv, socklen_t servlen, int flags);
const char* gai_strerror(int errcode);
struct hostent* gethostbyname(const char* name);

#ifdef __cplusplus
}
#endif

#endif /* _WASI_NVIM_NETDB_SHIM_H */
