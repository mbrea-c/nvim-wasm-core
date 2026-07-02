/* Force-included compatibility shim for building Neovim on wasm32-wasi.
 *
 * Passed to every TU via `-include wasi_nvim_compat.h` (see the wasi toolchain
 * file). It fills the small set of POSIX names Neovim references that wasi-libc
 * gates out or omits, WITHOUT patching Neovim's sources:
 *
 *   - struct winsize: pty_proc_unix.h embeds it; <sys/ioctl.h> on WASI has no
 *     terminal ioctls, so define the shape here (the pty layer is stubbed).
 *   - signal masking (SIG_SETMASK/sigemptyset/pthread_sigmask): declared but
 *     gated out of wasi-libc's <signal.h>; os/signal.c blocks signals in the
 *     event thread. No-op'd in shim.c (WASI delivers no signals).
 *   - dup/dup2/umask/pthread_exit: absent from wasi-libc; provided by shim.c.
 *   - F_DUPFD_CLOEXEC: <fcntl.h> lacks it; CLOEXEC is meaningless on WASI.
 *
 * Everything here is idempotent/guarded so it never collides with a real
 * wasi-libc declaration that may appear in a later libc release. */

#ifndef _WASI_NVIM_COMPAT_H
#define _WASI_NVIM_COMPAT_H
#ifdef __wasi__

#include <sys/types.h> /* pid_t, mode_t */

/* --- terminal window size (normally from <sys/ioctl.h>) --------------------*/
#ifndef _WASI_NVIM_HAVE_WINSIZE
#define _WASI_NVIM_HAVE_WINSIZE
struct winsize {
  unsigned short ws_row;
  unsigned short ws_col;
  unsigned short ws_xpixel;
  unsigned short ws_ypixel;
};
#endif

/* --- signal masking (gated out of wasi-libc <signal.h>) --------------------*/
#ifndef SIG_BLOCK
#define SIG_BLOCK 0
#endif
#ifndef SIG_UNBLOCK
#define SIG_UNBLOCK 1
#endif
#ifndef SIG_SETMASK
#define SIG_SETMASK 2
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* sigset_t is still typedef'd by wasi-libc's <signal.h>; only the mask
 * functions are gated, so just (re)declare those. */
int sigemptyset(sigset_t* set);
int sigfillset(sigset_t* set);
int sigaddset(sigset_t* set, int signo);
int sigdelset(sigset_t* set, int signo);
int pthread_sigmask(int how, const sigset_t* set, sigset_t* oldset);

/* --- file descriptor + misc primitives absent from wasi-libc ---------------*/
int dup(int oldfd);
int dup2(int oldfd, int newfd);
mode_t umask(mode_t mask);
_Noreturn void pthread_exit(void* retval);

#ifdef __cplusplus
}
#endif

/* --- fcntl flag absent from wasi-libc <fcntl.h> ----------------------------*/
#ifndef F_DUPFD_CLOEXEC
#define F_DUPFD_CLOEXEC 1030
#endif

#endif /* __wasi__ */
#endif /* _WASI_NVIM_COMPAT_H */
