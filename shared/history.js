// @ts-check
/**
 * Action history of an attempt: the move log with Undo and Reset.
 *
 * A log entry is [col, pos, op, timeMs, source, action]:
 *   col, pos, op   the engine move (op '+' places a spacer, '-' takes one back);
 *   timeMs         the attempt clock when it was made (null when unknown);
 *   source         'p' a direct move by the player, 'u' part of an Undo,
 *                  'r' part of a Reset;
 *   action         a number shared by the entries one press produced.
 * Undo and Reset are stored as the ordinary moves they consist of, so the log
 * replays with the engine alone and the tags only say how each move came about.
 *
 * Pure functions, shared by the browser, the server and the export checker.
 */
import { checkMove, applyMoveUnchecked, scoreBoard, countGaps } from '../engine/engine.js';

export const SRC_PLAYER = 'p';
export const SRC_UNDO = 'u';
export const SRC_RESET = 'r';
export const SOURCES = [SRC_PLAYER, SRC_UNDO, SRC_RESET];

/** @typedef {{ col: number, pos: number, op: '+' | '-' }} Move */

/**
 * Split a log into the groups one press produced.
 * @param {any[]} log
 * @returns {{ src: string, act: number, from: number, moves: Move[] }[]}
 */
export function groupLog(log) {
  /** @type {{ src: string, act: number, from: number, moves: Move[] }[]} */ const groups = [];
  log.forEach((m, i) => {
    const src = SOURCES.includes(m[4]) ? m[4] : SRC_PLAYER;
    // Entries without an action number (older logs, tools) are one action each.
    const act = Number.isInteger(m[5]) ? m[5] : -1 - i;
    const last = groups[groups.length - 1];
    if (last && last.act === act && last.src === src) last.moves.push({ col: m[0], pos: m[1], op: m[2] });
    else groups.push({ src, act, from: i, moves: [{ col: m[0], pos: m[1], op: m[2] }] });
  });
  return groups;
}

/** The moves that take a group back, in the order to play them. @param {Move[]} moves @returns {Move[]} */
export function inverseMoves(moves) {
  return moves
    .slice()
    .reverse()
    .map((m) => ({ col: m.col, pos: m.pos, op: /** @type {'+' | '-'} */ (m.op === '+' ? '-' : '+') }));
}

/**
 * Rebuild what Undo can still take back from a log (after a reload, for example).
 * @param {any[]} log
 */
export function undoStackFromLog(log) {
  /** @type {Move[][]} */ const stack = [];
  let nextAction = 0;
  for (const group of groupLog(log)) {
    if (group.src === SRC_UNDO) stack.pop();
    else stack.push(group.moves);
    nextAction = Math.max(nextAction, group.act + 1);
  }
  return { stack, nextAction };
}

/** @param {Move[]} a @param {Move[]} b */
function sameMoves(a, b) {
  return a.length === b.length && a.every((m, i) => m.col === b[i].col && m.pos === b[i].pos && m.op === b[i].op);
}

/**
 * Replay a log from the starting board and derive everything that is recorded
 * about an attempt's course. The server computes the same figures as moves
 * arrive; comparing the two is the deterministic replay check.
 *
 * Target attainment is tracked as it happened, not only at the end: a player
 * can reach the target and then fall below it again.
 *
 * @param {{ columns: string[], guides: string[], tokenLimit: number, heightCap: number, target: number }} puzzle
 * @param {any[]} log
 */
export function traceLog(puzzle, log) {
  let board = puzzle.columns.slice();
  const start = scoreBoard(puzzle.guides, board);
  let at = start.score >= puzzle.target;
  const out = {
    ok: true,
    /** @type {{ index: number, reason: string } | null} */ error: null,
    startScore: start.score,
    /** Score after each log entry. @type {number[]} */ scores: [],
    maxScore: start.score,
    /** Direct placements, direct removals, Undo presses, Reset presses. */
    placed: 0,
    removed: 0,
    undoActions: 0,
    resetActions: 0,
    /** Number of entries applied when the score was first at or above the target (0 = the starting board); null = never. @type {number | null} */
    firstTargetMove: at ? 0 : null,
    /** Attempt-clock time of that entry, when the log carries times. @type {number | null} */ firstTargetMs: at ? 0 : null,
    crossingsUp: 0,
    crossingsDown: 0,
    atTarget: at,
    board,
    score: start.score,
    matches: start.matches,
    bonus: start.bonus,
    gapsUsed: 0,
    /** Tags that do not describe the moves they are attached to. @type {string[]} */ tagProblems: [],
  };
  /** @type {number[]} */ const gapsAfter = [];
  for (let i = 0; i < log.length; i++) {
    const m = log[i];
    const move = Array.isArray(m) ? { col: m[0], pos: m[1], op: m[2] } : null;
    const reason = move ? checkMove(puzzle, board, move) : 'bad_move';
    if (reason || !move) {
      out.ok = false;
      out.error = { index: i, reason: reason || 'bad_move' };
      break;
    }
    board = applyMoveUnchecked(board, move);
    const detail = scoreBoard(puzzle.guides, board);
    out.scores.push(detail.score);
    gapsAfter.push(countGaps(board));
    if (detail.score > out.maxScore) out.maxScore = detail.score;
    const now = detail.score >= puzzle.target;
    if (now && !at) {
      out.crossingsUp++;
      if (out.firstTargetMove == null) {
        out.firstTargetMove = i + 1;
        out.firstTargetMs = Number.isFinite(m[3]) ? m[3] : null;
      }
    } else if (!now && at) out.crossingsDown++;
    at = now;
    const src = SOURCES.includes(m[4]) ? m[4] : SRC_PLAYER;
    if (src === SRC_PLAYER) {
      if (move.op === '+') out.placed++;
      else out.removed++;
    }
    out.board = board;
    out.score = detail.score;
    out.matches = detail.matches;
    out.bonus = detail.bonus;
  }
  out.atTarget = at;
  out.gapsUsed = countGaps(out.board);

  // Do the Undo and Reset tags describe what the tagged moves actually did?
  /** @type {Move[][]} */ const stack = [];
  for (const group of groupLog(log.slice(0, out.scores.length))) {
    if (group.src === SRC_UNDO) {
      out.undoActions++;
      const undone = stack.pop();
      if (!undone) out.tagProblems.push(`entry ${group.from}: tagged as Undo with nothing to undo`);
      else if (!sameMoves(group.moves, inverseMoves(undone))) out.tagProblems.push(`entry ${group.from}: tagged as Undo but does not reverse the previous action`);
    } else {
      if (group.src === SRC_RESET) {
        out.resetActions++;
        const last = group.from + group.moves.length - 1;
        if (group.moves.some((m) => m.op !== '-') || gapsAfter[last] !== 0) out.tagProblems.push(`entry ${group.from}: tagged as Reset but does not clear the board`);
      }
      stack.push(group.moves);
    }
  }
  return out;
}
