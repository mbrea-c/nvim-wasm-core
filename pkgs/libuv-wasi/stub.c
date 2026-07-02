/* libuv public API, reimplemented for wasm32-wasi.
 *
 * WASI has no sockets, no subprocesses, no TTY/termios, no signals and no
 * threads, so libuv's real unix backend (core.c/loop.c/posix-poll.c/signal.c/
 * stream.c/…) cannot be compiled here. Instead this single translation unit
 * provides libuv's *public* surface on top of what WASI actually offers:
 *
 *   - a small userspace event loop: timers, idle/prepare/check, async, close
 *     callbacks, with a usleep() until the next timer when otherwise idle;
 *   - fd-backed streams (uv_pipe/uv_tty): reads driven by poll(2) from the
 *     loop's wait phase, writes synchronous with deferred callbacks;
 *   - real filesystem operations, backed by WASI's POSIX syscalls;
 *   - no-op synchronisation primitives (single-threaded), and ENOSYS for the
 *     facilities WASI fundamentally lacks (added on demand as Neovim links).
 *
 * Handles are tracked in a side registry keyed by handle pointer, so we never
 * depend on libuv's private struct field layout.
 *
 * This is an independent implementation written against libuv's public headers;
 * no upstream libuv backend source is used.
 */

#include "uv.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

#define UV__STR(x) #x
#define UV__XSTR(x) UV__STR(x)
#define UV__VERSION_STRING                                                     \
  UV__XSTR(UV_VERSION_MAJOR)                                                   \
  "." UV__XSTR(UV_VERSION_MINOR) "." UV__XSTR(UV_VERSION_PATCH)                \
      UV_VERSION_SUFFIX

/* ------------------------------------------------------------------ time --- */

static uint64_t uv__hrtime_ns(void) {
  struct timespec ts;
  if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0)
    return 0;
  return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

uint64_t uv_hrtime(void) {
  return uv__hrtime_ns();
}

void uv_sleep(unsigned int msec) {
  usleep((useconds_t)msec * 1000);
}

int uv_gettimeofday(uv_timeval64_t* tv) {
  struct timeval now;
  if (tv == NULL)
    return UV_EINVAL;
  if (gettimeofday(&now, NULL) != 0)
    return -errno;
  tv->tv_sec = (int64_t)now.tv_sec;
  tv->tv_usec = (int32_t)now.tv_usec;
  return 0;
}

/* -------------------------------------------------------------- registry --- */

#define UV__MAX_HANDLES 1024

typedef struct {
  void* handle;
  uv_loop_t* loop;
  uv_handle_type type;
  int active;   /* started, keeps loop alive */
  int ref;      /* uv_ref/uv_unref; only ref'd active handles keep loop alive */
  int closing;  /* uv_close requested, close_cb pending */
  uv_close_cb close_cb;
  void (*cb)(void*);     /* timer/idle/prepare/check/async user callback */
  uint64_t due_ns;       /* timer: next fire time */
  uint64_t repeat_ns;    /* timer: 0 == one-shot */
  volatile int async_pending;
  int fd;                /* stream (pipe/tty): backing fd, -1 when unset */
  int reading;           /* stream: uv_read_start active */
  uv_alloc_cb alloc_cb;  /* stream: read buffer allocator */
  uv_read_cb read_cb;    /* stream: read completion */
} uv__entry;

static uv__entry uv__entries[UV__MAX_HANDLES];

static uv__entry* uv__find(const void* handle) {
  for (int i = 0; i < UV__MAX_HANDLES; i++)
    if (uv__entries[i].handle == handle)
      return &uv__entries[i];
  return NULL;
}

static uv__entry* uv__register(void* handle, uv_loop_t* loop, uv_handle_type type) {
  uv__entry* e = uv__find(handle);
  if (e != NULL)
    return e;
  for (int i = 0; i < UV__MAX_HANDLES; i++) {
    if (uv__entries[i].handle == NULL) {
      e = &uv__entries[i];
      memset(e, 0, sizeof(*e));
      e->handle = handle;
      e->loop = loop;
      e->type = type;
      e->ref = 1;
      e->fd = -1;
      return e;
    }
  }
  return NULL;
}

static void uv__handle_init(uv_handle_t* handle, uv_loop_t* loop,
                            uv_handle_type type) {
  handle->loop = loop;
  handle->type = type;
  handle->data = NULL;
  handle->close_cb = NULL;
  uv__register(handle, loop, type);
}

/* ------------------------------------------------------------------ loop --- */

static uv_loop_t uv__default_loop;
static int uv__default_loop_init;

int uv_loop_init(uv_loop_t* loop) {
  memset(loop, 0, sizeof(*loop));
  return 0;
}

int uv_loop_close(uv_loop_t* loop) {
  for (int i = 0; i < UV__MAX_HANDLES; i++)
    if (uv__entries[i].handle != NULL && uv__entries[i].loop == loop)
      return UV_EBUSY;
  return 0;
}

uv_loop_t* uv_default_loop(void) {
  if (!uv__default_loop_init) {
    uv_loop_init(&uv__default_loop);
    uv__default_loop_init = 1;
  }
  return &uv__default_loop;
}

int uv_loop_configure(uv_loop_t* loop, uv_loop_option option, ...) {
  (void)loop;
  (void)option;
  return 0;
}

int uv_loop_fork(uv_loop_t* loop) {
  (void)loop;
  return 0;
}

size_t uv_loop_size(void) {
  return sizeof(uv_loop_t);
}

void* uv_loop_get_data(const uv_loop_t* loop) {
  return loop->data;
}

void uv_loop_set_data(uv_loop_t* loop, void* data) {
  loop->data = data;
}

void uv_update_time(uv_loop_t* loop) {
  (void)loop;
}

uint64_t uv_now(const uv_loop_t* loop) {
  (void)loop;
  return uv__hrtime_ns() / 1000000ull;
}

int uv_backend_fd(const uv_loop_t* loop) {
  (void)loop;
  return -1;
}

int uv_backend_timeout(const uv_loop_t* loop) {
  (void)loop;
  return 0;
}

static int uv__loop_alive(const uv_loop_t* loop) {
  for (int i = 0; i < UV__MAX_HANDLES; i++) {
    uv__entry* e = &uv__entries[i];
    if (e->handle != NULL && e->loop == loop && e->active && e->ref &&
        !e->closing)
      return 1;
  }
  return 0;
}

int uv_loop_alive(const uv_loop_t* loop) {
  return uv__loop_alive(loop);
}

/* stream machinery, defined below */
static int uv__run_done(void);
static int uv__poll_streams(uv_loop_t* loop, int timeout_ms);

static void uv__run_closing(uv_loop_t* loop) {
  for (int i = 0; i < UV__MAX_HANDLES; i++) {
    uv__entry* e = &uv__entries[i];
    if (e->handle != NULL && e->loop == loop && e->closing) {
      void* handle = e->handle;
      uv_close_cb cb = e->close_cb;
      e->handle = NULL; /* free the slot */
      if (cb != NULL)
        cb((uv_handle_t*)handle);
    }
  }
}

int uv_run(uv_loop_t* loop, uv_run_mode mode) {
  loop->stop_flag = 0;

  for (;;) {
    if (loop->stop_flag)
      break;

    uint64_t now = uv__hrtime_ns();
    uint64_t next_due = (uint64_t)-1;
    int did_work = 0;

    /* timers */
    for (int i = 0; i < UV__MAX_HANDLES; i++) {
      uv__entry* e = &uv__entries[i];
      if (e->handle == NULL || e->loop != loop || e->type != UV_TIMER ||
          !e->active || e->closing)
        continue;
      if (e->due_ns <= now) {
        if (e->repeat_ns != 0)
          e->due_ns = now + e->repeat_ns;
        else
          e->active = 0;
        if (e->cb != NULL)
          e->cb(e->handle);
        did_work = 1;
      } else if (e->due_ns < next_due) {
        next_due = e->due_ns;
      }
    }

    /* idle / prepare / check: fire every iteration while active */
    for (int i = 0; i < UV__MAX_HANDLES; i++) {
      uv__entry* e = &uv__entries[i];
      if (e->handle == NULL || e->loop != loop || e->closing || !e->active)
        continue;
      if (e->type == UV_IDLE || e->type == UV_PREPARE || e->type == UV_CHECK) {
        if (e->cb != NULL)
          e->cb(e->handle);
        did_work = 1;
      }
    }

    /* async: fire on a pending send */
    for (int i = 0; i < UV__MAX_HANDLES; i++) {
      uv__entry* e = &uv__entries[i];
      if (e->handle == NULL || e->loop != loop || e->type != UV_ASYNC ||
          e->closing)
        continue;
      if (e->async_pending) {
        e->async_pending = 0;
        if (e->cb != NULL)
          e->cb(e->handle);
        did_work = 1;
      }
    }

    /* deferred stream completions (uv_write/uv_shutdown callbacks) */
    if (uv__run_done())
      did_work = 1;

    /* stream reads: non-blocking sweep over reading fds */
    if (uv__poll_streams(loop, 0) > 0)
      did_work = 1;

    uv__run_closing(loop);

    if (mode == UV_RUN_NOWAIT)
      break;
    if (!uv__loop_alive(loop))
      break;
    if (mode == UV_RUN_ONCE && did_work)
      break;

    if (!did_work) {
      int timeout_ms = -1;
      if (next_due != (uint64_t)-1) {
        uint64_t t = uv__hrtime_ns();
        timeout_ms = next_due > t ? (int)((next_due - t + 999999) / 1000000ull)
                                  : 0;
      }
      /* Block in poll() when streams are being read (the browser host turns
       * this into an awaited Promise via JSPI); otherwise sleep until the
       * next timer, or briefly if only async handles keep the loop alive. */
      int polled = uv__poll_streams(loop, timeout_ms);
      if (polled < 0) { /* no pollable streams */
        if (timeout_ms >= 0)
          usleep((useconds_t)timeout_ms * 1000);
        else
          usleep(1000);
      } else if (polled > 0) {
        uv__run_closing(loop);
        if (mode == UV_RUN_ONCE)
          break; /* reads queued events; hand control back to the caller */
      }
    }
  }

  return uv__loop_alive(loop) ? 1 : 0;
}

void uv_stop(uv_loop_t* loop) {
  loop->stop_flag = 1;
}

void uv_walk(uv_loop_t* loop, uv_walk_cb walk_cb, void* arg) {
  if (walk_cb == NULL)
    return;
  for (int i = 0; i < UV__MAX_HANDLES; i++) {
    uv__entry* e = &uv__entries[i];
    if (e->handle != NULL && e->loop == loop && !e->closing)
      walk_cb((uv_handle_t*)e->handle, arg);
  }
}

/* ---------------------------------------------------------------- handle --- */

void uv_close(uv_handle_t* handle, uv_close_cb close_cb) {
  uv__entry* e = uv__find(handle);
  if (e == NULL) {
    if (close_cb != NULL)
      close_cb(handle);
    return;
  }
  e->active = 0;
  e->closing = 1;
  e->close_cb = close_cb;
  handle->close_cb = close_cb;
}

int uv_is_active(const uv_handle_t* handle) {
  uv__entry* e = uv__find(handle);
  return e != NULL && e->active && !e->closing;
}

int uv_is_closing(const uv_handle_t* handle) {
  uv__entry* e = uv__find(handle);
  return e != NULL && e->closing;
}

void uv_ref(uv_handle_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e != NULL)
    e->ref = 1;
}

void uv_unref(uv_handle_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e != NULL)
    e->ref = 0;
}

int uv_has_ref(const uv_handle_t* handle) {
  uv__entry* e = uv__find(handle);
  return e != NULL && e->ref;
}

size_t uv_handle_size(uv_handle_type type) {
  (void)type;
  return sizeof(union uv_any_handle);
}

uv_handle_type uv_handle_get_type(const uv_handle_t* handle) {
  return handle->type;
}

void* uv_handle_get_data(const uv_handle_t* handle) {
  return handle->data;
}

void uv_handle_set_data(uv_handle_t* handle, void* data) {
  handle->data = data;
}

uv_loop_t* uv_handle_get_loop(const uv_handle_t* handle) {
  return handle->loop;
}

int uv_fileno(const uv_handle_t* handle, uv_os_fd_t* fd) {
  uv__entry* e = uv__find(handle);
  if (e == NULL || e->fd < 0)
    return UV_EBADF;
  *fd = e->fd;
  return 0;
}

int uv_send_buffer_size(uv_handle_t* handle, int* value) {
  (void)handle;
  (void)value;
  return UV_ENOSYS;
}

int uv_recv_buffer_size(uv_handle_t* handle, int* value) {
  (void)handle;
  (void)value;
  return UV_ENOSYS;
}

/* ------------------------------------------------------------------- req --- */

size_t uv_req_size(uv_req_type type) {
  (void)type;
  return sizeof(union uv_any_req);
}

void* uv_req_get_data(const uv_req_t* req) {
  return req->data;
}

void uv_req_set_data(uv_req_t* req, void* data) {
  req->data = data;
}

uv_req_type uv_req_get_type(const uv_req_t* req) {
  return req->type;
}

int uv_cancel(uv_req_t* req) {
  (void)req;
  return UV_ENOSYS;
}

/* ----------------------------------------------------------------- timer --- */

int uv_timer_init(uv_loop_t* loop, uv_timer_t* handle) {
  uv__handle_init((uv_handle_t*)handle, loop, UV_TIMER);
  return 0;
}

int uv_timer_start(uv_timer_t* handle, uv_timer_cb cb, uint64_t timeout,
                   uint64_t repeat) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->cb = (void (*)(void*))cb;
  e->repeat_ns = repeat * 1000000ull;
  e->due_ns = uv__hrtime_ns() + timeout * 1000000ull;
  e->active = 1;
  e->closing = 0;
  return 0;
}

int uv_timer_stop(uv_timer_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->active = 0;
  return 0;
}

int uv_timer_again(uv_timer_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  if (e->repeat_ns == 0)
    return UV_EINVAL;
  e->due_ns = uv__hrtime_ns() + e->repeat_ns;
  e->active = 1;
  return 0;
}

void uv_timer_set_repeat(uv_timer_t* handle, uint64_t repeat) {
  uv__entry* e = uv__find(handle);
  if (e != NULL)
    e->repeat_ns = repeat * 1000000ull;
}

uint64_t uv_timer_get_repeat(const uv_timer_t* handle) {
  uv__entry* e = uv__find(handle);
  return e != NULL ? e->repeat_ns / 1000000ull : 0;
}

uint64_t uv_timer_get_due_in(const uv_timer_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL || !e->active)
    return 0;
  uint64_t now = uv__hrtime_ns();
  return e->due_ns > now ? (e->due_ns - now) / 1000000ull : 0;
}

/* --------------------------------------------------- idle/prepare/check --- */

int uv_idle_init(uv_loop_t* loop, uv_idle_t* handle) {
  uv__handle_init((uv_handle_t*)handle, loop, UV_IDLE);
  return 0;
}

int uv_idle_start(uv_idle_t* handle, uv_idle_cb cb) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->cb = (void (*)(void*))cb;
  e->active = 1;
  e->closing = 0;
  return 0;
}

int uv_idle_stop(uv_idle_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->active = 0;
  return 0;
}

int uv_prepare_init(uv_loop_t* loop, uv_prepare_t* handle) {
  uv__handle_init((uv_handle_t*)handle, loop, UV_PREPARE);
  return 0;
}

int uv_prepare_start(uv_prepare_t* handle, uv_prepare_cb cb) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->cb = (void (*)(void*))cb;
  e->active = 1;
  e->closing = 0;
  return 0;
}

int uv_prepare_stop(uv_prepare_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->active = 0;
  return 0;
}

int uv_check_init(uv_loop_t* loop, uv_check_t* handle) {
  uv__handle_init((uv_handle_t*)handle, loop, UV_CHECK);
  return 0;
}

int uv_check_start(uv_check_t* handle, uv_check_cb cb) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->cb = (void (*)(void*))cb;
  e->active = 1;
  e->closing = 0;
  return 0;
}

int uv_check_stop(uv_check_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->active = 0;
  return 0;
}

/* ----------------------------------------------------------------- async --- */

int uv_async_init(uv_loop_t* loop, uv_async_t* handle, uv_async_cb async_cb) {
  uv__handle_init((uv_handle_t*)handle, loop, UV_ASYNC);
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->cb = (void (*)(void*))async_cb;
  e->active = 1; /* async handles keep the loop alive */
  return 0;
}

int uv_async_send(uv_async_t* handle) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->async_pending = 1;
  return 0;
}

/* ---------------------------------------------------------------- stream --- */
/* Pipes and TTYs are both plain WASI file descriptors here: reads are driven
 * by poll(2) (wasi-libc maps it to poll_oneoff, which the browser host
 * implements as a JSPI-suspending import), writes complete synchronously but
 * report through their callback on the next loop iteration, matching libuv's
 * async contract. */

typedef struct uv__done {
  struct uv__done* next;
  void (*fn)(void* req, int status); /* uv_write_cb / uv_shutdown_cb shape */
  void* req;
  int status;
} uv__done;

static uv__done* uv__done_head;
static uv__done* uv__done_tail;

static void uv__defer_done(void (*fn)(void*, int), void* req, int status) {
  uv__done* d = malloc(sizeof(*d));
  if (d == NULL) {
    fn(req, status); /* degrade to a synchronous callback */
    return;
  }
  d->next = NULL;
  d->fn = fn;
  d->req = req;
  d->status = status;
  if (uv__done_tail != NULL)
    uv__done_tail->next = d;
  else
    uv__done_head = d;
  uv__done_tail = d;
}

static int uv__run_done(void) {
  int did = 0;
  while (uv__done_head != NULL) {
    uv__done* d = uv__done_head;
    uv__done_head = d->next;
    if (uv__done_head == NULL)
      uv__done_tail = NULL;
    d->fn(d->req, d->status);
    free(d);
    did = 1;
  }
  return did;
}

static uv__entry* uv__stream_entry(const uv_stream_t* handle) {
  uv__entry* e = uv__find(handle);
  return (e != NULL && e->fd >= 0) ? e : NULL;
}

#define UV__MAX_POLL 16

/* Poll every reading stream on `loop`; on readable fds run one
 * alloc_cb/read()/read_cb cycle. timeout_ms == -1 blocks until input. */
static int uv__poll_streams(uv_loop_t* loop, int timeout_ms) {
  struct pollfd pfds[UV__MAX_POLL];
  uv__entry* ents[UV__MAX_POLL];
  int n = 0;

  for (int i = 0; i < UV__MAX_HANDLES && n < UV__MAX_POLL; i++) {
    uv__entry* e = &uv__entries[i];
    if (e->handle != NULL && e->loop == loop && e->reading && !e->closing &&
        e->fd >= 0) {
      pfds[n].fd = e->fd;
      pfds[n].events = POLLIN;
      pfds[n].revents = 0;
      ents[n] = e;
      n++;
    }
  }

  if (n == 0)
    return -1; /* nothing to poll; caller decides how to wait */

  if (poll(pfds, (nfds_t)n, timeout_ms) <= 0)
    return 0;

  int did = 0;
  for (int i = 0; i < n; i++) {
    uv__entry* e = ents[i];
    if (!(pfds[i].revents & (POLLIN | POLLHUP | POLLERR)))
      continue;
    if (!e->reading || e->closing || e->handle == NULL)
      continue; /* an earlier callback may have stopped/closed it */
    uv_buf_t buf = uv_buf_init(NULL, 0);
    e->alloc_cb((uv_handle_t*)e->handle, 65536, &buf);
    did = 1;
    if (buf.base == NULL || buf.len == 0) {
      e->read_cb((uv_stream_t*)e->handle, UV_ENOBUFS, &buf);
      continue;
    }
    ssize_t r = read(e->fd, buf.base, buf.len);
    if (r > 0)
      e->read_cb((uv_stream_t*)e->handle, r, &buf);
    else if (r == 0)
      e->read_cb((uv_stream_t*)e->handle, UV_EOF, &buf);
    else if (errno != EAGAIN && errno != EINTR)
      e->read_cb((uv_stream_t*)e->handle, -errno, &buf);
    else
      e->read_cb((uv_stream_t*)e->handle, 0, &buf);
  }
  return did;
}

int uv_pipe_init(uv_loop_t* loop, uv_pipe_t* handle, int ipc) {
  (void)ipc;
  uv__handle_init((uv_handle_t*)handle, loop, UV_NAMED_PIPE);
  return 0;
}

int uv_pipe_open(uv_pipe_t* handle, uv_file file) {
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->fd = file;
  return 0;
}

int uv_tty_init(uv_loop_t* loop, uv_tty_t* handle, uv_file fd, int readable) {
  (void)readable;
  uv__handle_init((uv_handle_t*)handle, loop, UV_TTY);
  uv__entry* e = uv__find(handle);
  if (e == NULL)
    return UV_EINVAL;
  e->fd = fd;
  return 0;
}

int uv_tty_set_mode(uv_tty_t* handle, uv_tty_mode_t mode) {
  /* No termios on WASI; the host-side terminal (if any) is always raw. */
  (void)handle;
  (void)mode;
  return 0;
}

int uv_tty_reset_mode(void) {
  return 0;
}

int uv_tty_get_winsize(uv_tty_t* handle, int* width, int* height) {
  (void)handle;
  const char* cols = getenv("COLUMNS");
  const char* lines = getenv("LINES");
  *width = (cols != NULL && atoi(cols) > 0) ? atoi(cols) : 80;
  *height = (lines != NULL && atoi(lines) > 0) ? atoi(lines) : 24;
  return 0;
}

uv_handle_type uv_guess_handle(uv_file file) {
  struct stat st;
  if (file < 0 || fstat(file, &st) != 0)
    return UV_UNKNOWN_HANDLE;
  if (S_ISREG(st.st_mode) || S_ISDIR(st.st_mode))
    return UV_FILE;
  if (S_ISCHR(st.st_mode))
    return UV_TTY;
  return UV_NAMED_PIPE; /* FIFOs, sockets, and anything WASI leaves untyped */
}

int uv_read_start(uv_stream_t* stream, uv_alloc_cb alloc_cb,
                  uv_read_cb read_cb) {
  uv__entry* e = uv__stream_entry(stream);
  if (e == NULL)
    return UV_EBADF;
  e->alloc_cb = alloc_cb;
  e->read_cb = read_cb;
  e->reading = 1;
  e->active = 1;
  return 0;
}

int uv_read_stop(uv_stream_t* stream) {
  uv__entry* e = uv__find(stream);
  if (e == NULL)
    return 0;
  e->reading = 0;
  e->active = 0;
  return 0;
}

static int uv__write_all(int fd, const uv_buf_t bufs[], unsigned int nbufs) {
  for (unsigned int i = 0; i < nbufs; i++) {
    size_t off = 0;
    while (off < bufs[i].len) {
      ssize_t r = write(fd, bufs[i].base + off, bufs[i].len - off);
      if (r < 0) {
        if (errno == EINTR)
          continue;
        return -errno;
      }
      off += (size_t)r;
    }
  }
  return 0;
}

int uv_write(uv_write_t* req, uv_stream_t* handle, const uv_buf_t bufs[],
             unsigned int nbufs, uv_write_cb cb) {
  uv__entry* e = uv__stream_entry(handle);
  if (e == NULL)
    return UV_EBADF;
  int status = uv__write_all(e->fd, bufs, nbufs);
  if (req != NULL) {
    req->handle = handle;
    req->type = UV_WRITE;
  }
  if (cb != NULL)
    uv__defer_done((void (*)(void*, int))cb, req, status);
  return 0;
}

int uv_write2(uv_write_t* req, uv_stream_t* handle, const uv_buf_t bufs[],
              unsigned int nbufs, uv_stream_t* send_handle, uv_write_cb cb) {
  if (send_handle != NULL)
    return UV_ENOSYS; /* fd passing needs an IPC pipe; WASI has neither */
  return uv_write(req, handle, bufs, nbufs, cb);
}

int uv_try_write(uv_stream_t* handle, const uv_buf_t bufs[],
                 unsigned int nbufs) {
  uv__entry* e = uv__stream_entry(handle);
  if (e == NULL)
    return UV_EBADF;
  int status = uv__write_all(e->fd, bufs, nbufs);
  if (status != 0)
    return status;
  int total = 0;
  for (unsigned int i = 0; i < nbufs; i++)
    total += (int)bufs[i].len;
  return total;
}

int uv_try_write2(uv_stream_t* handle, const uv_buf_t bufs[],
                  unsigned int nbufs, uv_stream_t* send_handle) {
  if (send_handle != NULL)
    return UV_ENOSYS;
  return uv_try_write(handle, bufs, nbufs);
}

int uv_shutdown(uv_shutdown_t* req, uv_stream_t* handle, uv_shutdown_cb cb) {
  if (uv__stream_entry(handle) == NULL)
    return UV_EBADF;
  if (req != NULL)
    req->handle = handle;
  if (cb != NULL)
    uv__defer_done((void (*)(void*, int))cb, req, 0);
  return 0;
}

int uv_is_readable(const uv_stream_t* handle) {
  return uv__stream_entry(handle) != NULL;
}

int uv_is_writable(const uv_stream_t* handle) {
  return uv__stream_entry(handle) != NULL;
}

size_t uv_stream_get_write_queue_size(const uv_stream_t* stream) {
  (void)stream; /* writes complete synchronously; nothing ever queues */
  return 0;
}

int uv_stream_set_blocking(uv_stream_t* handle, int blocking) {
  (void)handle;
  (void)blocking; /* WASI fds are always blocking */
  return 0;
}

/* -------------------------------------------------------------------- buf --- */

uv_buf_t uv_buf_init(char* base, unsigned int len) {
  uv_buf_t buf;
  buf.base = base;
  buf.len = len;
  return buf;
}

/* --------------------------------------------------------------- version --- */

unsigned int uv_version(void) {
  return UV_VERSION_HEX;
}

const char* uv_version_string(void) {
  return UV__VERSION_STRING;
}

/* ----------------------------------------------------------------- error --- */

const char* uv_strerror(int err) {
  return uv_strerror_r(err, NULL, 0);
}

char* uv_strerror_r(int err, char* buf, size_t buflen) {
  const char* msg;
  switch (err) {
    case 0:           msg = "success"; break;
    case UV_ENOSYS:   msg = "function not implemented"; break;
    case UV_EINVAL:   msg = "invalid argument"; break;
    case UV_ENOENT:   msg = "no such file or directory"; break;
    case UV_EBADF:    msg = "bad file descriptor"; break;
    case UV_EBUSY:    msg = "resource busy or locked"; break;
    case UV_EACCES:   msg = "permission denied"; break;
    case UV_EEXIST:   msg = "file already exists"; break;
    default:          msg = "unknown error"; break;
  }
  if (buf != NULL && buflen > 0) {
    strncpy(buf, msg, buflen - 1);
    buf[buflen - 1] = '\0';
    return buf;
  }
  return (char*)msg;
}

const char* uv_err_name(int err) {
  return uv_err_name_r(err, NULL, 0);
}

char* uv_err_name_r(int err, char* buf, size_t buflen) {
  const char* name;
  switch (err) {
    case UV_ENOSYS: name = "ENOSYS"; break;
    case UV_EINVAL: name = "EINVAL"; break;
    case UV_ENOENT: name = "ENOENT"; break;
    case UV_EBADF:  name = "EBADF"; break;
    case UV_EBUSY:  name = "EBUSY"; break;
    case UV_EACCES: name = "EACCES"; break;
    case UV_EEXIST: name = "EEXIST"; break;
    default:        name = "UNKNOWN"; break;
  }
  if (buf != NULL && buflen > 0) {
    strncpy(buf, name, buflen - 1);
    buf[buflen - 1] = '\0';
    return buf;
  }
  return (char*)name;
}

int uv_translate_sys_error(int sys_errno) {
  if (sys_errno <= 0)
    return sys_errno;
  return -sys_errno;
}

/* -------------------------------------------------------------------- fs --- */

static void fs__reset(uv_fs_t* req, uv_loop_t* loop, uv_fs_type type,
                      const char* path, uv_fs_cb cb) {
  if (req == NULL)
    return;
  req->loop = loop;
  req->fs_type = type;
  req->cb = cb;
  req->path = path;
  req->result = 0;
  req->ptr = NULL;
  req->flags = 0;
}

static int fs__finish(uv_fs_t* req, ssize_t rc) {
  req->result = (rc < 0) ? -errno : rc;
  if (req->cb != NULL) {
    req->cb(req);
    return 0;
  }
  return (int)req->result;
}

static void fs__copy_stat(uv_stat_t* dst, const struct stat* src) {
  memset(dst, 0, sizeof(*dst));
  dst->st_dev = src->st_dev;
  dst->st_mode = src->st_mode;
  dst->st_nlink = src->st_nlink;
  dst->st_uid = src->st_uid;
  dst->st_gid = src->st_gid;
  dst->st_rdev = src->st_rdev;
  dst->st_ino = src->st_ino;
  dst->st_size = src->st_size;
  dst->st_blksize = src->st_blksize;
  dst->st_blocks = src->st_blocks;
  dst->st_atim.tv_sec = src->st_atim.tv_sec;
  dst->st_atim.tv_nsec = src->st_atim.tv_nsec;
  dst->st_mtim.tv_sec = src->st_mtim.tv_sec;
  dst->st_mtim.tv_nsec = src->st_mtim.tv_nsec;
  dst->st_ctim.tv_sec = src->st_ctim.tv_sec;
  dst->st_ctim.tv_nsec = src->st_ctim.tv_nsec;
}

/* Directory listing. scandir reads the whole directory eagerly into a state
 * block riding in req->ptr (freed by uv_fs_req_cleanup, matching libuv's
 * contract that entry names stay valid until cleanup). */
typedef struct {
  uv_dirent_t* ents;
  int n;
  int next;
} uv__scandir_state;

static uv_dirent_type_t fs__dirent_type(unsigned char d_type) {
  switch (d_type) {
    case DT_REG: return UV_DIRENT_FILE;
    case DT_DIR: return UV_DIRENT_DIR;
    case DT_LNK: return UV_DIRENT_LINK;
    case DT_FIFO: return UV_DIRENT_FIFO;
    case DT_CHR: return UV_DIRENT_CHAR;
    case DT_BLK: return UV_DIRENT_BLOCK;
    default: return UV_DIRENT_UNKNOWN;
  }
}

int uv_fs_scandir(uv_loop_t* loop, uv_fs_t* req, const char* path, int flags,
                  uv_fs_cb cb) {
  (void)flags;
  fs__reset(req, loop, UV_FS_SCANDIR, path, cb);
  DIR* d = opendir(path);
  if (d == NULL)
    return fs__finish(req, -1);
  uv__scandir_state* st = calloc(1, sizeof(*st));
  if (st == NULL) {
    closedir(d);
    errno = ENOMEM;
    return fs__finish(req, -1);
  }
  int cap = 0;
  struct dirent* de;
  while ((de = readdir(d)) != NULL) {
    if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0)
      continue;
    if (st->n == cap) {
      cap = cap == 0 ? 16 : cap * 2;
      uv_dirent_t* grown = realloc(st->ents, cap * sizeof(*grown));
      if (grown == NULL)
        break;
      st->ents = grown;
    }
    char* name = strdup(de->d_name);
    if (name == NULL)
      break;
    st->ents[st->n].name = name;
    st->ents[st->n].type = fs__dirent_type(de->d_type);
    st->n++;
  }
  closedir(d);
  req->ptr = st;
  return fs__finish(req, st->n);
}

int uv_fs_scandir_next(uv_fs_t* req, uv_dirent_t* ent) {
  uv__scandir_state* st = req->ptr;
  if (st == NULL || st->next >= st->n)
    return UV_EOF;
  *ent = st->ents[st->next++];
  return 0;
}

int uv_fs_opendir(uv_loop_t* loop, uv_fs_t* req, const char* path,
                  uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_OPENDIR, path, cb);
  DIR* d = opendir(path);
  if (d == NULL)
    return fs__finish(req, -1);
  uv_dir_t* dir = calloc(1, sizeof(*dir));
  if (dir == NULL) {
    closedir(d);
    errno = ENOMEM;
    return fs__finish(req, -1);
  }
  dir->dir = d;
  req->ptr = dir;
  return fs__finish(req, 0);
}

/* Caller provides dir->dirents/dir->nentries; names are strdup'd and freed by
 * uv_fs_req_cleanup (via req->ptr = dir, count in req->result). */
int uv_fs_readdir(uv_loop_t* loop, uv_fs_t* req, uv_dir_t* dir, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_READDIR, NULL, cb);
  if (dir == NULL || dir->dir == NULL || dir->dirents == NULL) {
    errno = EINVAL;
    return fs__finish(req, -1);
  }
  size_t n = 0;
  struct dirent* de;
  while (n < dir->nentries && (de = readdir(dir->dir)) != NULL) {
    if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0)
      continue;
    char* name = strdup(de->d_name);
    if (name == NULL)
      break;
    dir->dirents[n].name = name;
    dir->dirents[n].type = fs__dirent_type(de->d_type);
    n++;
  }
  req->ptr = dir;
  return fs__finish(req, (ssize_t)n);
}

int uv_fs_closedir(uv_loop_t* loop, uv_fs_t* req, uv_dir_t* dir, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_CLOSEDIR, NULL, cb);
  if (dir == NULL)
    return fs__finish(req, 0);
  if (dir->dir != NULL)
    closedir(dir->dir);
  free(dir);
  return fs__finish(req, 0);
}

void uv_fs_req_cleanup(uv_fs_t* req) {
  if (req == NULL)
    return;
  if (req->fs_type == UV_FS_SCANDIR && req->ptr != NULL) {
    uv__scandir_state* st = req->ptr;
    for (int i = 0; i < st->n; i++)
      free((void*)st->ents[i].name);
    free(st->ents);
    free(st);
  }
  if (req->fs_type == UV_FS_READDIR && req->ptr != NULL && req->result > 0) {
    uv_dir_t* dir = req->ptr;
    for (ssize_t i = 0; i < req->result; i++)
      free((void*)dir->dirents[i].name);
  }
  req->path = NULL;
  req->ptr = NULL;
}

uv_fs_type uv_fs_get_type(const uv_fs_t* req) {
  return req->fs_type;
}

ssize_t uv_fs_get_result(const uv_fs_t* req) {
  return req->result;
}

int uv_fs_get_system_error(const uv_fs_t* req) {
  return (int)(req->result < 0 ? -req->result : 0);
}

void* uv_fs_get_ptr(const uv_fs_t* req) {
  return req->ptr;
}

const char* uv_fs_get_path(const uv_fs_t* req) {
  return req->path;
}

uv_stat_t* uv_fs_get_statbuf(uv_fs_t* req) {
  return &req->statbuf;
}

int uv_fs_open(uv_loop_t* loop, uv_fs_t* req, const char* path, int flags,
               int mode, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_OPEN, path, cb);
  return fs__finish(req, open(path, flags, mode));
}

int uv_fs_close(uv_loop_t* loop, uv_fs_t* req, uv_file file, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_CLOSE, NULL, cb);
  return fs__finish(req, close(file));
}

int uv_fs_read(uv_loop_t* loop, uv_fs_t* req, uv_file file,
               const uv_buf_t bufs[], unsigned int nbufs, int64_t offset,
               uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_READ, NULL, cb);
  ssize_t total = 0;
  for (unsigned int i = 0; i < nbufs; i++) {
    ssize_t r;
    if (offset < 0)
      r = read(file, bufs[i].base, bufs[i].len);
    else
      r = pread(file, bufs[i].base, bufs[i].len, (off_t)offset + total);
    if (r < 0) {
      if (total > 0)
        break;
      return fs__finish(req, -1);
    }
    total += r;
    if ((size_t)r < bufs[i].len)
      break;
  }
  req->result = total;
  if (req->cb != NULL) {
    req->cb(req);
    return 0;
  }
  return (int)total;
}

int uv_fs_write(uv_loop_t* loop, uv_fs_t* req, uv_file file,
                const uv_buf_t bufs[], unsigned int nbufs, int64_t offset,
                uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_WRITE, NULL, cb);
  ssize_t total = 0;
  for (unsigned int i = 0; i < nbufs; i++) {
    ssize_t r;
    if (offset < 0)
      r = write(file, bufs[i].base, bufs[i].len);
    else
      r = pwrite(file, bufs[i].base, bufs[i].len, (off_t)offset + total);
    if (r < 0) {
      if (total > 0)
        break;
      return fs__finish(req, -1);
    }
    total += r;
    if ((size_t)r < bufs[i].len)
      break;
  }
  req->result = total;
  if (req->cb != NULL) {
    req->cb(req);
    return 0;
  }
  return (int)total;
}

int uv_fs_unlink(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_UNLINK, path, cb);
  return fs__finish(req, unlink(path));
}

int uv_fs_mkdir(uv_loop_t* loop, uv_fs_t* req, const char* path, int mode,
                uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_MKDIR, path, cb);
  return fs__finish(req, mkdir(path, (mode_t)mode));
}

int uv_fs_rmdir(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_RMDIR, path, cb);
  return fs__finish(req, rmdir(path));
}

int uv_fs_rename(uv_loop_t* loop, uv_fs_t* req, const char* path,
                 const char* new_path, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_RENAME, path, cb);
  return fs__finish(req, rename(path, new_path));
}

int uv_fs_fsync(uv_loop_t* loop, uv_fs_t* req, uv_file file, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_FSYNC, NULL, cb);
  return fs__finish(req, fsync(file));
}

int uv_fs_fdatasync(uv_loop_t* loop, uv_fs_t* req, uv_file file, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_FDATASYNC, NULL, cb);
  return fs__finish(req, fdatasync(file));
}

int uv_fs_ftruncate(uv_loop_t* loop, uv_fs_t* req, uv_file file, int64_t offset,
                    uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_FTRUNCATE, NULL, cb);
  return fs__finish(req, ftruncate(file, (off_t)offset));
}

int uv_fs_access(uv_loop_t* loop, uv_fs_t* req, const char* path, int mode,
                 uv_fs_cb cb) {
  /* Not libc access(): wasi-libc implements it by checking the WASI *rights*
   * bits from fd_fdstat_get, which some hosts (browser_wasi_shim) leave zeroed
   * even though every operation is permitted — making all files look
   * unreadable. WASI has no permission bits, so existence is the only
   * meaningful check. */
  struct stat st;
  fs__reset(req, loop, UV_FS_ACCESS, path, cb);
  (void)mode;
  return fs__finish(req, stat(path, &st));
}

static int fs__stat_common(uv_fs_t* req, int rc, struct stat* st) {
  if (rc == 0) {
    fs__copy_stat(&req->statbuf, st);
    req->ptr = &req->statbuf;
  }
  return fs__finish(req, rc);
}

int uv_fs_stat(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_STAT, path, cb);
  struct stat st;
  return fs__stat_common(req, stat(path, &st), &st);
}

int uv_fs_lstat(uv_loop_t* loop, uv_fs_t* req, const char* path, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_LSTAT, path, cb);
  struct stat st;
  return fs__stat_common(req, lstat(path, &st), &st);
}

int uv_fs_fstat(uv_loop_t* loop, uv_fs_t* req, uv_file file, uv_fs_cb cb) {
  fs__reset(req, loop, UV_FS_FSTAT, NULL, cb);
  struct stat st;
  return fs__stat_common(req, fstat(file, &st), &st);
}
