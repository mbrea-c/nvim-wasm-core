// Minimal tar reader for the $VIMRUNTIME tarball (GNU format: ustar fields +
// 'L' long-name entries). Returns a plain tree of
//   { type: "dir",  children: Map<string, node> }
// | { type: "file", data: Uint8Array }
// so the caller can convert it into whatever FS representation it needs
// (main.js turns it into browser_wasi_shim Directory/File inodes).
export function untar(bytes) {
  const td = new TextDecoder();
  const str = (view) => {
    const nul = view.indexOf(0);
    return td.decode(nul === -1 ? view : view.subarray(0, nul));
  };
  const root = { type: "dir", children: new Map() };

  const ensureDir = (parts) => {
    let node = root;
    for (const p of parts) {
      let next = node.children.get(p);
      if (next === undefined) {
        next = { type: "dir", children: new Map() };
        node.children.set(p, next);
      }
      node = next;
    }
    return node;
  };

  let off = 0;
  let longName = null;
  while (off + 512 <= bytes.length) {
    const header = bytes.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break; // end-of-archive blocks

    const size = parseInt(str(header.subarray(124, 136)).trim() || "0", 8);
    const type = String.fromCharCode(header[156]);
    const prefix = str(header.subarray(345, 500));
    let name = longName ?? (prefix ? prefix + "/" + str(header.subarray(0, 100)) : str(header.subarray(0, 100)));
    longName = null;

    const data = bytes.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;

    if (type === "L") { // GNU long name: payload names the *next* entry
      longName = str(data);
      continue;
    }
    name = name.replace(/^\.\/?/, "");
    if (name === "") continue;
    const parts = name.split("/").filter((p) => p.length > 0);

    if (type === "5") {
      ensureDir(parts);
    } else if (type === "0" || type === "\0") {
      const dir = ensureDir(parts.slice(0, -1));
      // slice(): detach from the big archive buffer so it can be GC'd
      dir.children.set(parts[parts.length - 1], { type: "file", data: data.slice() });
    } // symlinks/others: none in the runtime tree, skip silently
  }
  return root;
}
