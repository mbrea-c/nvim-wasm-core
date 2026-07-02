# CMake toolchain for cross-compiling to wasm32-wasi using the nixpkgs
# pkgsCross.wasi32 clang wrapper (which injects sysroot/lib flags itself).
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_PROCESSOR wasm32)

set(CMAKE_C_COMPILER wasm32-unknown-wasi-cc)
set(CMAKE_AR wasm32-unknown-wasi-ar)
set(CMAKE_RANLIB wasm32-unknown-wasi-ranlib)
set(CMAKE_NM wasm32-unknown-wasi-nm)

# The wrapper already knows the sysroot; the compile/link self-test produces a
# .wasm which the host can't run, so assert it works instead of executing it.
set(CMAKE_C_COMPILER_WORKS 1)

# WASI feature macros: signal.h/getpid are hard #errors without these; setjmp on
# wasm needs the sjlj lowering. Applied to every TU.
set(_wasi_defs "-D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -D_WASI_EMULATED_PROCESS_CLOCKS")
set(_wasi_sjlj "-mllvm -wasm-enable-sjlj")
# nvim-level header shims (netdb.h etc. absent from wasi-libc). Searched *after*
# the sysroot (-idirafter) so real wasi-libc headers always win; only the
# truly-missing ones fall through to the shim dir.
set(_wasi_shims "")
if(DEFINED ENV{WASI_SHIM_DIR})
  set(_wasi_shims "-idirafter $ENV{WASI_SHIM_DIR}")
endif()
# Force-include the compat shim (struct winsize, SIG_SETMASK, dup/dup2/umask
# decls, F_DUPFD_CLOEXEC) into every TU; bodies live in shim.c, linked below.
set(_wasi_compat "")
if(DEFINED ENV{WASI_COMPAT_H})
  set(_wasi_compat "-include $ENV{WASI_COMPAT_H}")
endif()
set(CMAKE_C_FLAGS_INIT "${_wasi_defs} ${_wasi_sjlj} ${_wasi_shims} ${_wasi_compat}")
set(_wasi_shim_obj "")
if(DEFINED ENV{WASI_SHIM_OBJ})
  set(_wasi_shim_obj "$ENV{WASI_SHIM_OBJ}")
endif()
set(CMAKE_EXE_LINKER_FLAGS_INIT "${_wasi_shim_obj} -lwasi-emulated-signal -lwasi-emulated-getpid -lwasi-emulated-process-clocks -lsetjmp")

# Find our prebuilt wasi static libs (passed via CMAKE_FIND_ROOT_PATH on the
# command line); use host-side programs (lua, etc.) for codegen.
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
