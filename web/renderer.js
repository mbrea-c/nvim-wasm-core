// Canvas renderer for Neovim's ext_linegrid UI protocol
// (:help ui-linegrid). Single outer grid (grid 1), full repaint on flush —
// a fullscreen terminal is a few thousand cells, trivial for canvas 2D.
//
// Kitty Unicode-placeholder images (see graphics.js): a cell whose text is
// U+10EEEE plus row/col diacritics and whose foreground color carries the
// image id paints a tile of a transmitted image instead of a glyph. Images
// arrive via setImage/deleteImage (main.js decodes them off the guest's
// stderr graphics escapes).
import { PLACEHOLDER, decodePlaceholder, fitRect } from "./graphics.js";

// U+10EEEE's UTF-16 high surrogate: the cheap per-cell placeholder test.
const PLACEHOLDER_LEAD = String.fromCodePoint(PLACEHOLDER).charCodeAt(0);

const DEFAULT_FONT_PX = 16;
const DEFAULT_FONT_FAMILY = '"JetBrains Mono", "Fira Code", ui-monospace, "DejaVu Sans Mono", monospace';

function cssColor(rgb) {
  return `#${rgb.toString(16).padStart(6, "0")}`;
}

export class GridRenderer {
  constructor(canvas, font = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = window.devicePixelRatio || 1;
    // a configured family still falls back to the monospace stack
    this.fontFamily = font.family
      ? `"${font.family}", ${DEFAULT_FONT_FAMILY}`
      : DEFAULT_FONT_FAMILY;
    this.setFontPx(font.px || DEFAULT_FONT_PX);
    this.onMode = null; // (modeName) => void — main.js's virtual-keyboard hook

    this.cols = 0;
    this.rows = 0;
    this.cells = []; // rows × cols of { text, hl }
    this.attrs = new Map([[0, {}]]);
    this.defaultFg = 0xffffff;
    this.defaultBg = 0x000000;
    this.defaultSp = 0xff0000;
    this.cursor = { row: 0, col: 0 };
    this.busy = false;
    this.modeInfo = [];
    this.modeIdx = 0;
    this.images = new Map(); // id -> { bitmap, cols, rows, scaled }
  }

  // A transmitted image (id from the graphics escape, bitmap already
  // decoded). cols/rows are its virtual-placement cell box; when the escape
  // carried none, size it naturally at the current cell metrics.
  setImage(id, bitmap, cols, rows) {
    if (!cols) cols = Math.max(1, Math.ceil(bitmap.width / this.cellW));
    if (!rows) rows = Math.max(1, Math.ceil(bitmap.height / this.cellH));
    this.images.set(id, { bitmap, cols, rows, scaled: null });
    if (this.cols > 0) this.draw();
  }

  deleteImage(id) {
    if (this.images.delete(id) && this.cols > 0) this.draw();
  }

  // The image pre-scaled to its cell box at the current metrics (recomputed
  // after font/dpr changes): an offscreen canvas of cols*cellW x rows*cellH
  // device pixels, the image letterboxed into it — per-cell tiles then blit
  // 1:1 slices out of it.
  scaledImage(img) {
    const { cellW, cellH, dpr } = this;
    const s = img.scaled;
    if (s && s.cellW === cellW && s.cellH === cellH && s.dpr === dpr) return s.canvas;
    const w = Math.max(1, Math.round(img.cols * cellW * dpr));
    const h = Math.max(1, Math.round(img.rows * cellH * dpr));
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement("canvas"), { width: w, height: h });
    const ctx = canvas.getContext("2d");
    const fit = fitRect(img.bitmap.width, img.bitmap.height, w, h);
    ctx.drawImage(img.bitmap, fit.x, fit.y, fit.w, fit.h);
    img.scaled = { canvas, cellW, cellH, dpr };
    return canvas;
  }

  // Paint the image tile a placeholder cell addresses, or nothing when its
  // image has not arrived (still decoding, or never transmitted) — a skipped
  // cell beats a tofu glyph either way. Returns the resolved image column
  // (for left-to-right col inference) or null.
  drawImageCell(ph, fg, x, y, inferredCol) {
    const id = ((ph.idMsb << 24) | (fg & 0xffffff)) >>> 0;
    const col = ph.col !== null ? ph.col : inferredCol;
    const img = this.images.get(id);
    if (!img || col === null || col >= img.cols || ph.row >= img.rows) return col;
    const src = this.scaledImage(img);
    const sw = src.width / img.cols;
    const sh = src.height / img.rows;
    const { cellW, cellH } = this;
    this.ctx.drawImage(src, col * sw, ph.row * sh, sw, sh, x * cellW, y * cellH, cellW, cellH);
    return col;
  }

  // (Re)compute cell metrics for a font size. Called mid-session by
  // pinch-zoom: the caller re-fits and nvim_ui_try_resize's afterwards, but
  // the canvas is resized (and redrawn at the old grid size) NOW — if the new
  // cols/rows come out equal, no grid_resize event will arrive to do it.
  setFontPx(px) {
    this.fontPx = px;
    this.ctx.font = `${px}px ${this.fontFamily}`;
    const m = this.ctx.measureText("M");
    this.cellW = Math.ceil(m.width);
    const ascent = m.fontBoundingBoxAscent ?? px * 0.8;
    const descent = m.fontBoundingBoxDescent ?? px * 0.25;
    this.cellH = Math.ceil(ascent + descent);
    this.baseline = Math.ceil(ascent);
    if (this.cols > 0 && this.rows > 0) {
      this.sizeCanvas();
      this.draw();
    }
  }

  sizeCanvas() {
    const cssW = this.cols * this.cellW;
    const cssH = this.rows * this.cellH;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // cols/rows that fit the viewport wrapper; what nvim_ui_attach should use.
  // (Measure the parent, not the canvas: before the first grid_resize the
  // canvas still has its default 300×150 intrinsic size.)
  fitSize() {
    const rect = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    return {
      cols: Math.max(20, Math.floor(rect.width / this.cellW)),
      rows: Math.max(5, Math.floor(rect.height / this.cellH)),
    };
  }

  // One ui event batch: [[name, args...], ...] where each entry carries the
  // event name followed by one or more argument tuples.
  handleRedraw(batch) {
    for (const [name, ...calls] of batch) {
      const handler = this[`ev_${name}`];
      if (handler === undefined) continue;
      for (const args of calls) handler.call(this, ...args);
    }
  }

  ev_grid_resize(grid, cols, rows) {
    if (grid !== 1) return;
    const old = this.cells;
    this.cols = cols;
    this.rows = rows;
    this.cells = Array.from({ length: rows }, (_, y) =>
      Array.from({ length: cols }, (_, x) => old[y]?.[x] ?? { text: " ", hl: 0 })
    );
    this.sizeCanvas();
  }

  ev_default_colors_set(fg, bg, sp) {
    if (fg >= 0) this.defaultFg = fg;
    if (bg >= 0) this.defaultBg = bg;
    if (sp >= 0) this.defaultSp = sp;
  }

  ev_hl_attr_define(id, rgbAttrs) {
    this.attrs.set(id, rgbAttrs);
  }

  ev_grid_line(grid, row, colStart, cells) {
    if (grid !== 1 || row >= this.rows) return;
    const line = this.cells[row];
    let col = colStart;
    let hl = 0;
    for (const cell of cells) {
      const text = cell[0];
      if (cell.length > 1) hl = cell[1];
      const repeat = cell.length > 2 ? cell[2] : 1;
      for (let i = 0; i < repeat && col < this.cols; i++, col++) {
        line[col] = { text, hl };
      }
    }
  }

  ev_grid_clear(grid) {
    if (grid !== 1) return;
    for (const line of this.cells) {
      for (let x = 0; x < this.cols; x++) line[x] = { text: " ", hl: 0 };
    }
  }

  ev_grid_scroll(grid, top, bot, left, right, rows) {
    if (grid !== 1) return;
    if (rows > 0) {
      for (let y = top; y < bot - rows; y++) {
        for (let x = left; x < right; x++) this.cells[y][x] = this.cells[y + rows][x];
      }
    } else if (rows < 0) {
      for (let y = bot - 1; y >= top - rows; y--) {
        for (let x = left; x < right; x++) this.cells[y][x] = this.cells[y + rows][x];
      }
    }
  }

  ev_grid_cursor_goto(grid, row, col) {
    if (grid !== 1) return;
    this.cursor = { row, col };
  }

  ev_mode_info_set(cursorStyleEnabled, modeInfo) {
    this.modeInfo = modeInfo;
  }

  ev_mode_change(mode, modeIdx) {
    this.modeIdx = modeIdx;
    if (this.onMode) this.onMode(mode);
  }

  ev_busy_start() { this.busy = true; }
  ev_busy_stop() { this.busy = false; }

  ev_flush() {
    this.draw();
  }

  resolve(hlId) {
    const a = this.attrs.get(hlId) ?? {};
    let fg = a.foreground ?? this.defaultFg;
    let bg = a.background ?? this.defaultBg;
    if (a.reverse) [fg, bg] = [bg, fg];
    return { fg, bg, sp: a.special ?? this.defaultSp, attrs: a };
  }

  draw() {
    const { ctx, cellW, cellH } = this;
    ctx.fillStyle = cssColor(this.defaultBg);
    ctx.fillRect(0, 0, this.cols * cellW, this.rows * cellH);
    ctx.textBaseline = "alphabetic";

    for (let y = 0; y < this.rows; y++) {
      const line = this.cells[y];
      // backgrounds first (run-length batched)
      for (let x = 0; x < this.cols; ) {
        const { bg } = this.resolve(line[x].hl);
        let end = x + 1;
        while (end < this.cols && this.resolve(line[end].hl).bg === bg) end++;
        if (bg !== this.defaultBg) {
          ctx.fillStyle = cssColor(bg);
          ctx.fillRect(x * cellW, y * cellH, (end - x) * cellW, cellH);
        }
        x = end;
      }
      // glyphs + decorations
      let phCol = null; // last image column in this row, for col inference
      for (let x = 0; x < this.cols; x++) {
        const cell = line[x];
        const { fg, sp, attrs } = this.resolve(cell.hl);
        if (cell.text.charCodeAt(0) === PLACEHOLDER_LEAD) {
          const ph = decodePlaceholder(cell.text);
          if (ph) {
            const col = this.drawImageCell(ph, fg, x, y, phCol === null ? 0 : phCol + 1);
            phCol = col;
            continue;
          }
        }
        phCol = null;
        if (cell.text !== " " && cell.text !== "") {
          ctx.font = `${attrs.italic ? "italic " : ""}${attrs.bold ? "bold " : ""}${this.fontPx}px ${this.fontFamily}`;
          ctx.fillStyle = cssColor(fg);
          ctx.fillText(cell.text, x * cellW, y * cellH + this.baseline);
        }
        if (attrs.underline || attrs.undercurl || attrs.underdouble || attrs.underdotted) {
          ctx.fillStyle = cssColor(attrs.undercurl ? sp : fg);
          ctx.fillRect(x * cellW, y * cellH + cellH - 2, cellW, 1);
        }
        if (attrs.strikethrough) {
          ctx.fillStyle = cssColor(fg);
          ctx.fillRect(x * cellW, y * cellH + Math.floor(cellH / 2), cellW, 1);
        }
      }
    }

    if (!this.busy) this.drawCursor();
  }

  drawCursor() {
    const { row, col } = this.cursor;
    if (row >= this.rows || col >= this.cols) return;
    const info = this.modeInfo[this.modeIdx] ?? {};
    const shape = info.cursor_shape ?? "block";
    const pct = info.cell_percentage > 0 ? info.cell_percentage / 100 : 1;
    const { ctx, cellW, cellH } = this;
    const x = col * cellW;
    const y = row * cellH;

    if (shape === "block") {
      const cell = this.cells[row][col];
      const { fg, bg } = this.resolve(cell.hl);
      // over an image cell the tile stays on top (as in kitty, where
      // placements draw above the cursor); the fg block would be a random
      // id-derived color and the "glyph" a tofu cluster
      if (cell.text.charCodeAt(0) === PLACEHOLDER_LEAD) {
        const ph = decodePlaceholder(cell.text);
        if (ph) {
          this.drawImageCell(ph, fg, col, row, null);
          return;
        }
      }
      ctx.fillStyle = cssColor(fg);
      ctx.fillRect(x, y, cellW, cellH);
      if (cell.text !== " " && cell.text !== "") {
        ctx.fillStyle = cssColor(bg);
        ctx.font = `${this.fontPx}px ${this.fontFamily}`;
        ctx.fillText(cell.text, x, y + this.baseline);
      }
    } else if (shape === "vertical") {
      ctx.fillStyle = cssColor(this.defaultFg);
      ctx.fillRect(x, y, Math.max(1, Math.round(cellW * pct)), cellH);
    } else {
      const h = Math.max(1, Math.round(cellH * pct));
      ctx.fillStyle = cssColor(this.defaultFg);
      ctx.fillRect(x, y + cellH - h, cellW, h);
    }
  }
}
