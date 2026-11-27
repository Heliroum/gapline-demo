// @ts-check
/**
 * Puzzle engine: board state, legal moves, deterministic score, completion.
 *
 * Pure functions with no I/O. The same file runs on the server (authoritative
 * validation) and in the browser (instant feedback), so the two can never
 * disagree about a rule.
 *
 * Rules were recovered from the Borderlands Science phase-1 data release and
 * checked against its recorded solutions (see docs/RULES.md for the evidence):
 *
 *  - A board is a set of columns. Each column is a stack of bricks, bottom to
 *    top. Row 0 is the bottom row.
 *  - A move inserts one gap token under a brick (everything from that position
 *    up shifts one row higher), or removes one gap token (everything above
 *    drops one row).
 *  - At most `tokenLimit` gap tokens may be on the board at once.
 *  - A column may never be taller than `heightCap` rows.
 *  - Each row has a guide: one or two accepted brick types. A brick scores
 *    1 point when its type is accepted by the guide of the row it sits in.
 *  - A row in which every column holds an accepted brick is a full row; its
 *    bricks earn a 15% bonus. Score = matches + ceil(0.15 * bricks in full rows).
 *  - A puzzle is complete when score >= target.
 */

export const RULES_VERSION = 'bls-p1-postpatch-v1';

export const GAP = '-';
export const BRICK_TYPES = 'ACGT';
export const COLUMN_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Full-row bonus as an exact fraction, so scoring never touches floating point. */
export const ROW_BONUS_NUM = 15;
export const ROW_BONUS_DEN = 100;

/**
 * @typedef {Object} Puzzle
 * @property {string[]} columns     Bricks of each column bottom to top, no gaps, e.g. "GCGCCGA".
 * @property {string[]} guides      Accepted brick types per row bottom to top, e.g. "GT", "C", "".
 * @property {number} tokenLimit    Maximum gap tokens on the board at once.
 * @property {number} heightCap     Maximum column height (bricks plus gaps).
 * @property {number} target        Minimum score that completes the puzzle.
 */

/**
 * A board is one string per column, bottom to top, with "-" for a gap token.
 * Columns never end in a gap. @typedef {string[]} Board
 */

/** @typedef {{ col: number, pos: number, op: '+' | '-' }} Move */

/**
 * @typedef {Object} ScoreDetail
 * @property {number} score        Final integer score.
 * @property {number} matches      Bricks sitting in a row whose guide accepts them.
 * @property {number} bonus        Integer bonus added for full rows.
 * @property {number} bonusBricks  Bricks in full rows.
 * @property {number[]} fullRows   Row indexes that are full.
 * @property {number[]} rowMatches Matches per guided row.
 */

/** @param {Puzzle} puzzle @returns {Board} */
export function initialBoard(puzzle) {
  return puzzle.columns.slice();
}

/** @param {Board} board */
export function countGaps(board) {
  let n = 0;
  for (const col of board) {
    for (let i = 0; i < col.length; i++) if (col[i] === GAP) n++;
  }
  return n;
}

/**
 * Why a move is illegal, or null when it is legal.
 * @param {Puzzle} puzzle @param {Board} board @param {Move} move
 * @returns {null | 'bad_column' | 'bad_position' | 'bad_op' | 'no_brick_above' | 'height_cap' | 'no_tokens' | 'not_a_gap'}
 */
export function checkMove(puzzle, board, move) {
  if (!move || !Number.isInteger(move.col) || move.col < 0 || move.col >= board.length) return 'bad_column';
  if (!Number.isInteger(move.pos) || move.pos < 0) return 'bad_position';
  const col = board[move.col];
  if (move.op === '+') {
    // A gap token always sits under a brick: it cannot be placed on top of the stack.
    if (move.pos >= col.length) return 'no_brick_above';
    if (col.length >= puzzle.heightCap) return 'height_cap';
    if (countGaps(board) >= puzzle.tokenLimit) return 'no_tokens';
    return null;
  }
  if (move.op === '-') {
    if (move.pos >= col.length || col[move.pos] !== GAP) return 'not_a_gap';
    return null;
  }
  return 'bad_op';
}

/**
 * Apply a move that has already passed checkMove. Returns a new board.
 * @param {Board} board @param {Move} move @returns {Board}
 */
export function applyMoveUnchecked(board, move) {
  const next = board.slice();
  const col = board[move.col];
  next[move.col] =
    move.op === '+'
      ? col.slice(0, move.pos) + GAP + col.slice(move.pos)
      : col.slice(0, move.pos) + col.slice(move.pos + 1);
  return next;
}

/**
 * @param {Puzzle} puzzle @param {Board} board @param {Move} move
 * @returns {{ ok: true, board: Board } | { ok: false, reason: string }}
 */
export function applyMove(puzzle, board, move) {
  const reason = checkMove(puzzle, board, move);
  if (reason) return { ok: false, reason };
  return { ok: true, board: applyMoveUnchecked(board, move) };
}

/**
 * Score a board against its guides. Integer arithmetic only.
 * @param {string[]} guides @param {Board} board @returns {ScoreDetail}
 */
export function scoreBoard(guides, board) {
  const n = board.length;
  let matches = 0;
  let bonusBricks = 0;
  /** @type {number[]} */ const rowMatches = [];
  /** @type {number[]} */ const fullRows = [];
  for (let r = 0; r < guides.length; r++) {
    const guide = guides[r];
    let m = 0;
    if (guide) {
      for (let c = 0; c < n; c++) {
        const ch = board[c][r];
        if (ch !== undefined && ch !== GAP && guide.includes(ch)) m++;
      }
    }
    rowMatches.push(m);
    matches += m;
    if (n > 0 && m === n) {
      fullRows.push(r);
      bonusBricks += m;
    }
  }
  const bonus = Math.floor((ROW_BONUS_NUM * bonusBricks + ROW_BONUS_DEN - 1) / ROW_BONUS_DEN);
  return { score: matches + bonus, matches, bonus, bonusBricks, fullRows, rowMatches };
}

/**
 * The unrounded score of a board in hundredths (100 * matches + 15 * bonus bricks).
 * This is the quantity the data release stores as `par_score` for reference boards.
 * @param {string[]} guides @param {Board} board
 */
export function rawScoreHundredths(guides, board) {
  const d = scoreBoard(guides, board);
  return ROW_BONUS_DEN * d.matches + ROW_BONUS_NUM * d.bonusBricks;
}

/**
 * Completion target implied by a reference ("par") score: the par score rounded down.
 * @param {number} parHundredths
 */
export function targetFromParHundredths(parHundredths) {
  return Math.floor(parHundredths / ROW_BONUS_DEN);
}

/**
 * Height cap implied by a puzzle's guide count in the data release: the tallest
 * column ever recorded for each board geometry is the guide count clamped to 8..12.
 * @param {number} guideCount
 */
export function heightCapFromGuideCount(guideCount) {
  return Math.max(8, Math.min(guideCount, 12));
}

/** @param {Puzzle} puzzle @param {number} score */
export function isComplete(puzzle, score) {
  return score >= puzzle.target;
}

/**
 * Check that a board is a reachable arrangement of this puzzle's bricks.
 * Returns null when valid, otherwise a reason code.
 * @param {Puzzle} puzzle @param {Board} board
 */
export function validateBoard(puzzle, board) {
  if (!Array.isArray(board) || board.length !== puzzle.columns.length) return 'bad_column_count';
  let gaps = 0;
  for (let c = 0; c < board.length; c++) {
    const col = board[c];
    if (typeof col !== 'string') return 'bad_column';
    if (col.length > puzzle.heightCap) return 'height_cap';
    if (col.length > 0 && col[col.length - 1] === GAP) return 'trailing_gap';
    let bricks = '';
    for (let i = 0; i < col.length; i++) {
      const ch = col[i];
      if (ch === GAP) gaps++;
      else if (BRICK_TYPES.includes(ch)) bricks += ch;
      else return 'bad_symbol';
    }
    if (bricks !== puzzle.columns[c]) return 'bricks_changed';
  }
  if (gaps > puzzle.tokenLimit) return 'no_tokens';
  return null;
}

/**
 * Replay a move list from the starting board, stopping at the first illegal move.
 * @param {Puzzle} puzzle @param {Move[]} moves
 * @returns {{ ok: true, board: Board, detail: ScoreDetail } | { ok: false, index: number, reason: string, board: Board }}
 */
export function replay(puzzle, moves) {
  let board = initialBoard(puzzle);
  for (let i = 0; i < moves.length; i++) {
    const reason = checkMove(puzzle, board, moves[i]);
    if (reason) return { ok: false, index: i, reason, board };
    board = applyMoveUnchecked(board, moves[i]);
  }
  return { ok: true, board, detail: scoreBoard(puzzle.guides, board) };
}

/**
 * The gap-removal moves that return a board to its starting position.
 * @param {Board} board @returns {Move[]}
 */
export function resetMoves(board) {
  /** @type {Move[]} */ const moves = [];
  for (let c = 0; c < board.length; c++) {
    const col = board[c];
    // Remove from the top down so earlier removals do not shift later positions.
    for (let i = col.length - 1; i >= 0; i--) if (col[i] === GAP) moves.push({ col: c, pos: i, op: '-' });
  }
  return moves;
}

/** Move in the data release's log notation, e.g. "A3+". @param {Move} move */
export function formatMove(move) {
  return `${COLUMN_LETTERS[move.col]}${move.pos}${move.op}`;
}

/**
 * Parse log notation such as "A3+" or "A3+;8871" (the trailing time is ignored).
 * @param {string} text @returns {Move | null}
 */
export function parseMove(text) {
  const m = /^([A-Z])(\d+)([+-])(?:;\d+)?$/.exec(text);
  if (!m) return null;
  return { col: COLUMN_LETTERS.indexOf(m[1]), pos: Number(m[2]), op: /** @type {'+'|'-'} */ (m[3]) };
}

/**
 * Reorder columns for presentation. `perm[target] = source`.
 * @template T @param {T[]} columns @param {number[]} perm @returns {T[]}
 */
export function shuffleColumns(columns, perm) {
  return perm.map((src) => columns[src]);
}

/**
 * Undo shuffleColumns: put a presented board back in catalog column order.
 * @template T @param {T[]} shuffled @param {number[]} perm @returns {T[]}
 */
export function deshuffleColumns(shuffled, perm) {
  /** @type {T[]} */ const out = new Array(shuffled.length);
  perm.forEach((src, target) => {
    out[src] = shuffled[target];
  });
  return out;
}

/** @param {number[]} perm */
export function isPermutation(perm) {
  if (!Array.isArray(perm)) return false;
  const seen = new Set(perm);
  if (seen.size !== perm.length) return false;
  for (let i = 0; i < perm.length; i++) if (!seen.has(i)) return false;
  return true;
}

/**
 * Per-cell view for rendering: which bricks currently score and which rows are full.
 * @param {Puzzle} puzzle @param {Board} board
 */
export function describeBoard(puzzle, board) {
  const detail = scoreBoard(puzzle.guides, board);
  const full = new Set(detail.fullRows);
  const cells = board.map((col) => {
    const out = [];
    for (let r = 0; r < col.length; r++) {
      const ch = col[r];
      const guide = puzzle.guides[r] || '';
      out.push({ type: ch, gap: ch === GAP, match: ch !== GAP && guide.includes(ch), fullRow: full.has(r) });
    }
    return out;
  });
  return { detail, cells, gapsUsed: countGaps(board), complete: isComplete(puzzle, detail.score) };
}
