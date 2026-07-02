// stdin/stdout as character devices for the nvim --embed RPC channel, plus a
// real poll_oneoff (the shim's builtin supports a single clock subscription
// and busy-waits; nvim's event loop polls stdin readability with an optional
// timer deadline).
//
// The wasi-libc chain this serves: libuv-wasi's uv_run calls poll(2), which
// wasi-libc lowers to poll_oneoff with EVENTTYPE_FD_READ subscriptions (plus
// one EVENTTYPE_CLOCK when there is a timer deadline). In the browser the
// override is wrapped in WebAssembly.Suspending so "block until input" is an
// await; the node test supplies a synchronous driver instead.
import { Fd, wasi } from "./wasi/index.js";

// isatty()-compatible rights: CHARACTER_DEVICE without seek/tell.
const DEVICE_RIGHTS =
  BigInt(wasi.RIGHTS_FD_READ) |
  BigInt(wasi.RIGHTS_FD_WRITE) |
  BigInt(wasi.RIGHTS_FD_FILESTAT_GET) |
  BigInt(wasi.RIGHTS_FD_FDSTAT_SET_FLAGS) |
  BigInt(wasi.RIGHTS_POLL_FD_READWRITE);

class DeviceFd extends Fd {
  fd_fdstat_get() {
    const fdstat = new wasi.Fdstat(wasi.FILETYPE_CHARACTER_DEVICE, 0);
    fdstat.fs_rights_base = DEVICE_RIGHTS;
    return { ret: 0, fdstat };
  }
  fd_filestat_get() {
    return { ret: 0, filestat: new wasi.Filestat(0n, wasi.FILETYPE_CHARACTER_DEVICE, 0n) };
  }
}

// Byte queue the page writes RPC requests into; nvim reads it as fd 0.
// read() with nothing queued is EAGAIN, matching the non-blocking fd the
// libuv stub expects — blocking happens in poll_oneoff, not here.
export class StdinDevice extends DeviceFd {
  constructor() {
    super();
    this.queue = [];
    this.queued = 0;
    this.waiters = [];
  }

  push(bytes) {
    this.queue.push(bytes);
    this.queued += bytes.length;
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  // Resolves when data is queued (immediately if some already is) or after
  // timeoutMs (null = wait forever). Resolves true iff data is available.
  waitData(timeoutMs) {
    if (this.queued > 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      let timer = null;
      const wake = () => {
        if (timer !== null) clearTimeout(timer);
        resolve(this.queued > 0);
      };
      this.waiters.push(wake);
      if (timeoutMs !== null) timer = setTimeout(wake, timeoutMs);
    });
  }

  fd_read(size) {
    if (this.queued === 0) return { ret: wasi.ERRNO_AGAIN, data: new Uint8Array(0) };
    const head = this.queue[0];
    let data;
    if (head.length <= size) {
      this.queue.shift();
      data = head;
    } else {
      data = head.subarray(0, size);
      this.queue[0] = head.subarray(size);
    }
    this.queued -= data.length;
    return { ret: 0, data };
  }
}

// nvim's fd 1: every write is a chunk of the msgpack-RPC stream; hand it to
// the page's decoder. The shim passes a view into wasm memory, so copy.
export class StdoutDevice extends DeviceFd {
  constructor(onData) {
    super();
    this.onData = onData;
  }
  fd_write(data) {
    this.onData(data.slice());
    return { ret: 0, nwritten: data.length };
  }
}

// --- poll_oneoff ABI (wasi_snapshot_preview1) ---
// subscription (48 bytes): userdata u64@0, tag u8@8, payload u@16:
//   clock: clockid u32@16, timeout u64@24, precision u64@32, flags u16@40
//   fd_read/fd_write: fd u32@16
// event (32 bytes): userdata u64@0, errno u16@8, type u8@10,
//   fd_readwrite.nbytes u64@16, fd_readwrite.flags u16@24

export function parseSubscriptions(view, inPtr, nsubs) {
  const subs = [];
  for (let i = 0; i < nsubs; i++) {
    const p = inPtr + i * 48;
    const sub = { userdata: view.getBigUint64(p, true), tag: view.getUint8(p + 8) };
    if (sub.tag === wasi.EVENTTYPE_CLOCK) {
      sub.clockid = view.getUint32(p + 16, true);
      sub.timeout = view.getBigUint64(p + 24, true);
      sub.flags = view.getUint16(p + 40, true);
    } else {
      sub.fd = view.getUint32(p + 16, true);
    }
    subs.push(sub);
  }
  return subs;
}

export function writeEvents(view, outPtr, neventsPtr, events) {
  let p = outPtr;
  for (const ev of events) {
    view.setBigUint64(p, ev.userdata, true);
    view.setUint16(p + 8, ev.error ?? 0, true);
    view.setUint8(p + 10, ev.type);
    view.setBigUint64(p + 16, ev.nbytes ?? 0n, true);
    view.setUint16(p + 24, 0, true);
    p += 32;
  }
  view.setUint32(neventsPtr, events.length, true);
}

// Relative milliseconds until the earliest clock subscription fires, or null
// when there is none (block until fd activity).
export function clockDeadlineMs(subs) {
  let best = null;
  for (const s of subs) {
    if (s.tag !== wasi.EVENTTYPE_CLOCK) continue;
    let ns = s.timeout;
    if ((s.flags & 1) !== 0) {
      // absolute deadline against its clock
      const now =
        s.clockid === wasi.CLOCKID_REALTIME
          ? BigInt(Date.now()) * 1000000n
          : BigInt(Math.round(performance.now() * 1e6));
      ns = ns > now ? ns - now : 0n;
    }
    const ms = Number(ns / 1000000n);
    if (best === null || ms < best) best = ms;
  }
  return best;
}

// Events ready right now: queued stdin bytes for fd_read subscriptions,
// always-writable for fd_write ones.
export function readyEvents(subs, stdin) {
  const events = [];
  for (const s of subs) {
    if (s.tag === wasi.EVENTTYPE_FD_READ && s.fd === 0 && stdin.queued > 0) {
      events.push({ userdata: s.userdata, type: s.tag, nbytes: BigInt(stdin.queued) });
    } else if (s.tag === wasi.EVENTTYPE_FD_WRITE) {
      events.push({ userdata: s.userdata, type: s.tag, nbytes: 65536n });
    }
  }
  return events;
}

function clockEvents(subs) {
  return subs
    .filter((s) => s.tag === wasi.EVENTTYPE_CLOCK)
    .map((s) => ({ userdata: s.userdata, type: s.tag }));
}

// The browser implementation: async, meant to be wrapped in
// WebAssembly.Suspending. getMemory is a thunk because the instance does not
// exist yet when the import object is built (and memory.buffer detaches on
// growth, so a DataView is taken fresh around every suspension point).
export function makeAsyncPollOneoff(getMemory, stdin) {
  return async function poll_oneoff(inPtr, outPtr, nsubs, neventsPtr) {
    if (nsubs === 0) return wasi.ERRNO_INVAL;
    let view = new DataView(getMemory().buffer);
    const subs = parseSubscriptions(view, inPtr, nsubs);
    let remainingMs = clockDeadlineMs(subs);

    for (;;) {
      const ready = readyEvents(subs, stdin);
      if (ready.length > 0) {
        writeEvents(view, outPtr, neventsPtr, ready);
        return 0;
      }
      if (remainingMs !== null && remainingMs <= 0) {
        writeEvents(view, outPtr, neventsPtr, clockEvents(subs));
        return 0;
      }
      const before = performance.now();
      await stdin.waitData(remainingMs);
      if (remainingMs !== null) remainingMs -= performance.now() - before;
      view = new DataView(getMemory().buffer);
    }
  };
}
