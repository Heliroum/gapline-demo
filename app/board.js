// @ts-check
/**
 * Board view: draws a puzzle on a canvas in an original pixel-art style and
 * turns taps, clicks and key presses into "act on this cell" requests.
 *
 * It holds no rules. The controller decides what a tap means, asks the engine
 * whether the move is legal, and hands the new board back to be drawn.
 */
import { GAP, scoreBoard } from '../engine/engine.js';

/** Brick types: a colour and a shape each, so they never rely on colour alone. */
export const BRICKS = {
  A: { color: '#e8674a', name: 'circle', glyph: ['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'] },
  C: { color: '#35b5c8', name: 'diamond', glyph: ['...#...', '..###..', '.#####.', '#######', '.#####.', '..###..', '...#...'] },
  G: { color: '#9a7be0', name: 'triangle', glyph: ['...#...', '...#...', '..###..', '..###..', '.#####.', '.#####.', '#######'] },
  T: { color: '#e6bf3f', name: 'cross', glyph: ['..###..', '..###..', '#######', '#######', '#######', '..###..', '..###..'] },
};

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
 * @param {keyof typeof BRICKS} type @param {{ lit?: boolean, scale?: number }} [o]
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
  // Outline, body, bevel.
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
  // Shape.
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

export class BoardView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ onAct: (cell: { col: number, row: number, kind: 'brick' | 'gap' }) => void, reducedMotion?: boolean, maxHeight?: () => number }} opts
   */
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.opts = opts;
    this.g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    /** @type {import('../engine/engine.js').Puzzle | null} */ this.puzzle = null;
    /** @type {string[]} */ this.board = [];
    this.cell = 32;
    this.guideW = 0;
    this.ox = 0;
    this.oy = 0;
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

    canvas.addEventListener('pointerdown', (e) => this.onPointer(e, true));
    canvas.addEventListener('pointermove', (e) => this.onPointer(e, false));
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.requestDraw();
    });
    canvas.addEventListener('keydown', (e) => this.onKey(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** @param {import('../engine/engine.js').Puzzle} puzzle @param {string[]} board */
  setPuzzle(puzzle, board) {
    this.puzzle = puzzle;
    this.board = board;
    this.fullRows = new Set(scoreBoard(puzzle.guides, board).fullRows);
    this.slide = null;
    this.flash = null;
    this.cursor = null;
    this.layout();
  }

  /**
   * Show a new board. `move` (if given) animates the column that changed.
   * @param {string[]} board @param {{ col: number, pos: number, op: '+' | '-' }} [move]
   */
  setBoard(board, move) {
    if (!this.puzzle) return;
    this.board = board;
    const full = new Set(scoreBoard(this.puzzle.guides, board).fullRows);
    const fresh = [...full].filter((r) => !this.fullRows.has(r));
    this.fullRows = full;
    const now = performance.now();
    if (move && !this.opts.reducedMotion) this.slide = { col: move.col, pos: move.pos, dir: move.op === '+' ? 1 : -1, t0: now };
    if (fresh.length && !this.opts.reducedMotion) this.flash = { rows: new Set(fresh), t0: now };
    this.requestDraw();
  }

  /** @param {{ col: number, row: number } | null} cell */
  setHint(cell) {
    this.hint = cell;
    this.requestDraw();
  }

  /** @param {number} col */
  shake(col) {
    if (this.opts.reducedMotion) return;
    this.shakeAnim = { col, t0: performance.now() };
    this.requestDraw();
  }

  /** Recompute sizes from the space available, then draw. */
  layout() {
    if (!this.puzzle) return;
    const parent = /** @type {HTMLElement} */ (this.canvas.parentElement);
    const availW = Math.max(200, parent.clientWidth);
    const availH = Math.max(160, this.opts.maxHeight ? this.opts.maxHeight() : 520);
    const n = this.puzzle.columns.length;
    const rows = this.puzzle.heightCap;
    const guideCells = 1.75;
    const cell = Math.max(12, Math.min(56, Math.floor(Math.min((availW - 6) / (n + guideCells + 0.25), (availH - 6) / rows))));
    this.cell = cell;
    this.guideW = Math.round(cell * guideCells);
    const w = this.guideW + Math.round(cell * 0.25) + n * cell + 6;
    const h = rows * cell + 6;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.g.imageSmoothingEnabled = false;
    this.ox = 3 + this.guideW + Math.round(cell * 0.25);
    this.oy = 3;
    this.requestDraw();
  }

  requestDraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  /** @param {number} col @param {number} row */
  cellXY(col, row) {
    const rows = /** @type {import('../engine/engine.js').Puzzle} */ (this.puzzle).heightCap;
    return { x: this.ox + col * this.cell, y: this.oy + (rows - 1 - row) * this.cell };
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
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Board well.
    g.fillStyle = INK;
    g.fillRect(this.ox - 3, this.oy - 3, n * s + 6, rows * s + 6);
    g.fillStyle = PANEL;
    g.fillRect(this.ox, this.oy, n * s, rows * s);
    // Alternate rows are a shade lighter so the eye can follow a guide across a wide board.
    g.fillStyle = ROW_ALT;
    for (let r = 1; r < rows; r += 2) g.fillRect(this.ox, this.cellXY(0, r).y, n * s, s);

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
      g.fillRect(this.ox, y, n * s, s);
    }

    // Cell grid.
    g.fillStyle = CELL_LINE;
    for (let c = 1; c < n; c++) g.fillRect(this.ox + c * s, this.oy, 1, rows * s);
    for (let r = 1; r < rows; r++) g.fillRect(this.ox, this.oy + r * s, n * s, 1);

    // Guides: the brick types that score in each row.
    const gx = 3;
    const mini = Math.max(8, Math.round(s * 0.74));
    for (let r = 0; r < rows; r++) {
      const { y } = this.cellXY(0, r);
      const guide = p.guides[r] || '';
      const full = this.fullRows.has(r);
      g.fillStyle = INK;
      g.fillRect(gx - 3, y, this.guideW + 3, s);
      g.fillStyle = full ? '#3a2f1a' : r % 2 ? '#222638' : '#1b1e2b';
      g.fillRect(gx, y + 1, this.guideW - 2, s - 2);
      if (!guide) {
        g.fillStyle = '#2a2f45';
        g.fillRect(gx + Math.round(this.guideW / 2) - Math.round(s * 0.18), y + Math.round(s / 2) - 1, Math.round(s * 0.36), 2);
        continue;
      }
      const total = guide.length * mini + (guide.length - 1) * Math.max(1, Math.round(s * 0.06));
      let x = gx + Math.round((this.guideW - 2 - total) / 2);
      for (const ch of guide) {
        drawBrick(g, x, y + Math.round((s - mini) / 2), mini, /** @type {any} */ (ch), { lit: true });
        x += mini + Math.max(1, Math.round(s * 0.06));
      }
      // Pointer from the guide into its row.
      g.fillStyle = full ? GOLD : '#3a4060';
      const ax = gx + this.guideW - 1;
      const ay = y + Math.round(s / 2);
      const a = Math.max(2, Math.round(s * 0.09));
      g.fillRect(ax, ay - a, a, 2 * a);
      g.fillRect(ax + a, ay - Math.ceil(a / 2), Math.ceil(a / 2), a);
    }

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
    for (const r of this.fullRows) {
      const { y } = this.cellXY(0, r);
      g.fillRect(this.ox + n * s, y + 2, 3, s - 4);
    }

    // Pointer hover, keyboard cursor and tutorial hint.
    const ring = (/** @type {{ col: number, row: number }} */ cell, /** @type {string} */ color, /** @type {number} */ wdt) => {
      const { x, y } = this.cellXY(cell.col, cell.row);
      g.fillStyle = color;
      g.fillRect(x, y, s, wdt);
      g.fillRect(x, y + s - wdt, s, wdt);
      g.fillRect(x, y, wdt, s);
      g.fillRect(x + s - wdt, y, wdt, s);
    };
    const u = Math.max(1, Math.round(s / 16));
    if (this.hover && !this.locked) ring(this.hover, 'rgba(255,255,255,0.75)', u);
    if (this.cursor && document.activeElement === this.canvas) ring(this.cursor, '#ffffff', Math.max(2, u));
    if (this.hint) {
      // A pulsing double ring marks the brick the tutorial is asking for.
      const pulse = 0.5 + 0.5 * Math.sin((now - this.pulseT0) / 180);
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

    if (animating) this.requestDraw();
  }

  /** @param {number} clientX @param {number} clientY */
  cellAt(clientX, clientY) {
    const p = this.puzzle;
    if (!p) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left - this.ox;
    const y = clientY - rect.top - this.oy;
    const col = Math.floor(x / this.cell);
    const row = p.heightCap - 1 - Math.floor(y / this.cell);
    if (col < 0 || col >= p.columns.length || row < 0 || row >= p.heightCap) return null;
    const column = this.board[col] || '';
    if (row >= column.length) return null;
    return { col, row, kind: /** @type {'brick' | 'gap'} */ (column[row] === GAP ? 'gap' : 'brick') };
  }

  /** @param {PointerEvent} e @param {boolean} down */
  onPointer(e, down) {
    const cell = this.cellAt(e.clientX, e.clientY);
    if (!down) {
      if (e.pointerType === 'mouse') {
        const same = cell && this.hover && cell.col === this.hover.col && cell.row === this.hover.row;
        if (!same) {
          this.hover = cell;
          this.canvas.style.cursor = cell && !this.locked ? 'pointer' : 'default';
          this.requestDraw();
        }
      }
      return;
    }
    if (e.button > 0) return;
    e.preventDefault();
    if (this.locked || !cell) return;
    this.cursor = { col: cell.col, row: cell.row };
    this.opts.onAct(cell);
  }

  /** @param {KeyboardEvent} e */
  onKey(e) {
    const p = this.puzzle;
    if (!p || this.locked) return;
    const cur = this.cursor || { col: 0, row: 0 };
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (move) {
      e.preventDefault();
      const col = Math.max(0, Math.min(p.columns.length - 1, cur.col + move[0]));
      const height = (this.board[col] || '').length;
      const row = Math.max(0, Math.min(Math.max(0, height - 1), cur.row + move[1]));
      this.cursor = { col, row };
      this.requestDraw();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const column = this.board[cur.col] || '';
      if (cur.row < column.length) this.opts.onAct({ col: cur.col, row: cur.row, kind: column[cur.row] === GAP ? 'gap' : 'brick' });
    }
  }
}
