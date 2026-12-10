// @ts-check
/**
 * Board view: draws a puzzle in an original pixel-art style and turns taps,
 * clicks and key presses into "act on this cell" requests.
 *
 * It holds no rules. The controller decides what a tap means, asks the engine
 * whether the move is legal, and hands the new board back to be drawn.
 *
 * Wide boards on narrow screens are not shrunk to fit. When a cell would be
 * smaller than COMFORT, the grid keeps cells between COMFORT and ZOOM_CELL
 * (as the window height allows) and pans sideways inside its frame; the row
 * guides stay fixed at the left, and an overview strip above shows the whole
 * board and where the frame is. A move happens on
 * release (the click), so dragging to pan can never place a spacer.
 */
import { GAP, scoreBoard } from '../engine/engine.js';

/** Brick types: a colour and a shape each, so they never rely on colour alone. */
export const BRICKS = {
  A: { color: '#e8674a', name: 'circle', glyph: ['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'] },
  C: { color: '#35b5c8', name: 'diamond', glyph: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'] },
  G: { color: '#9a7be0', name: 'triangle', glyph: ['...#...', '...#...', '..###..', '..###..', '.#####.', '.#####.', '#######'] },
  T: { color: '#e6bf3f', name: 'cross', glyph: ['..###..', '..###..', '#######', '#######', '#######', '..###..', '..###..'] },
};

/** Smallest cell, in CSS pixels, that is treated as comfortable to tap. */
export const COMFORT = 30;
/** Largest cell size used when the board pans instead of shrinking. */
export const ZOOM_CELL = 36;

const INK = '#0c0d14';
const PANEL = '#171a26';
const ROW_ALT = '#1c2030';
const CELL_LINE = '#20243a';
const UNLIT = '#2b3047';
const UNLIT_EDGE = '#3a4060';
const TOKEN = '#c9cde0';
const GOLD = '#f2b33d';

/** @param {string} hex @param {string} other @param {number} t */
function blend(hex, other, t) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(other.slice(1), 16);
  const ch = (/** @type {number} */ shift) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

/**
 * Draw one brick.
 * @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} s cell size
 * @param {keyof typeof BRICKS} type @param {{ lit?: boolean }} [o]
 */
export function drawBrick(g, x, y, s, type, o = {}) {
  const def = BRICKS[type];
  if (!def) return;
  const u = Math.max(1, Math.round(s / 16)); // one "pixel" of the sprite
  const m = u;
  const w = s - 2 * m;
  const bx = x + m;
  const by = y + m;
  const lit = o.lit !== false;
  g.fillStyle = INK;
  g.fillRect(bx - u, by - u, w + 2 * u, w + 2 * u);
  g.fillStyle = lit ? def.color : UNLIT;
  g.fillRect(bx, by, w, w);
  g.fillStyle = lit ? blend(def.color, '#ffffff', 0.38) : UNLIT_EDGE;
  g.fillRect(bx, by, w, u);
  g.fillRect(bx, by, u, w);
  g.fillStyle = lit ? blend(def.color, '#000000', 0.32) : '#1e2236';
  g.fillRect(bx, by + w - 2 * u, w, 2 * u);
  g.fillRect(bx + w - u, by, u, w);
  const room = w - 4 * u;
  const k = Math.max(1, Math.floor(room / 7));
  const gx = bx + Math.floor((w - 7 * k) / 2);
  const gy = by + Math.floor((w - 7 * k) / 2) - (k > 1 ? Math.floor(u / 2) : 0);
  g.fillStyle = lit ? '#fff8e8' : blend(def.color, '#12141d', 0.15);
  for (let r = 0; r < 7; r++) {
    const row = def.glyph[r];
    let c = 0;
    while (c < 7) {
      if (row[c] !== '#') {
        c++;
        continue;
      }
      let e = c;
      while (e < 7 && row[e] === '#') e++;
      g.fillRect(gx + c * k, gy + r * k, (e - c) * k, k);
      c = e;
    }
  }
}

/** Draw a spacer token. @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} s @param {number} [alpha] */
export function drawToken(g, x, y, s, alpha = 1) {
  const u = Math.max(1, Math.round(s / 16));
  const inset = 2 * u;
  const w = s - 2 * inset;
  g.globalAlpha = alpha;
  g.fillStyle = INK;
  g.fillRect(x + inset - u, y + inset - u, w + 2 * u, w + 2 * u);
  g.fillStyle = TOKEN;
  g.fillRect(x + inset, y + inset, w, w);
  g.fillStyle = '#1b1e2b';
  g.fillRect(x + inset + u, y + inset + u, w - 2 * u, w - 2 * u);
  g.fillStyle = TOKEN;
  const bar = Math.max(u, Math.floor(w / 7));
  g.fillRect(x + inset + Math.floor(w * 0.28), y + Math.floor(s / 2) - Math.floor(bar / 2), Math.ceil(w * 0.44), bar);
  g.globalAlpha = 1;
}

/**
 * @typedef {Object} CellInfo
 * @property {number} col
 * @property {number} row
 * @property {'brick' | 'gap' | 'empty'} kind
 * @property {string | null} type        Brick type letter, or null.
 * @property {string} guide              Accepted brick types for the row ('' when the row has no guide).
 * @property {boolean} lit               True when the brick scores where it sits.
 */

/** @param {string} tag @param {string} cls @returns {any} */
function el(tag, cls) {
  const node = document.createElement(tag);
  node.className = cls;
  return node;
}

export class BoardView {
  /**
   * @param {HTMLElement} mount
   * @param {{ onAct: (cell: CellInfo) => void, onSelect?: (cell: CellInfo | null, via: 'pointer' | 'keyboard') => void,
   *           onKey?: (e: KeyboardEvent) => boolean, reducedMotion?: boolean, maxHeight?: () => number }} opts
   */
  constructor(mount, opts) {
    this.mount = mount;
    this.opts = opts;
    /** @type {HTMLCanvasElement} */ this.mini = el('canvas', 'board-mini');
    /** @type {HTMLCanvasElement} */ this.guides = el('canvas', 'board-guides');
    /** @type {HTMLCanvasElement} */ this.canvas = el('canvas', 'board');
    /** @type {HTMLElement} */ this.scroll = el('div', 'board-scroll');
    /** @type {HTMLElement} */ this.root = el('div', 'board-frame');
    this.miniLabel = el('div', 'board-mini-label');
    this.miniLabel.textContent = 'Whole board. Drag it or swipe the bricks.';
    const row = el('div', 'board-row');
    this.mini.setAttribute('aria-hidden', 'true');
    this.guides.setAttribute('aria-hidden', 'true');
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', 'Puzzle board. Arrow keys move the selection. Enter or Space slides a spacer under the selected brick, or takes a selected spacer back.');
    this.scroll.append(this.canvas);
    row.append(this.guides, this.scroll);
    this.root.append(this.miniLabel, this.mini, row);
    mount.append(this.root);

    this.g = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    this.gg = /** @type {CanvasRenderingContext2D} */ (this.guides.getContext('2d'));
    this.gm = /** @type {CanvasRenderingContext2D} */ (this.mini.getContext('2d'));
    /** @type {import('../engine/engine.js').Puzzle | null} */ this.puzzle = null;
    /** @type {string[]} */ this.board = [];
    this.cell = 32;
    this.zoomed = false;
    this.miniCell = 6;
    /** @type {{ col: number, row: number } | null} */ this.hover = null;
    /** @type {{ col: number, row: number } | null} */ this.cursor = null;
    /** @type {{ col: number, row: number } | null} */ this.hint = null;
    /** @type {{ col: number, pos: number, dir: 1 | -1, t0: number } | null} */ this.slide = null;
    /** @type {{ rows: Set<number>, t0: number } | null} */ this.flash = null;
    /** @type {{ col: number, t0: number } | null} */ this.shakeAnim = null;
    this.locked = false;
    this.raf = 0;
    this.pulseT0 = performance.now();
    /** @type {Set<number>} */ this.fullRows = new Set();

    this.canvas.addEventListener('pointermove', (e) => this.onHover(e));
    this.canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.requestDraw();
    });
    // Acting on the click (release) means a drag that pans the board is never a move.
    this.canvas.addEventListener('click', (e) => this.onClick(e));
    this.canvas.addEventListener('keydown', (e) => this.onKey(e));
    this.canvas.addEventListener('focus', () => this.requestDraw());
    this.canvas.addEventListener('blur', () => this.requestDraw());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.scroll.addEventListener('scroll', () => this.drawMini(), { passive: true });
    const panTo = (/** @type {PointerEvent} */ e) => {
      const rect = this.mini.getBoundingClientRect();
      const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
      this.scroll.scrollLeft = frac * this.scroll.scrollWidth - this.scroll.clientWidth / 2;
    };
    this.mini.addEventListener('pointerdown', (e) => {
      this.mini.setPointerCapture(e.pointerId);
      panTo(e);
    });
    this.mini.addEventListener('pointermove', (e) => {
      if (e.buttons || e.pointerType === 'touch') panTo(e);
    });
  }

  /** @param {import('../engine/engine.js').Puzzle} puzzle @param {string[]} board */
  setPuzzle(puzzle, board) {
    this.puzzle = puzzle;
    this.board = board;
    this.fullRows = new Set(scoreBoard(puzzle.guides, board).fullRows);
    this.slide = null;
    this.flash = null;
    this.cursor = null;
    this.canvas.dataset.board = board.join(',');
    this.layout();
  }

  /**
   * Show a new board. `move` (if given) animates the column that changed.
   * @param {string[]} board @param {{ col: number, pos: number, op: '+' | '-' }} [move]
   */
  setBoard(board, move) {
    if (!this.puzzle) return;
    this.board = board;
    this.canvas.dataset.board = board.join(','); // hook for automated checks: the board on screen
    const full = new Set(scoreBoard(this.puzzle.guides, board).fullRows);
    const fresh = [...full].filter((r) => !this.fullRows.has(r));
    this.fullRows = full;
    const now = performance.now();
    if (move && !this.opts.reducedMotion) this.slide = { col: move.col, pos: move.pos, dir: move.op === '+' ? 1 : -1, t0: now };
    if (fresh.length && !this.opts.reducedMotion) this.flash = { rows: new Set(fresh), t0: now };
    if (this.cursor) {
      // Keep the selection on a real cell after the column changed height.
      const height = (board[this.cursor.col] || '').length;
      this.cursor = { col: this.cursor.col, row: Math.max(0, Math.min(height - 1, this.cursor.row)) };
    }
    this.requestDraw();
  }

  /** @param {{ col: number, row: number } | null} cell */
  setHint(cell) {
    this.hint = cell;
    if (cell) this.ensureVisible(cell.col);
    this.requestDraw();
  }

  /** @param {number} col */
  shake(col) {
    if (this.opts.reducedMotion) return;
    this.shakeAnim = { col, t0: performance.now() };
    this.requestDraw();
  }

  /** @param {HTMLCanvasElement} canvas @param {CanvasRenderingContext2D} g @param {number} w @param {number} h */
  size(canvas, g, w, h) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = false;
  }

  /** Recompute sizes from the space available, then draw. */
  layout() {
    const p = this.puzzle;
    if (!p) return;
    const availW = Math.max(200, this.mount.clientWidth);
    const availH = Math.max(160, this.opts.maxHeight ? this.opts.maxHeight() : 520);
    const n = p.columns.length;
    const rows = p.heightCap;
    const guideCells = 1.75;
    const fitW = Math.floor((availW - 12) / (n + guideCells));
    // Too narrow for cells that are comfortable to tap: keep readable cells and let the grid pan sideways instead.
    this.zoomed = fitW < COMFORT;
    let cell;
    if (this.zoomed) {
      // The overview strip takes a share of the height; the grid gets the rest, within the comfortable range.
      this.miniCell = Math.max(3, Math.min(8, Math.floor((availW - 2) / n), Math.floor((availH * 0.12) / rows)));
      const overview = rows * this.miniCell + 2 + 28;
      cell = Math.max(COMFORT, Math.min(ZOOM_CELL, Math.floor((availH - overview - 6) / rows)));
    } else {
      // A short window never makes cells smaller than is comfortable: the page scrolls instead.
      cell = Math.min(56, fitW, Math.max(COMFORT, Math.floor((availH - 6) / rows)));
    }
    this.cell = cell;
    const guideW = Math.round(cell * guideCells) + 3;
    const gridW = n * cell + 6;
    const gridH = rows * cell + 6;
    this.size(this.guides, this.gg, guideW, gridH);
    this.size(this.canvas, this.g, gridW, gridH);
    this.scroll.style.width = `${Math.min(gridW, availW - guideW - 2)}px`;
    this.root.classList.toggle('board-zoomed', this.zoomed);
    this.mini.hidden = !this.zoomed;
    this.miniLabel.hidden = !this.zoomed;
    if (this.zoomed) this.size(this.mini, this.gm, n * this.miniCell + 2, rows * this.miniCell + 2);
    // Hooks for automated checks: where the cells are.
    this.canvas.dataset.cell = String(cell);
    this.canvas.dataset.cols = String(n);
    this.canvas.dataset.rows = String(rows);
    this.canvas.dataset.zoomed = this.zoomed ? '1' : '0';
    this.requestDraw();
  }

  requestDraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  /** Top-left corner of a cell inside the grid canvas. @param {number} col @param {number} row */
  cellXY(col, row) {
    const rows = /** @type {import('../engine/engine.js').Puzzle} */ (this.puzzle).heightCap;
    return { x: 3 + col * this.cell, y: 3 + (rows - 1 - row) * this.cell };
  }

  /** Scroll sideways, if needed, so a column is inside the frame. @param {number} col */
  ensureVisible(col) {
    if (!this.zoomed) return;
    const left = 3 + col * this.cell;
    const view = this.scroll;
    if (left < view.scrollLeft + this.cell * 0.5) view.scrollLeft = left - this.cell;
    else if (left + this.cell > view.scrollLeft + view.clientWidth - this.cell * 0.5) view.scrollLeft = left + 2 * this.cell - view.clientWidth;
  }

  /** Where a cell is on screen (after bringing it into view). @param {number} col @param {number} row */
  cellRect(col, row) {
    this.ensureVisible(col);
    const rect = this.canvas.getBoundingClientRect();
    const { x, y } = this.cellXY(col, row);
    return { left: rect.left + x, top: rect.top + y, width: this.cell, height: this.cell };
  }

  /** @param {number} col @param {number} row @returns {CellInfo | null} */
  describe(col, row) {
    const p = this.puzzle;
    if (!p || col < 0 || col >= p.columns.length || row < 0 || row >= p.heightCap) return null;
    const column = this.board[col] || '';
    const guide = p.guides[row] || '';
    if (row >= column.length) return { col, row, kind: 'empty', type: null, guide, lit: false };
    const ch = column[row];
    if (ch === GAP) return { col, row, kind: 'gap', type: null, guide, lit: false };
    return { col, row, kind: 'brick', type: ch, guide, lit: guide.includes(ch) };
  }

  draw() {
    const p = this.puzzle;
    if (!p) return;
    const g = this.g;
    const s = this.cell;
    const n = p.columns.length;
    const rows = p.heightCap;
    const now = performance.now();
    let animating = false;
    const ox = 3;
    const oy = 3;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Board well.
    g.fillStyle = INK;
    g.fillRect(0, 0, n * s + 6, rows * s + 6);
    g.fillStyle = PANEL;
    g.fillRect(ox, oy, n * s, rows * s);
    // Alternate rows are a shade lighter so the eye can follow a guide across a wide board.
    g.fillStyle = ROW_ALT;
    for (let r = 1; r < rows; r += 2) g.fillRect(ox, this.cellXY(0, r).y, n * s, s);

    // Full-row bands sit behind the bricks.
    for (const r of this.fullRows) {
      const { y } = this.cellXY(0, r);
      let alpha = 0.16;
      if (this.flash && this.flash.rows.has(r)) {
        const t = (now - this.flash.t0) / 520;
        if (t < 1) {
          alpha = 0.16 + 0.5 * (1 - t);
          animating = true;
        } else this.flash = null;
      }
      g.fillStyle = `rgba(242,179,61,${alpha})`;
      g.fillRect(ox, y, n * s, s);
    }

    // The stack that would move if the pointed-at or selected cell were used.
    const focusCell = this.hover || this.cursor;
    const focusInfo = focusCell ? this.describe(focusCell.col, focusCell.row) : null;
    if (focusInfo && focusInfo.kind !== 'empty' && !this.locked) {
      const height = (this.board[focusInfo.col] || '').length;
      const top = this.cellXY(focusInfo.col, height - 1).y;
      const bottom = this.cellXY(focusInfo.col, focusInfo.row).y + s;
      g.fillStyle = 'rgba(255,255,255,0.07)';
      g.fillRect(ox + focusInfo.col * s, top, s, bottom - top);
    }

    // Cell grid.
    g.fillStyle = CELL_LINE;
    for (let c = 1; c < n; c++) g.fillRect(ox + c * s, oy, 1, rows * s);
    for (let r = 1; r < rows; r++) g.fillRect(ox, oy + r * s, n * s, 1);

    // Bricks and spacers.
    let slideP = 1;
    if (this.slide) {
      const t = (now - this.slide.t0) / 130;
      if (t >= 1) this.slide = null;
      else {
        slideP = 1 - Math.pow(1 - t, 3);
        animating = true;
      }
    }
    let shakeX = 0;
    if (this.shakeAnim) {
      const t = (now - this.shakeAnim.t0) / 260;
      if (t >= 1) this.shakeAnim = null;
      else {
        shakeX = Math.round(Math.sin(t * Math.PI * 6) * (1 - t) * Math.max(2, s * 0.12));
        animating = true;
      }
    }
    for (let c = 0; c < n; c++) {
      const col = this.board[c] || '';
      const dx = this.shakeAnim && this.shakeAnim.col === c ? shakeX : 0;
      for (let r = 0; r < col.length; r++) {
        const ch = col[r];
        let { x, y } = this.cellXY(c, r);
        x += dx;
        let alpha = 1;
        if (this.slide && this.slide.col === c) {
          if (this.slide.dir === 1) {
            if (r > this.slide.pos) y += Math.round((1 - slideP) * s);
            else if (r === this.slide.pos) alpha = slideP;
          } else if (r >= this.slide.pos) y -= Math.round((1 - slideP) * s);
        }
        if (ch === GAP) drawToken(g, x, y, s, alpha);
        else drawBrick(g, x, y, s, /** @type {any} */ (ch), { lit: (p.guides[r] || '').includes(ch) });
      }
    }

    // Gold caps mark each full row at the right edge.
    g.fillStyle = GOLD;
    for (const r of this.fullRows) g.fillRect(ox + n * s, this.cellXY(0, r).y + 2, 3, s - 4);

    // Pointer hover, selection and tutorial marker.
    const ring = (/** @type {{ col: number, row: number }} */ cell, /** @type {string} */ color, /** @type {number} */ wdt) => {
      const { x, y } = this.cellXY(cell.col, cell.row);
      g.fillStyle = color;
      g.fillRect(x, y, s, wdt);
      g.fillRect(x, y + s - wdt, s, wdt);
      g.fillRect(x, y, wdt, s);
      g.fillRect(x + s - wdt, y, wdt, s);
    };
    const u = Math.max(1, Math.round(s / 16));
    if (this.hover && !this.locked) ring(this.hover, 'rgba(255,255,255,0.6)', u);
    if (this.cursor) {
      // Keyboard focus gets a heavy white ring with a dark edge; a pointer selection a thin one.
      const focused = document.activeElement === this.canvas;
      if (focused) {
        ring(this.cursor, INK, Math.max(3, 2 * u + 1));
        ring(this.cursor, '#ffffff', Math.max(2, 2 * u));
      } else ring(this.cursor, 'rgba(255,255,255,0.85)', u);
    }
    if (this.hint) {
      const pulse = this.opts.reducedMotion ? 1 : 0.5 + 0.5 * Math.sin((now - this.pulseT0) / 180);
      const w = Math.max(2, 2 * u);
      ring(this.hint, `rgba(242,179,61,${0.6 + 0.4 * pulse})`, w);
      const { x, y } = this.cellXY(this.hint.col, this.hint.row);
      const grow = Math.round(pulse * Math.max(2, s * 0.1));
      g.fillStyle = `rgba(255,255,255,${0.25 + 0.55 * pulse})`;
      g.fillRect(x - grow - w, y - grow - w, s + 2 * (grow + w), w);
      g.fillRect(x - grow - w, y + s + grow, s + 2 * (grow + w), w);
      g.fillRect(x - grow - w, y - grow, w, s + 2 * grow);
      g.fillRect(x + s + grow, y - grow, w, s + 2 * grow);
      if (!this.opts.reducedMotion) animating = true;
    }

    this.drawGuides(focusInfo);
    this.drawMini();
    if (animating) this.requestDraw();
  }

  /** Guides: the brick types that score in each row. @param {CellInfo | null} focus */
  drawGuides(focus) {
    const p = /** @type {import('../engine/engine.js').Puzzle} */ (this.puzzle);
    const g = this.gg;
    const s = this.cell;
    const rows = p.heightCap;
    const w = this.guides.clientWidth || Math.round(s * 1.75) + 3;
    const mini = Math.max(8, Math.round(s * 0.74));
    g.clearRect(0, 0, this.guides.width, this.guides.height);
    g.fillStyle = INK;
    g.fillRect(0, 0, w, rows * s + 6);
    for (let r = 0; r < rows; r++) {
      const y = this.cellXY(0, r).y;
      const guide = p.guides[r] || '';
      const full = this.fullRows.has(r);
      const selected = !!focus && focus.row === r;
      g.fillStyle = full ? '#3a2f1a' : selected ? '#2f3550' : r % 2 ? '#222638' : '#1b1e2b';
      g.fillRect(3, y + 1, w - 6, s - 2);
      if (!guide) {
        g.fillStyle = '#2a2f45';
        g.fillRect(Math.round(w / 2) - Math.round(s * 0.18), y + Math.round(s / 2) - 1, Math.round(s * 0.36), 2);
        continue;
      }
      const gap = Math.max(1, Math.round(s * 0.06));
      const total = guide.length * mini + (guide.length - 1) * gap;
      let x = Math.round((w - 4 - total) / 2);
      for (const ch of guide) {
        drawBrick(g, x, y + Math.round((s - mini) / 2), mini, /** @type {any} */ (ch), { lit: true });
        x += mini + gap;
      }
      // Pointer from the guide into its row.
      g.fillStyle = full ? GOLD : selected ? '#c9cde0' : '#3a4060';
      const a = Math.max(2, Math.round(s * 0.09));
      const ay = y + Math.round(s / 2);
      g.fillRect(w - 3 - a, ay - a, a, 2 * a);
      g.fillRect(w - 3, ay - Math.ceil(a / 2), Math.ceil(a / 2), a);
    }
  }

  /** Overview strip: the whole board in miniature, with the part in the frame outlined. */
  drawMini() {
    const p = this.puzzle;
    if (!p || !this.zoomed) return;
    const g = this.gm;
    const m = this.miniCell;
    const n = p.columns.length;
    const rows = p.heightCap;
    g.clearRect(0, 0, this.mini.width, this.mini.height);
    g.fillStyle = INK;
    g.fillRect(0, 0, n * m + 2, rows * m + 2);
    g.fillStyle = PANEL;
    g.fillRect(1, 1, n * m, rows * m);
    for (const r of this.fullRows) {
      g.fillStyle = 'rgba(242,179,61,0.3)';
      g.fillRect(1, 1 + (rows - 1 - r) * m, n * m, m);
    }
    for (let c = 0; c < n; c++) {
      const col = this.board[c] || '';
      for (let r = 0; r < col.length; r++) {
        const ch = col[r];
        const x = 1 + c * m;
        const y = 1 + (rows - 1 - r) * m;
        if (ch === GAP) {
          g.fillStyle = TOKEN;
          g.fillRect(x + 1, y + Math.floor(m / 2) - 1, m - 2, 2);
        } else {
          const lit = (p.guides[r] || '').includes(ch);
          g.fillStyle = lit ? BRICKS[/** @type {keyof typeof BRICKS} */ (ch)].color : UNLIT_EDGE;
          g.fillRect(x + 1, y + 1, m - 1, m - 1);
        }
      }
    }
    // The part of the board currently inside the frame.
    const total = Math.max(1, this.scroll.scrollWidth);
    const x0 = 1 + (this.scroll.scrollLeft / total) * n * m;
    const w = Math.min(n * m, (this.scroll.clientWidth / total) * n * m);
    g.fillStyle = GOLD;
    g.fillRect(x0, 0, w, 2);
    g.fillRect(x0, rows * m, w, 2);
    g.fillRect(x0, 0, 2, rows * m + 2);
    g.fillRect(x0 + w - 2, 0, 2, rows * m + 2);
  }

  /** @param {number} clientX @param {number} clientY */
  cellAt(clientX, clientY) {
    const p = this.puzzle;
    if (!p) return null;
    const rect = this.canvas.getBoundingClientRect();
    const col = Math.floor((clientX - rect.left - 3) / this.cell);
    const row = p.heightCap - 1 - Math.floor((clientY - rect.top - 3) / this.cell);
    return this.describe(col, row);
  }

  /** @param {PointerEvent} e */
  onHover(e) {
    if (e.pointerType !== 'mouse') return;
    const cell = this.cellAt(e.clientX, e.clientY);
    const target = cell && cell.kind !== 'empty' ? cell : null;
    const same = target && this.hover && target.col === this.hover.col && target.row === this.hover.row;
    if (same || (!target && !this.hover)) return;
    this.hover = target;
    this.canvas.style.cursor = target && !this.locked ? 'pointer' : 'default';
    this.requestDraw();
  }

  /** @param {MouseEvent} e */
  onClick(e) {
    const cell = this.cellAt(e.clientX, e.clientY);
    if (!cell || cell.kind === 'empty') return;
    this.cursor = { col: cell.col, row: cell.row };
    this.opts.onSelect?.(cell, 'pointer');
    this.requestDraw();
    if (!this.locked) this.opts.onAct(cell);
  }

  /** Move the selection (used by keys and by the controller after a move). @param {number} col @param {number} row @param {'pointer' | 'keyboard'} via */
  select(col, row, via) {
    const p = this.puzzle;
    if (!p) return;
    const c = Math.max(0, Math.min(p.columns.length - 1, col));
    const height = (this.board[c] || '').length;
    const r = Math.max(0, Math.min(Math.max(0, height - 1), row));
    this.cursor = { col: c, row: r };
    this.ensureVisible(c);
    this.opts.onSelect?.(this.describe(c, r), via);
    this.requestDraw();
  }

  /** @param {KeyboardEvent} e */
  onKey(e) {
    const p = this.puzzle;
    if (!p) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const cur = this.cursor || { col: 0, row: 0 };
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (step) {
      e.preventDefault();
      // The first arrow press only reveals the selection where it already is.
      if (!this.cursor) this.select(0, 0, 'keyboard');
      else this.select(cur.col + step[0], cur.row + step[1], 'keyboard');
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (this.locked) return;
      if (!this.cursor) return this.select(0, 0, 'keyboard');
      const info = this.describe(cur.col, cur.row);
      if (info && info.kind !== 'empty') this.opts.onAct(info);
      return;
    }
    if (this.opts.onKey?.(e)) e.preventDefault();
  }
}
