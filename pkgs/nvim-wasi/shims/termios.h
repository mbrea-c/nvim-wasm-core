/* Minimal <termios.h> for wasm32-wasi, just enough to compile Neovim.
 *
 * wasi-libc omits <termios.h> (there is no controlling terminal under WASI).
 * Neovim's libtermkey (tui/termkey/*) and pty code still #include it for raw-mode
 * setup: struct termios + tcgetattr/tcsetattr + the ICANON/ECHO/VMIN/VTIME names.
 * On WASI stdin/stdout are plain streams with no line discipline, so tcgetattr/
 * tcsetattr are no-ops (implemented in nvim-wasi's shim.c) and this header just
 * supplies the shapes and constants the sources reference. */

#ifndef _WASI_NVIM_TERMIOS_SHIM_H
#define _WASI_NVIM_TERMIOS_SHIM_H

#include <sys/types.h>

typedef unsigned char cc_t;
typedef unsigned int speed_t;
typedef unsigned int tcflag_t;

#define NCCS 32

struct termios {
  tcflag_t c_iflag;
  tcflag_t c_oflag;
  tcflag_t c_cflag;
  tcflag_t c_lflag;
  cc_t c_line;
  cc_t c_cc[NCCS];
  speed_t c_ispeed;
  speed_t c_ospeed;
};

/* c_cc subscripts */
#define VINTR 0
#define VQUIT 1
#define VERASE 2
#define VKILL 3
#define VEOF 4
#define VTIME 5
#define VMIN 6
#define VSTART 8
#define VSTOP 9
#define VSUSP 10

/* c_iflag bits */
#define IGNBRK 0x0001
#define BRKINT 0x0002
#define INLCR 0x0040
#define ICRNL 0x0100
#define IXON 0x0400

/* c_lflag bits */
#define ISIG 0x0001
#define ICANON 0x0002
#define ECHO 0x0008
#define ECHONL 0x0040
#define IEXTEN 0x8000

/* c_oflag bits */
#define OPOST 0x0001

/* tcsetattr() actions */
#define TCSANOW 0
#define TCSADRAIN 1
#define TCSAFLUSH 2

#ifdef __cplusplus
extern "C" {
#endif

int tcgetattr(int fd, struct termios* termios_p);
int tcsetattr(int fd, int optional_actions, const struct termios* termios_p);
speed_t cfgetispeed(const struct termios* termios_p);
speed_t cfgetospeed(const struct termios* termios_p);
int cfsetispeed(struct termios* termios_p, speed_t speed);
int cfsetospeed(struct termios* termios_p, speed_t speed);
void cfmakeraw(struct termios* termios_p);
int tcflush(int fd, int queue_selector);
int tcdrain(int fd);

#ifdef __cplusplus
}
#endif

#endif /* _WASI_NVIM_TERMIOS_SHIM_H */
