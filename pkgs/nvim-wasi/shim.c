// shim.c — implementations of the POSIX primitives Neovim references that
// wasi-libc omits or gates out. Declarations live in shims/wasi_nvim_compat.h
// (force-included) and shims/termios.h. Compiled into nvim.wasm.
//
// None of these have real semantics under WASI (no signals, no dup, no terminal
// line discipline); they exist so Neovim links and runs, with the corresponding
// features inert. Keeping them in one TU documents exactly what the browser
// build fakes.

#include <errno.h>
#include <signal.h>
#include <sys/types.h>
#include <termios.h>
#include <unistd.h>

// --- signal masking --------------------------------------------------------
// WASI delivers no asynchronous signals, so a mask is a no-op. Neovim blocks
// signals on its event thread (os/signal.c) purely defensively.
int sigemptyset(sigset_t *set)
{
  if (set) {
    *set = (sigset_t){ 0 };
  }
  return 0;
}

int sigfillset(sigset_t *set)
{
  if (set) {
    *set = (sigset_t){ 0 };
  }
  return 0;
}

int sigaddset(sigset_t *set, int signo)
{
  (void)set;
  (void)signo;
  return 0;
}

int sigdelset(sigset_t *set, int signo)
{
  (void)set;
  (void)signo;
  return 0;
}

int pthread_sigmask(int how, const sigset_t *set, sigset_t *oldset)
{
  (void)how;
  (void)set;
  if (oldset) {
    *oldset = (sigset_t){ 0 };
  }
  return 0;
}

// --- file descriptor primitives --------------------------------------------
// wasi-libc has no dup/dup2 (fd numbers are capabilities, not freely
// duplicable). Neovim uses them for stdio redirection of child processes, which
// don't exist here; fail loudly so misuse is visible rather than silent.
int dup(int oldfd)
{
  (void)oldfd;
  errno = ENOSYS;
  return -1;
}

int dup2(int oldfd, int newfd)
{
  if (oldfd == newfd) {
    return newfd;
  }
  errno = ENOSYS;
  return -1;
}

// --- misc ------------------------------------------------------------------
// No filesystem permission mask on WASI; report the conventional default (022)
// and ignore updates.
mode_t umask(mode_t mask)
{
  (void)mask;
  return 022;
}

// nvim's Lua thread teardown calls pthread_exit; with no threads, end the
// program (this path is only reached at shutdown).
_Noreturn void pthread_exit(void *retval)
{
  (void)retval;
  _exit(0);
}

// --- terminal line discipline ----------------------------------------------
// stdin/stdout are plain streams under WASI: no raw mode to toggle.
int tcgetattr(int fd, struct termios *termios_p)
{
  (void)fd;
  if (termios_p) {
    *termios_p = (struct termios){ 0 };
  }
  return 0;
}

int tcsetattr(int fd, int optional_actions, const struct termios *termios_p)
{
  (void)fd;
  (void)optional_actions;
  (void)termios_p;
  return 0;
}

speed_t cfgetispeed(const struct termios *termios_p)
{
  (void)termios_p;
  return 0;
}

speed_t cfgetospeed(const struct termios *termios_p)
{
  (void)termios_p;
  return 0;
}

int cfsetispeed(struct termios *termios_p, speed_t speed)
{
  (void)termios_p;
  (void)speed;
  return 0;
}

int cfsetospeed(struct termios *termios_p, speed_t speed)
{
  (void)termios_p;
  (void)speed;
  return 0;
}

void cfmakeraw(struct termios *termios_p)
{
  (void)termios_p;
}

int tcflush(int fd, int queue_selector)
{
  (void)fd;
  (void)queue_selector;
  return 0;
}

int tcdrain(int fd)
{
  (void)fd;
  return 0;
}
