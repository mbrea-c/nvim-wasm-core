// pty_proc_unix.c — wasm32-wasi stub replacing Neovim's Unix pseudo-terminal
// process backend.
//
// The upstream file drives child processes through a real PTY (forkpty, STREAMS
// ioctls, grantpt/ptsname, SIGCHLD reaping) — none of which exist under WASI:
// there is no fork/exec and no controlling terminal. Rather than shim a dozen
// terminal primitives to compile dead code, we replace the whole translation
// unit with no-op implementations of the PtyProc interface (declared via
// pty_proc.h -> pty_proc_unix.h). `:terminal` is therefore inert in the browser
// build; everything that merely links against this interface still builds and
// runs. Spawning reports ENOSYS (libuv's negative-errno convention).
//
// This mirrors the reference project's wasi-shim strategy (stub, don't port).

#include <errno.h>
#include <stdint.h>

#include "nvim/event/defs.h"
#include "nvim/event/proc.h"
#include "nvim/os/pty_proc.h"
#include "nvim/os/pty_proc_unix.h"

#include "os/pty_proc_unix.c.generated.h"

/// Initialize a PtyProc. Mirrors the upstream defaults so callers that inspect
/// width/height/tty_fd before spawning see sane values.
PtyProc pty_proc_init(Loop *loop, void *data)
{
  PtyProc rv = { 0 };
  rv.proc = proc_init(loop, kProcTypePty, data);
  rv.width = 80;
  rv.height = 24;
  rv.tty_fd = -1;
  return rv;
}

/// No PTY/child processes on WASI: report "not supported".
int pty_proc_spawn(PtyProc *ptyproc)
  FUNC_ATTR_NONNULL_ALL
{
  (void)ptyproc;
  return -ENOSYS;
}

const char *pty_proc_tty_name(PtyProc *ptyproc)
{
  (void)ptyproc;
  return "?pty";
}

void pty_proc_resize(PtyProc *ptyproc, uint16_t width, uint16_t height)
  FUNC_ATTR_NONNULL_ALL
{
  ptyproc->width = width;
  ptyproc->height = height;
}

void pty_proc_resume(PtyProc *ptyproc)
  FUNC_ATTR_NONNULL_ALL
{
  (void)ptyproc;
}

void pty_proc_flush_master(PtyProc *ptyproc)
  FUNC_ATTR_NONNULL_ALL
{
  (void)ptyproc;
}

void pty_proc_close(PtyProc *ptyproc)
  FUNC_ATTR_NONNULL_ALL
{
  pty_proc_close_master(ptyproc);
  Proc *proc = (Proc *)ptyproc;
  if (proc->internal_close_cb) {
    proc->internal_close_cb(proc);
  }
}

void pty_proc_close_master(PtyProc *ptyproc)
  FUNC_ATTR_NONNULL_ALL
{
  ptyproc->tty_fd = -1;
}

void pty_proc_teardown(Loop *loop)
{
  (void)loop;
}
