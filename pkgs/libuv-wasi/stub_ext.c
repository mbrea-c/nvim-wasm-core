/* Originally generated from uv.h (gen_stubs.py), now hand-curated: regen
 * output must be merged, not copied over. Type-correct stubs for the libuv
 * public API that WASI cannot back (sockets, subprocesses, threads, DNS, …),
 * plus single-threaded no-op sync primitives; most return UV_ENOSYS.
 * Environment/cwd calls are real — wasi-libc backs getenv/setenv/environ
 * (from WASI environ_get) and emulates getcwd/chdir in userspace against
 * the preopens. The real event loop, timers, fs, async and fd-backed
 * streams (pipe/tty read/write) live in stub.c. */

#include "uv.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

extern char** environ;

/* Minimal thread-local-storage table (single-threaded runtime). */
#define UV__MAX_KEYS 64
static void* uv__keys[UV__MAX_KEYS];
static unsigned uv__key_next;
static unsigned uv__key_alloc(void) {
  return uv__key_next < UV__MAX_KEYS ? uv__key_next++ : 0;
}
static void* uv__key_get(unsigned k) {
  return k < UV__MAX_KEYS ? uv__keys[k] : NULL;
}
static void uv__key_set(unsigned k, void* v) {
  if (k < UV__MAX_KEYS) uv__keys[k] = v;
}

int uv_accept(uv_stream_t* server, uv_stream_t* client) {
  return UV_ENOSYS;
}

unsigned int uv_available_parallelism(void) {
  return 1;
}

int uv_chdir(const char* dir) {
  return chdir(dir) == 0 ? 0 : UV_ENOENT;
}

int uv_clock_gettime(uv_clock_id clock_id, uv_timespec64_t* ts) {
  return UV_ENOSYS;
}

int uv_cpu_info(uv_cpu_info_t** cpu_infos, int* count) {
  return UV_ENOSYS;
}

int uv_cpumask_size(void) {
  return UV_ENOSYS;
}

int uv_cwd(char* buffer, size_t* size) {
  if (buffer == NULL || size == NULL || *size == 0) return UV_EINVAL;
  if (getcwd(buffer, *size) == NULL)
    return errno == ERANGE ? UV_ENOBUFS : UV_EACCES;
  *size = strlen(buffer);
  return 0;
}

void uv_disable_stdio_inheritance(void) {
}

int uv_exepath(char* buffer, size_t* size) {
  return UV_ENOSYS;
}

void uv_freeaddrinfo(struct addrinfo* ai) {
}

void uv_free_cpu_info(uv_cpu_info_t* cpu_infos, int count) {
}

void uv_free_interface_addresses(uv_interface_address_t* addresses, int count) {
}

int uv_fs_chmod(uv_loop_t* loop, uv_fs_t* req, const char* path, int mode, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_chown(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_uid_t uid, uv_gid_t gid, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_copyfile(uv_loop_t* loop, uv_fs_t* req, const char* path, const char* new_path, int flags, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_event_getpath(uv_fs_event_t* handle, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_fs_event_init(uv_loop_t* loop, uv_fs_event_t* handle) {
  return UV_ENOSYS;
}

int uv_fs_event_start(uv_fs_event_t* handle, uv_fs_event_cb cb, const char* path, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_fs_event_stop(uv_fs_event_t* handle) {
  return UV_ENOSYS;
}

int uv_fs_fchmod(uv_loop_t* loop, uv_fs_t* req, uv_file file, int mode, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_fchown(uv_loop_t* loop, uv_fs_t* req, uv_file file, uv_uid_t uid, uv_gid_t gid, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_futime(uv_loop_t* loop, uv_fs_t* req, uv_file file, double atime, double mtime, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_lchown(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_uid_t uid, uv_gid_t gid, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_link(uv_loop_t* loop, uv_fs_t* req, const char* path, const char* new_path, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_lutime(uv_loop_t* loop, uv_fs_t* req, const char* path, double atime, double mtime, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_mkdtemp(uv_loop_t* loop, uv_fs_t* req, const char* tpl, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_mkstemp(uv_loop_t* loop, uv_fs_t* req, const char* tpl, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_poll_getpath(uv_fs_poll_t* handle, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_fs_poll_init(uv_loop_t* loop, uv_fs_poll_t* handle) {
  return UV_ENOSYS;
}

int uv_fs_poll_start(uv_fs_poll_t* handle, uv_fs_poll_cb poll_cb, const char* path, unsigned int interval) {
  return UV_ENOSYS;
}

int uv_fs_poll_stop(uv_fs_poll_t* handle) {
  return UV_ENOSYS;
}

int uv_fs_readlink(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_realpath(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_sendfile(uv_loop_t* loop, uv_fs_t* req, uv_file out_fd, uv_file in_fd, int64_t in_offset, size_t length, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_statfs(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_symlink(uv_loop_t* loop, uv_fs_t* req, const char* path, const char* new_path, int flags, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_fs_utime(uv_loop_t* loop, uv_fs_t* req, const char* path, double atime, double mtime, uv_fs_cb cb) {
  return UV_ENOSYS;
}

int uv_getaddrinfo(uv_loop_t* loop, uv_getaddrinfo_t* req, uv_getaddrinfo_cb getaddrinfo_cb, const char* node, const char* service, const struct addrinfo* hints) {
  return UV_ENOSYS;
}

uint64_t uv_get_available_memory(void) {
  return 0;
}

uint64_t uv_get_constrained_memory(void) {
  return 0;
}

uint64_t uv_get_free_memory(void) {
  return 0;
}

int uv_getnameinfo(uv_loop_t* loop, uv_getnameinfo_t* req, uv_getnameinfo_cb getnameinfo_cb, const struct sockaddr* addr, int flags) {
  return UV_ENOSYS;
}

int uv_get_process_title(char* buffer, size_t size) {
  return UV_ENOSYS;
}

int uv_getrusage(uv_rusage_t* rusage) {
  return UV_ENOSYS;
}

int uv_getrusage_thread(uv_rusage_t* rusage) {
  return UV_ENOSYS;
}

uint64_t uv_get_total_memory(void) {
  return 0;
}

const char* uv_handle_type_name(uv_handle_type type) {
  switch (type) {
  #define XX(uc, lc) case UV_##uc: return #lc;
    UV_HANDLE_TYPE_MAP(XX)
  #undef XX
    default: return NULL;
  }
}

int uv_if_indextoiid(unsigned int ifindex, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_if_indextoname(unsigned int ifindex, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_inet_ntop(int af, const void* src, char* dst, size_t size) {
  return UV_ENOSYS;
}

int uv_interface_addresses(uv_interface_address_t** addresses, int* count) {
  return UV_ENOSYS;
}

int uv_ip4_addr(const char* ip, int port, struct sockaddr_in* addr) {
  return UV_ENOSYS;
}

int uv_ip4_name(const struct sockaddr_in* src, char* dst, size_t size) {
  return UV_ENOSYS;
}

int uv_ip6_addr(const char* ip, int port, struct sockaddr_in6* addr) {
  return UV_ENOSYS;
}

int uv_ip6_name(const struct sockaddr_in6* src, char* dst, size_t size) {
  return UV_ENOSYS;
}

int uv_key_create(uv_key_t* key) {
  *key = uv__key_alloc(); return 0;
}

void* uv_key_get(uv_key_t* key) {
  return uv__key_get(*key);
}

void uv_key_set(uv_key_t* key, void* value) {
  uv__key_set(*key, value);
}

int uv_kill(int pid, int signum) {
  return UV_ENOSYS;
}

int uv_listen(uv_stream_t* stream, int backlog, uv_connection_cb cb) {
  return UV_ENOSYS;
}

void uv_loadavg(double avg[3]) {
}

uint64_t uv_metrics_idle_time(uv_loop_t* loop) {
  return 0;
}

int uv_metrics_info(uv_loop_t* loop, uv_metrics_t* metrics) {
  return UV_ENOSYS;
}

void uv_mutex_destroy(uv_mutex_t* handle) {
}

int uv_mutex_init(uv_mutex_t* handle) {
  return 0;
}

void uv_mutex_lock(uv_mutex_t* handle) {
}

void uv_mutex_unlock(uv_mutex_t* handle) {
}

void uv_once(uv_once_t* guard, void (*callback)(void)) {
  int* g = (int*)guard; if (!*g) { *g = 1; callback(); }
}

int uv_os_environ(uv_env_item_t** envitems, int* count) {
  int n = 0;
  while (environ[n] != NULL) n++;
  uv_env_item_t* items = calloc((size_t)(n > 0 ? n : 1), sizeof(*items));
  if (items == NULL) return UV_ENOMEM;
  int out = 0;
  for (int i = 0; i < n; i++) {
    const char* eq = strchr(environ[i], '=');
    if (eq == NULL || eq == environ[i]) continue;
    char* name = strndup(environ[i], (size_t)(eq - environ[i]));
    char* value = strdup(eq + 1);
    if (name == NULL || value == NULL) {
      free(name); free(value);
      uv_os_free_environ(items, out);
      return UV_ENOMEM;
    }
    items[out].name = name;
    items[out].value = value;
    out++;
  }
  *envitems = items;
  *count = out;
  return 0;
}

void uv_os_free_environ(uv_env_item_t* envitems, int count) {
  for (int i = 0; i < count; i++) {
    free(envitems[i].name);
    free(envitems[i].value);
  }
  free(envitems);
}

void uv_os_free_passwd(uv_passwd_t* pwd) {
  if (pwd == NULL) return;
  free(pwd->username);
  free(pwd->homedir);
  free(pwd->shell);
  pwd->username = pwd->homedir = pwd->shell = NULL;
}

int uv_os_getenv(const char* name, char* buffer, size_t* size) {
  const char* val = getenv(name);
  if (val == NULL) return UV_ENOENT;
  size_t len = strlen(val);
  if (len >= *size) {
    *size = len + 1;
    return UV_ENOBUFS;
  }
  memcpy(buffer, val, len + 1);
  *size = len;
  return 0;
}

int uv_os_gethostname(char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_os_get_passwd(uv_passwd_t* pwd) {
  const char* user = getenv("USER");
  const char* home = getenv("HOME");
  pwd->username = strdup(user != NULL ? user : "wasi");
  pwd->homedir = strdup(home != NULL ? home : "/");
  pwd->shell = NULL;
  pwd->uid = 0;
  pwd->gid = 0;
  if (pwd->username == NULL || pwd->homedir == NULL) {
    uv_os_free_passwd(pwd);
    return UV_ENOMEM;
  }
  return 0;
}

uv_pid_t uv_os_getpid(void) {
  return 0;
}

uv_pid_t uv_os_getppid(void) {
  return 0;
}

int uv_os_getpriority(uv_pid_t pid, int* priority) {
  return UV_ENOSYS;
}

static int uv__copy_out(const char* val, char* buffer, size_t* size) {
  size_t len = strlen(val);
  if (len >= *size) {
    *size = len + 1;
    return UV_ENOBUFS;
  }
  memcpy(buffer, val, len + 1);
  *size = len;
  return 0;
}

int uv_os_homedir(char* buffer, size_t* size) {
  const char* home = getenv("HOME");
  return uv__copy_out(home != NULL ? home : "/", buffer, size);
}

int uv_os_setenv(const char* name, const char* value) {
  return setenv(name, value, 1) == 0 ? 0 : UV_EINVAL;
}

int uv_os_setpriority(uv_pid_t pid, int priority) {
  return UV_ENOSYS;
}

int uv_os_tmpdir(char* buffer, size_t* size) {
  const char* tmp = getenv("TMPDIR");
  return uv__copy_out(tmp != NULL ? tmp : "/tmp", buffer, size);
}

int uv_os_uname(uv_utsname_t* buffer) {
  return UV_ENOSYS;
}

int uv_os_unsetenv(const char* name) {
  return unsetenv(name) == 0 ? 0 : UV_EINVAL;
}

int uv_pipe(uv_file fds[2], int read_flags, int write_flags) {
  return UV_ENOSYS;
}

int uv_pipe_bind(uv_pipe_t* handle, const char* name) {
  return UV_ENOSYS;
}

int uv_pipe_bind2(uv_pipe_t* handle, const char* name, size_t namelen, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_pipe_chmod(uv_pipe_t* handle, int flags) {
  return UV_ENOSYS;
}

void uv_pipe_connect(uv_connect_t* req, uv_pipe_t* handle, const char* name, uv_connect_cb cb) {
}

int uv_pipe_connect2(uv_connect_t* req, uv_pipe_t* handle, const char* name, size_t namelen, unsigned int flags, uv_connect_cb cb) {
  return UV_ENOSYS;
}

int uv_pipe_getpeername(const uv_pipe_t* handle, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_pipe_getsockname(const uv_pipe_t* handle, char* buffer, size_t* size) {
  return UV_ENOSYS;
}

int uv_pipe_pending_count(uv_pipe_t* handle) {
  return UV_ENOSYS;
}

void uv_pipe_pending_instances(uv_pipe_t* handle, int count) {
}

uv_handle_type uv_pipe_pending_type(uv_pipe_t* handle) {
  return 0;
}

int uv_poll_init(uv_loop_t* loop, uv_poll_t* handle, int fd) {
  return UV_ENOSYS;
}

int uv_poll_init_socket(uv_loop_t* loop, uv_poll_t* handle, uv_os_sock_t socket) {
  return UV_ENOSYS;
}

int uv_poll_start(uv_poll_t* handle, int events, uv_poll_cb cb) {
  return UV_ENOSYS;
}

int uv_poll_stop(uv_poll_t* handle) {
  return UV_ENOSYS;
}

void uv_print_active_handles(uv_loop_t* loop, FILE* stream) {
}

void uv_print_all_handles(uv_loop_t* loop, FILE* stream) {
}

uv_pid_t uv_process_get_pid(const uv_process_t*) {
  return 0;
}

int uv_process_kill(uv_process_t*, int signum) {
  return UV_ENOSYS;
}

int uv_queue_work(uv_loop_t* loop, uv_work_t* req, uv_work_cb work_cb, uv_after_work_cb after_work_cb) {
  return UV_ENOSYS;
}

const char* uv_req_type_name(uv_req_type type) {
  switch (type) {
  #define XX(uc, lc) case UV_##uc: return #lc;
    UV_REQ_TYPE_MAP(XX)
  #undef XX
    default: return NULL;
  }
}

int uv_resident_set_memory(size_t* rss) {
  return UV_ENOSYS;
}

void uv_sem_destroy(uv_sem_t* sem) {
}

int uv_sem_init(uv_sem_t* sem, unsigned int value) {
  return 0;
}

void uv_sem_post(uv_sem_t* sem) {
}

int uv_sem_trywait(uv_sem_t* sem) {
  return 0;
}

void uv_sem_wait(uv_sem_t* sem) {
}

int uv_set_process_title(const char* title) {
  return UV_ENOSYS;
}

int uv_signal_init(uv_loop_t* loop, uv_signal_t* handle) {
  return UV_ENOSYS;
}

int uv_signal_start(uv_signal_t* handle, uv_signal_cb signal_cb, int signum) {
  return UV_ENOSYS;
}

int uv_signal_start_oneshot(uv_signal_t* handle, uv_signal_cb signal_cb, int signum) {
  return UV_ENOSYS;
}

int uv_signal_stop(uv_signal_t* handle) {
  return UV_ENOSYS;
}

int uv_socketpair(int type, int protocol, uv_os_sock_t socket_vector[2], int flags0, int flags1) {
  return UV_ENOSYS;
}

int uv_spawn(uv_loop_t* loop, uv_process_t* handle, const uv_process_options_t* options) {
  return UV_ENOSYS;
}

int uv_tcp_bind(uv_tcp_t* handle, const struct sockaddr* addr, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_tcp_close_reset(uv_tcp_t* handle, uv_close_cb close_cb) {
  return UV_ENOSYS;
}

int uv_tcp_connect(uv_connect_t* req, uv_tcp_t* handle, const struct sockaddr* addr, uv_connect_cb cb) {
  return UV_ENOSYS;
}

int uv_tcp_getpeername(const uv_tcp_t* handle, struct sockaddr* name, int* namelen) {
  return UV_ENOSYS;
}

int uv_tcp_getsockname(const uv_tcp_t* handle, struct sockaddr* name, int* namelen) {
  return UV_ENOSYS;
}

int uv_tcp_init(uv_loop_t*, uv_tcp_t* handle) {
  return UV_ENOSYS;
}

int uv_tcp_init_ex(uv_loop_t*, uv_tcp_t* handle, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_tcp_keepalive_ex(uv_tcp_t* handle, int on, unsigned int idle, unsigned int intvl, unsigned int cnt) {
  return UV_ENOSYS;
}

int uv_tcp_nodelay(uv_tcp_t* handle, int enable) {
  return UV_ENOSYS;
}

int uv_tcp_open(uv_tcp_t* handle, uv_os_sock_t sock) {
  return UV_ENOSYS;
}

int uv_tcp_simultaneous_accepts(uv_tcp_t* handle, int enable) {
  return UV_ENOSYS;
}

int uv_thread_create_ex(uv_thread_t* tid, const uv_thread_options_t* params, uv_thread_cb entry, void* arg) {
  return UV_ENOSYS;
}

int uv_thread_detach(uv_thread_t* tid) {
  return UV_ENOSYS;
}

int uv_thread_equal(const uv_thread_t* t1, const uv_thread_t* t2) {
  return *t1 == *t2;
}

int uv_thread_getaffinity(uv_thread_t* tid, char* cpumask, size_t mask_size) {
  return UV_ENOSYS;
}

int uv_thread_getcpu(void) {
  return UV_ENOSYS;
}

int uv_thread_getname(uv_thread_t* tid, char* name, size_t size) {
  return UV_ENOSYS;
}

int uv_thread_getpriority(uv_thread_t tid, int* priority) {
  return UV_ENOSYS;
}

int uv_thread_join(uv_thread_t *tid) {
  return UV_ENOSYS;
}

uv_thread_t uv_thread_self(void) {
  return 0;
}

int uv_thread_setaffinity(uv_thread_t* tid, char* cpumask, char* oldmask, size_t mask_size) {
  return UV_ENOSYS;
}

int uv_thread_setname(const char* name) {
  return UV_ENOSYS;
}

int uv_thread_setpriority(uv_thread_t tid, int priority) {
  return UV_ENOSYS;
}

int uv_tty_get_vterm_state(uv_tty_vtermstate_t* state) {
  return UV_ENOSYS;
}

void uv_tty_set_vterm_state(uv_tty_vtermstate_t state) {
}

int uv_udp_bind(uv_udp_t* handle, const struct sockaddr* addr, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_udp_connect(uv_udp_t* handle, const struct sockaddr* addr) {
  return UV_ENOSYS;
}

int uv_udp_getpeername(const uv_udp_t* handle, struct sockaddr* name, int* namelen) {
  return UV_ENOSYS;
}

int uv_udp_getsockname(const uv_udp_t* handle, struct sockaddr* name, int* namelen) {
  return UV_ENOSYS;
}

int uv_udp_init_ex(uv_loop_t*, uv_udp_t* handle, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_udp_open_ex(uv_udp_t* handle, uv_os_sock_t sock, unsigned int flags) {
  return UV_ENOSYS;
}

int uv_udp_recv_start(uv_udp_t* handle, uv_alloc_cb alloc_cb, uv_udp_recv_cb recv_cb) {
  return UV_ENOSYS;
}

int uv_udp_recv_stop(uv_udp_t* handle) {
  return UV_ENOSYS;
}

int uv_udp_send(uv_udp_send_t* req, uv_udp_t* handle, const uv_buf_t bufs[], unsigned int nbufs, const struct sockaddr* addr, uv_udp_send_cb send_cb) {
  return UV_ENOSYS;
}

int uv_udp_set_broadcast(uv_udp_t* handle, int on) {
  return UV_ENOSYS;
}

int uv_udp_set_membership(uv_udp_t* handle, const char* multicast_addr, const char* interface_addr, uv_membership membership) {
  return UV_ENOSYS;
}

int uv_udp_set_multicast_interface(uv_udp_t* handle, const char* interface_addr) {
  return UV_ENOSYS;
}

int uv_udp_set_multicast_loop(uv_udp_t* handle, int on) {
  return UV_ENOSYS;
}

int uv_udp_set_multicast_ttl(uv_udp_t* handle, int ttl) {
  return UV_ENOSYS;
}

int uv_udp_set_source_membership(uv_udp_t* handle, const char* multicast_addr, const char* interface_addr, const char* source_addr, uv_membership membership) {
  return UV_ENOSYS;
}

int uv_udp_set_ttl(uv_udp_t* handle, int ttl) {
  return UV_ENOSYS;
}

int uv_udp_try_send(uv_udp_t* handle, const uv_buf_t bufs[], unsigned int nbufs, const struct sockaddr* addr) {
  return UV_ENOSYS;
}

int uv_udp_try_send2(uv_udp_t* handle, unsigned int count, uv_buf_t* bufs[/*count*/], unsigned int nbufs[/*count*/], struct sockaddr* addrs[/*count*/], unsigned int flags) {
  return UV_ENOSYS;
}

int uv_udp_using_recvmmsg(const uv_udp_t* handle) {
  return UV_ENOSYS;
}

int uv_uptime(double* uptime) {
  return UV_ENOSYS;
}

size_t uv_utf16_length_as_wtf8(const uint16_t* utf16, ssize_t utf16_len) {
  return 0;
}

int uv_utf16_to_wtf8(const uint16_t* utf16, ssize_t utf16_len, char** wtf8_ptr, size_t* wtf8_len_ptr) {
  return UV_ENOSYS;
}

ssize_t uv_wtf8_length_as_utf16(const char* wtf8) {
  return 0;
}

void uv_wtf8_to_utf16(const char* wtf8, uint16_t* utf16, size_t utf16_len) {
}
int uv_random(uv_loop_t* loop, uv_random_t* req, void* buf, size_t buflen,
              unsigned int flags, uv_random_cb cb) {
  return UV_ENOSYS;
}

/* dynamic library loading: no dlopen on WASI (nvim uses this only for
 * `:lua require` of native .so modules, which can't exist in a wasm bundle) */
int uv_dlopen(const char* filename, uv_lib_t* lib) {
  return -1;
}

void uv_dlclose(uv_lib_t* lib) {
}

int uv_dlsym(uv_lib_t* lib, const char* name, void** ptr) {
  return -1;
}

const char* uv_dlerror(const uv_lib_t* lib) {
  return "dynamic loading is not supported on wasm32-wasi";
}

int uv_mutex_init_recursive(uv_mutex_t* handle) {
  return 0;
}
