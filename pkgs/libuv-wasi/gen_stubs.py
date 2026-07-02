#!/usr/bin/env python3
import re, sys

S = "/tmp/claude-1000/-home-manuel-src-nui-reactive/f150ecfa-c83a-4da8-97ae-0f6788986694/scratchpad"
uv_h = open(f"{S}/uv.h").read()
missing = [l.strip() for l in open(f"{S}/uv_missing.txt") if l.strip()]

# Collapse UV_EXTERN declarations (may span multiple lines) into single lines.
# Grab everything from 'UV_EXTERN' up to the terminating ');'.
decls = {}
for m in re.finditer(r'UV_EXTERN\s+(.*?;)', uv_h, re.S):
    text = re.sub(r'\s+', ' ', m.group(1)).strip()
    # function name: token immediately before '('
    fm = re.match(r'(.*?)\b([a-z_][a-zA-Z0-9_]*)\s*\((.*)\)\s*;$', text)
    if not fm:
        continue
    ret = fm.group(1).strip()
    name = fm.group(2)
    params = fm.group(3).strip()
    decls[name] = (ret, params)

# Hand-curated bodies for primitives whose init paths expect success, plus a few
# cheap real ones. Everything else becomes an ENOSYS/zero stub by return type.
special = {
    # single-threaded sync primitives: succeed / no-op
    "uv_mutex_init":      "return 0;",
    "uv_mutex_init_recursive": "return 0;",
    "uv_mutex_lock":      "",
    "uv_mutex_unlock":    "",
    "uv_mutex_trylock":   "return 0;",
    "uv_mutex_destroy":   "",
    "uv_rwlock_init":     "return 0;",
    "uv_rwlock_destroy":  "",
    "uv_rwlock_rdlock":   "",
    "uv_rwlock_rdunlock": "",
    "uv_rwlock_wrlock":   "",
    "uv_rwlock_wrunlock": "",
    "uv_sem_init":        "return 0;",
    "uv_sem_post":        "",
    "uv_sem_wait":        "",
    "uv_sem_trywait":     "return 0;",
    "uv_sem_destroy":     "",
    # uv_once: run callback the first time through its (zero-initialised) guard.
    "uv_once":            "int* g = (int*)guard; if (!*g) { *g = 1; callback(); }",
    # thread identity (single thread == itself)
    "uv_thread_self":     "return 0;",
    "uv_thread_equal":    "return *t1 == *t2;",
    # thread-local storage: single-threaded, back it with a tiny slot table
    "uv_key_create":      "*key = uv__key_alloc(); return 0;",
    "uv_key_delete":      "",
    "uv_key_get":         "return uv__key_get(*key);",
    "uv_key_set":         "uv__key_set(*key, value);",
    # misc cheap/real
    "uv_disable_stdio_inheritance": "",
    "uv_guess_handle":    "return UV_UNKNOWN_HANDLE;",
    "uv_handle_type_name":"switch (type) {\n#define XX(uc, lc) case UV_##uc: return #lc;\n    UV_HANDLE_TYPE_MAP(XX)\n#undef XX\n    default: return NULL;\n  }",
    "uv_req_type_name":   "switch (type) {\n#define XX(uc, lc) case UV_##uc: return #lc;\n    UV_REQ_TYPE_MAP(XX)\n#undef XX\n    default: return NULL;\n  }",
}

def body_for(ret):
    r = ret.replace("const", "").strip()
    if r == "void":
        return ""
    if r.endswith("*"):
        return "return NULL;"
    if r in ("int",):
        return "return UV_ENOSYS;"
    # uint64_t, size_t, ssize_t, uv_*_t enums/ints, uv_pid_t, uv_os_fd_t, ...
    return "return 0;"

out = []
out.append("/* GENERATED — do not edit by hand. See pkgs/libuv-wasi/README or")
out.append(" * regen from uv.h. Type-correct stubs for the libuv public API that")
out.append(" * WASI cannot back (sockets, subprocesses, TTY, threads, DNS, …), plus")
out.append(" * single-threaded no-op sync primitives. Most return UV_ENOSYS. These")
out.append(" * complete the archive so luv/Neovim link; the real event loop, timers,")
out.append(" * fs and async live in stub.c. */")
out.append("")
out.append('#include "uv.h"')
out.append("")
out.append("/* Minimal thread-local-storage table (single-threaded runtime). */")
out.append("#define UV__MAX_KEYS 64")
out.append("static void* uv__keys[UV__MAX_KEYS];")
out.append("static unsigned uv__key_next;")
out.append("static unsigned uv__key_alloc(void) {")
out.append("  return uv__key_next < UV__MAX_KEYS ? uv__key_next++ : 0;")
out.append("}")
out.append("static void* uv__key_get(unsigned k) {")
out.append("  return k < UV__MAX_KEYS ? uv__keys[k] : NULL;")
out.append("}")
out.append("static void uv__key_set(unsigned k, void* v) {")
out.append("  if (k < UV__MAX_KEYS) uv__keys[k] = v;")
out.append("}")
out.append("")

skipped = []
for name in missing:
    if name not in decls:
        skipped.append(name)
        continue
    ret, params = decls[name]
    body = special.get(name, body_for(ret))
    # normalize: drop UV_DESTRUCTOR / calling-convention noise already gone
    out.append(f"{ret} {name}({params}) {{")
    if body:
        for line in body.split("\n"):
            out.append(f"  {line}" if not line.startswith(" ") else line)
    out.append("}")
    out.append("")

open(f"{S}/stub_ext.c", "w").write("\n".join(out))
print("generated:", len([n for n in missing if n in decls]), "stubs")
print("skipped (no decl found):", skipped)
