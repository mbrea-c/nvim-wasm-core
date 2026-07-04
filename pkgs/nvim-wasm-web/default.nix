# Static webroot that boots nvim.wasm in a browser: web/ page +
# @bjorn3/browser_wasi_shim (MIT) for the WASI imports + the $VIMRUNTIME tree
# as a gzipped tar unpacked into the shim's in-memory FS.
#
# This is a configurable builder (exposed as `lib.<system>.mkNvimWasmWeb`);
# `packages.nvim-wasm-web` is simply `mkNvimWasmWeb { }`. Configuration:
#
#   mkNvimWasmWeb {
#     initLua = ./init.lua;              # or a string of Lua
#     extraLuaFiles = {                  # rtp lua/ modules: keys are paths
#       "site/util.lua" = ./util.lua;    # under lua/ -> require("site.util");
#     };                                 # values are files or strings of Lua
#     extraLuaDirs = [ ./lua ];          # trees overlaid onto rtp lua/
#     plugins = [ vimPlugins.mini-nvim ];# runtime dirs -> pack/web/start/*
#     font = {
#       family = "Iosevka";
#       px = 18;
#       # bundled faces: copied to $out/fonts/ and FontFace-loaded by the page
#       # BEFORE cell metrics are measured, so the grid never depends on the
#       # visitor's system fonts. Any browser-loadable format (woff2 keeps the
#       # page light — consider pyftsubset + woff2 for the multi-MB families).
#       faces = [
#         { file = "''${iosevka}/…/Iosevka-Regular.woff2"; }
#         { file = "''${iosevka}/…/Iosevka-Bold.woff2"; weight = "bold"; }
#         { file = "''${iosevka}/…/Iosevka-Italic.woff2"; style = "italic"; }
#       ];
#     };
#     env = { NVIM_APPNAME = "demo"; };  # extra guest environment
#     extraXdg = ./xdg;                  # raw overlay over the /xdg tree
#   }
#
# Guest filesystem contract (what web/main.js mounts):
#   /runtime  <- runtime.tar.gz  ($VIMRUNTIME)
#   /xdg      <- config.tar.gz   (XDG_CONFIG_HOME=/xdg/config -> config/nvim/init.lua,
#                                 XDG_DATA_HOME=/xdg/data -> data/nvim/site/pack/web/start/<plugin>)
#   /work     <- empty, writable (HOME; swap/state/log live here)
# Font + env reach the page through config.json.
{
  lib,
  runCommandLocal,
  fetchzip,
  writeText,
  nvim-wasi,
}:
lib.makeOverridable (
  {
    plugins ? [ ],
    initLua ? null,
    extraLuaFiles ? { },
    extraLuaDirs ? [ ],
    font ? { },
    env ? { },
    extraXdg ? null,
  }:
  let
    browserWasiShim = fetchzip {
      url = "https://registry.npmjs.org/@bjorn3/browser_wasi_shim/-/browser_wasi_shim-0.4.2.tgz";
      hash = "sha256-lfKZk1ZFchBCqon+Pr+PoT1Kb6Hq8O+0NKsalWEfCnI=";
    };
    fontFaces = font.faces or [ ];
    configJson = writeText "config.json" (
      builtins.toJSON {
        font = {
          family = font.family or null;
          px = font.px or null;
          faces = map (f: {
            url = "fonts/${baseNameOf f.file}";
            weight = f.weight or "normal";
            style = f.style or "normal";
          }) fontFaces;
        };
        inherit env;
      }
    );
    initLuaFile =
      if initLua == null then
        null
      else if lib.isString initLua then
        writeText "init.lua" initLua
      else
        initLua;
    # Same string-or-file convenience as initLua, per extraLuaFiles value.
    luaFileOf = name: v: if lib.isString v then writeText (baseNameOf name) v else v;
    hasExtraLua = extraLuaFiles != { } || extraLuaDirs != [ ];
    hasXdg = plugins != [ ] || initLuaFile != null || hasExtraLua || extraXdg != null;
  in
  runCommandLocal "nvim-wasm-web"
    {
      nvimWasi = nvim-wasi;
      inherit browserWasiShim;
    }
    ''
      mkdir -p $out/wasi
      cp ${../../web}/index.html ${../../web}/*.js $out/
      cp "$browserWasiShim"/dist/*.js $out/wasi/
      cp "$browserWasiShim"/LICENSE-MIT $out/wasi/
      cp "$nvimWasi"/nvim.wasm $out/
      cp ${configJson} $out/config.json
      ${lib.optionalString (fontFaces != [ ]) ''
        mkdir -p $out/fonts
        ${lib.concatMapStrings (f: ''
          cp ${f.file} "$out/fonts/${baseNameOf f.file}"
        '') fontFaces}
      ''}
      # GNU format: long paths become 'L' entries, which web/untar.js
      # understands. -h: web/untar.js skips symlinks, so materialize them.
      tar --format=gnu -h -C "$nvimWasi"/runtime -czf $out/runtime.tar.gz .
      ${lib.optionalString hasXdg ''
        mkdir -p xdg/config/nvim "xdg/data/nvim/site/pack/web/start"
        ${lib.optionalString (initLuaFile != null) ''
          cp ${initLuaFile} xdg/config/nvim/init.lua
        ''}
        # rtp lua/ modules: the config dir is on the runtimepath, so anything
        # under config/nvim/lua/ is require()-able — how a site splits its
        # code into multiple files without shipping a whole plugin.
        ${lib.concatStrings (
          lib.mapAttrsToList (name: v: ''
            mkdir -p "$(dirname "xdg/config/nvim/lua/${name}")"
            cp ${luaFileOf name v} "xdg/config/nvim/lua/${name}"
          '') extraLuaFiles
        )}
        ${lib.concatMapStrings (dir: ''
          mkdir -p xdg/config/nvim/lua
          cp -r ${dir}/. xdg/config/nvim/lua/
          chmod -R u+w xdg/config/nvim/lua
        '') extraLuaDirs}
        ${lib.concatStrings (
          lib.imap0 (i: p: ''
            cp -r ${p} "xdg/data/nvim/site/pack/web/start/${
              # getName chokes on path-typed plugins (string context); the
              # directory name is cosmetic (:scriptnames) anyway
              if lib.isDerivation p then lib.getName p else "plugin-${toString i}"
            }"
          '') plugins
        )}
        ${lib.optionalString (extraXdg != null) ''
          chmod -R u+w xdg
          cp -r ${extraXdg}/. xdg/
        ''}
        chmod -R u+w xdg
        tar --format=gnu -h -C xdg -czf $out/config.tar.gz .
      ''}
    ''
)
