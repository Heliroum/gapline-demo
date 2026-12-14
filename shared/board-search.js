// Exact spacer search used by the private diagnostics and the synthetic demo.
// A dominated column option can never improve either matches or full rows.
import { scoreBoard, GAP, ROW_BONUS_NUM, ROW_BONUS_DEN } from '../engine/engine.js';

const popcount = (/** @type {number} */ x) => {
  let n = 0;
  while (x) {
    x &= x - 1;
    n++;
  }
  return n;
};

/**
 * The choices one column offers: how many spacers it uses and in which rows its
 * bricks then score. Choices that use at least as many spacers as another and
 * score in a subset of its rows are dropped.
 * @param {string} column @param {string[]} guides @param {number} heightCap @param {number} maxGaps
 * @returns {{ g: number, mask: number, pop: number, offsets: number[] }[]}
 */
export function columnOptions(column, guides, heightCap, maxGaps) {
  const n = column.length;
  if (n === 0) return [{ g: 0, mask: 0, pop: 0, offsets: [] }];
  const room = Math.max(0, Math.min(maxGaps, heightCap - n));
  /** @type {Map<number, { g: number, mask: number, pop: number, offsets: number[] }>} */ const unique = new Map();
  const offsets = new Array(n).fill(0);
  const rec = (/** @type {number} */ i, /** @type {number} */ min, /** @type {number} */ mask) => {
    if (i === n) {
      const g = offsets[n - 1];
      const key = g * 4096 + mask;
      if (!unique.has(key)) unique.set(key, { g, mask, pop: popcount(mask), offsets: offsets.slice() });
      return;
    }
    for (let o = min; o <= room; o++) {
      offsets[i] = o;
      const r = i + o;
      rec(i + 1, o, r < guides.length && guides[r].includes(column[i]) ? mask | (1 << r) : mask);
    }
  };
  rec(0, 0, 0);
  const sorted = [...unique.values()].sort((a, b) => a.g - b.g || b.pop - a.pop);
  /** @type {typeof sorted} */ const kept = [];
  for (const opt of sorted) {
    if (!kept.some((k) => (k.mask & opt.mask) === opt.mask)) kept.push(opt);
  }
  return kept;
}

/**
 * Best score for every number of spacers up to `gcap`, over all arrangements.
 * @param {import('../engine/engine.js').Puzzle} puzzle @param {number} gcap @param {number} budget
 * @returns {{ best: number[], config: (g: number) => number[][] } | null}  null when the work budget ran out.
 */
export function bestByGaps(puzzle, gcap, budget = 4e7) {
  const n = puzzle.columns.length;
  const rows = Math.min(puzzle.guides.length, puzzle.heightCap, 12);
  let init = 0;
  for (let r = 0; r < rows; r++) if (puzzle.guides[r]) init |= 1 << r;
  /** @type {Map<number, { m: number, from: number, opt: any }>} */ let layer = new Map([[init, { m: 0, from: -1, opt: null }]]);
  /** @type {(typeof layer)[]} */ const layers = [];
  let work = 0;
  for (const column of puzzle.columns) {
    const opts = columnOptions(column, puzzle.guides, puzzle.heightCap, gcap);
    /** @type {typeof layer} */ const next = new Map();
    for (const [key, state] of layer) {
      const g = Math.floor(key / 4096);
      const mask = key % 4096;
      for (const opt of opts) {
        const g2 = g + opt.g;
        if (g2 > gcap) break;
        const k2 = g2 * 4096 + (mask & opt.mask);
        const m2 = state.m + opt.pop;
        const cur = next.get(k2);
        if (!cur || cur.m < m2) next.set(k2, { m: m2, from: key, opt });
      }
    }
    work += layer.size * opts.length;
    if (work > budget) return null;
    layers.push(next);
    layer = next;
  }
  /** @type {number[]} */ const exact = new Array(gcap + 1).fill(-1);
  /** @type {number[]} */ const at = new Array(gcap + 1).fill(-1);
  for (const [key, state] of layer) {
    const g = Math.floor(key / 4096);
    const full = popcount(key % 4096);
    const score = state.m + Math.floor((ROW_BONUS_NUM * n * full + ROW_BONUS_DEN - 1) / ROW_BONUS_DEN);
    if (score > exact[g]) {
      exact[g] = score;
      at[g] = key;
    }
  }
  // best[g]: the best score with at most g spacers.
  const best = exact.slice();
  const bestKey = at.slice();
  for (let g = 1; g <= gcap; g++) {
    if (best[g - 1] >= best[g]) {
      best[g] = best[g - 1];
      bestKey[g] = bestKey[g - 1];
    }
  }
  return {
    best,
    /** Per column, how many spacers sit under each brick in one best arrangement with at most g spacers. */
    config: (g) => {
      /** @type {number[][]} */ const out = new Array(n);
      let key = bestKey[g];
      for (let c = n - 1; c >= 0; c--) {
        const state = /** @type {any} */ (layers[c].get(key));
        out[c] = state.opt.offsets.slice();
        key = state.from;
      }
      return out;
    },
  };
}

/**
 * The exact minimum number of moves that reaches the target, with one
 * arrangement that does it.
 * @param {import('../engine/engine.js').Puzzle} puzzle @param {number} [budget]
 * @returns {{ minMoves: number | null, certified: boolean, offsets: number[][] | null, bestByGaps: number[] }}
 */
export function minimumMoves(puzzle, budget = 4e7) {
  const start = scoreBoard(puzzle.guides, puzzle.columns).score;
  if (start >= puzzle.target) return { minMoves: 0, certified: true, offsets: puzzle.columns.map((c) => new Array(c.length).fill(0)), bestByGaps: [start] };
  for (let gcap = Math.min(puzzle.tokenLimit, 6); ; gcap = Math.min(puzzle.tokenLimit, gcap * 2)) {
    const res = bestByGaps(puzzle, gcap, budget);
    if (!res) return { minMoves: null, certified: false, offsets: null, bestByGaps: [] };
    const g = res.best.findIndex((s) => s >= puzzle.target);
    if (g >= 0) return { minMoves: g, certified: true, offsets: res.config(g), bestByGaps: res.best.slice(0, g + 1) };
    // The whole spacer allowance was searched and the target is out of reach.
    if (gcap >= puzzle.tokenLimit) return { minMoves: null, certified: true, offsets: null, bestByGaps: res.best };
  }
}

/** Board for per-brick spacer offsets. @param {string[]} columns @param {number[][]} offsets */
export function boardFromOffsets(columns, offsets) {
  return columns.map((col, c) => {
    let out = '';
    let prev = 0;
    for (let i = 0; i < col.length; i++) {
      out += GAP.repeat(offsets[c][i] - prev) + col[i];
      prev = offsets[c][i];
    }
    return out;
  });
}

/** Insertions that build an arrangement from the starting board, lowest brick first. @param {string[]} columns @param {number[][]} offsets */
export function movesForOffsets(columns, offsets) {
  /** @type {import('../engine/engine.js').Move[]} */ const moves = [];
  for (let c = 0; c < columns.length; c++) {
    let prev = 0;
    for (let i = 0; i < columns[c].length; i++) {
      for (let k = prev; k < offsets[c][i]; k++) moves.push({ col: c, pos: i + prev, op: '+' });
      prev = offsets[c][i];
    }
  }
  return moves;
}
