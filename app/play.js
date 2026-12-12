// @ts-check
/**
 * Play controller: one attempt at one puzzle.
 *
 * The browser applies moves locally with the shared engine for instant
 * feedback and streams them to a transport. For real puzzles the transport is
 * the server, which replays the moves and remains the authority on the board,
 * the score, completion and the reward. Tutorial examples use a local
 * transport: they are demonstrations, not attempts.
 *
 * Every action is kept in the move log, including Undo and Reset, each tagged
 * with how it came about, so the whole attempt can be replayed exactly.
 */
import { api, ApiError } from './api.js';
import { BoardView, BRICKS } from './board.js';
import { h, icon, coins, coinWord, toast, dialog, prefersReducedMotion } from './ui.js';
import { checkMove, applyMoveUnchecked, describeBoard, resetMoves, scoreBoard } from '../engine/engine.js';
import { undoStackFromLog, inverseMoves, SRC_PLAYER, SRC_UNDO, SRC_RESET } from '../shared/history.js';

const IDLE_CAP_MS = 30000;
const MAX_UNSENT_TIMING = 1500;

/** How the reward is settled, in one sentence, used wherever a reward is shown. @param {number} reward */
export function settlementText(reward) {
  return reward > 0
    ? `Reach the target score, then press Finish to collect the ${reward} ${coinWord(reward)}. Scoring above the target does not change the reward.`
    : 'Reach the target score, then press Finish. This one pays no coins.';
}

/** @param {string} guide */
function guideNames(guide) {
  return [...guide].map((ch) => BRICKS[/** @type {keyof typeof BRICKS} */ (ch)]?.name || ch).join(' or ');
}

/** Plain-language description of a cell, for the status line and screen readers. @param {import('./board.js').CellInfo} c */
export function describeCell(c) {
  const where = `Column ${c.col + 1}, row ${c.row + 1}`;
  if (c.kind === 'gap') return `${where}: spacer. Tap it or press Enter to take it back.`;
  const row = c.guide ? `This row scores ${guideNames(c.guide)}` : 'This row has no guide, so nothing scores in it';
  const name = BRICKS[/** @type {keyof typeof BRICKS} */ (c.type || 'A')].name;
  return `${where}: ${name} brick. ${row}; the brick ${c.lit ? 'scores' : 'does not score'} here. Tap it or press Enter to slide a spacer under it.`;
}

/** Transport that sends an attempt to the server. */
export const serverTransport = {
  /** @param {any} payload @param {boolean} keepalive */
  moves: (payload, keepalive) => api.call('POST', '/api/attempt/moves', payload, { keepalive }),
  /** @param {any} payload */
  submit: (payload) => api.call('POST', '/api/attempt/submit', payload),
  /** @param {string} offerId */
  skip: (offerId) => api.call('POST', '/api/offer/skip', { offerId }),
};

/** Transport for tutorial examples: nothing is sent anywhere. */
export const localTransport = {
  moves: async (/** @type {any} */ payload) => ({ ok: true, total: payload.fromIndex + payload.moves.length }),
  submit: async () => ({ complete: false }),
  skip: async () => ({}),
};

/**
 * @typedef {Object} PlayOptions
 * @property {any} offer          Public offer: offerId, round, totalRounds, reward, puzzle.
 * @property {any} attempt        Public attempt: attemptId, moves, board.
 * @property {HTMLElement} mount  Where to render.
 * @property {'round' | 'practice' | 'lesson'} [mode]  'practice' is an unpaid real puzzle; 'lesson' a guided example with no target.
 * @property {boolean} [skipAllowed]
 * @property {boolean} [leaveAllowed]
 * @property {(result: any) => void} [onComplete]
 * @property {() => void} [onSkipped]
 * @property {() => void} [onLeave]
 * @property {() => void} [onHelp]
 * @property {(move: any) => boolean | string} [allowMove]  Tutorial gate: false or a message refuses the move.
 * @property {(move: any, before: any, after: any) => void} [onMove]
 * @property {typeof serverTransport} [transport]
 */

export class PlayController {
  /** @param {PlayOptions} o */
  constructor(o) {
    this.o = o;
    this.mode = o.mode || 'round';
    this.transport = o.transport || serverTransport;
    this.puzzle = o.offer.puzzle;
    this.attemptId = o.attempt.attemptId;
    /** @type {string[]} */ this.board = o.attempt.board.slice();
    /** @type {any[]} */ this.moves = o.attempt.moves.slice();
    this.sent = this.moves.length;
    const history = undoStackFromLog(this.moves);
    this.undoStack = history.stack;
    this.nextAction = history.nextAction;
    this.startScore = scoreBoard(this.puzzle.guides, this.puzzle.columns).score;
    // The attempt keeps one clock across page loads: it carries on from where the server last saw it.
    this.timeBase = Math.max(Number(o.attempt.clockMs) || 0, this.moves.length ? this.moves[this.moves.length - 1][3] || 0 : 0);
    this.pageStart = performance.now();
    this.activeMs = 0;
    this.lastInput = performance.now();
    // Raw board inputs [timeMs, kind] and visibility changes [timeMs, 0|1] not yet delivered. Each is
    // numbered within this page load (the "base" is the number of the first one still held), so a
    // delivery that has to be repeated is stored once.
    /** @type {any[]} */ this.inputs = [];
    this.inputBase = 0;
    // The list starts with the state the page opened in, so each page load's visibility timeline is complete.
    /** @type {any[]} */ this.vis = [[this.timeBase, document.visibilityState === 'visible' ? 1 : 0]];
    this.visBase = 0;
    this.busy = false;
    this.closed = false;
    /** @type {Promise<void>} */ this.chain = Promise.resolve();
    this.flushTimer = 0;
    this.heartbeat = 0;
    this.statusTimer = 0;
    /** @type {number | null} */ this.lastDelta = null;
    this.build();
  }

  build() {
    const o = this.o;
    const p = this.puzzle;
    const lesson = this.mode === 'lesson';
    const reward = Number(o.offer.reward) || 0;
    const btn = (/** @type {string} */ cls, /** @type {string} */ text, /** @type {() => void} */ onClick, /** @type {string} */ key = '') =>
      /** @type {HTMLButtonElement} */ (h('button', { class: `btn ${cls}`, type: 'button', text, onClick, ...(key ? { 'aria-keyshortcuts': key } : {}) }));
    this.el = {
      score: h('span', { class: 'hud-score-n' }),
      need: h('div', { class: 'hud-need' }),
      delta: h('span', { class: 'hud-delta', 'aria-hidden': 'true' }),
      breakdown: h('span', { class: 'hud-breakdown-text' }),
      bar: h('div', { class: 'bar-fill' }),
      tokens: h('div', { class: 'pips', 'aria-hidden': 'true' }),
      tokensText: h('span', { class: 'hud-small hud-spacers-n' }),
      status: h('p', { class: 'board-status', role: 'status', 'aria-live': 'polite' }),
      finish: btn('btn-primary btn-big finish', '', () => void this.submit(), 'F'),
      undo: btn('btn-plain undo', 'Undo', () => this.undo(), 'U'),
      reset: btn('btn-plain reset', 'Reset', () => this.reset(), 'R'),
    };
    this.el.finish.textContent = this.mode === 'practice' ? 'Finish practice' : reward > 0 ? `Finish and collect ${reward} ${coinWord(reward)}` : 'Finish puzzle';

    const boardMount = h('div', { class: 'board-well' });
    this.view = new BoardView(boardMount, {
      onAct: (cell) => this.act(cell),
      onSelect: (cell) => this.showCell(cell),
      onKey: (e) => this.shortcut(e),
      reducedMotion: prefersReducedMotion(),
      // The board may use whatever height the rest of the page leaves in the window.
      maxHeight: () => {
        // On a split screen the score and actions sit next to the board.
        // Measuring the entire app there would count the taller column twice.
        if (!lesson && getComputedStyle(o.mount).getPropertyValue('--split').trim() === '1') {
          return window.innerHeight - o.mount.getBoundingClientRect().top - window.scrollY - 82;
        }
        const app = document.getElementById('app');
        const others = app && this.view ? app.offsetHeight - this.view.root.offsetHeight : 380;
        return window.innerHeight - others - 6;
      },
    });

    const scoreBlock = h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Score' }), h('div', { class: 'hud-score' }, this.el.score, this.el.delta));
    const spacers = h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Spacers left' }), h('div', { class: 'hud-spacers' }, this.el.tokensText, this.el.tokens));
    const hudRow = h('div', { class: 'hud-row' }, scoreBlock);
    if (!lesson) {
      hudRow.append(h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Target' }), h('div', { class: 'hud-score hud-target-n', text: String(p.target) })));
    }
    hudRow.append(spacers);
    if (this.mode === 'round') {
      // Coins are a separate thing from score: labelled as the reward and where it comes from.
      hudRow.append(h('div', { class: 'hud-block hud-reward' }, h('span', { class: 'hud-label', text: 'Reward on Finish' }), reward > 0 ? coins(reward) : h('span', { class: 'hud-small', text: 'no coins' })));
    }
    const head = h('div', { class: 'hud' }, hudRow);
    if (!lesson) {
      head.append(
        this.el.need,
        h(
          'div',
          { class: 'gapbar' },
          h('span', { class: 'gapbar-end', text: `start ${this.startScore}` }),
          h('div', { class: 'bar', role: 'img', 'aria-label': `Score between the starting score ${this.startScore} and the target ${p.target}` }, this.el.bar),
          h('span', { class: 'gapbar-end', text: `target ${p.target}` }),
        ),
      );
    }
    head.append(h('div', { class: 'hud-breakdown' }, this.el.breakdown));

    const actions = h('div', { class: 'play-actions' });
    if (!lesson) {
      actions.append(this.el.undo, this.el.reset);
      if (o.onHelp) actions.append(btn('btn-plain', 'Help', () => o.onHelp?.(), '?'));
      if (this.mode !== 'practice' && o.skipAllowed) actions.append(btn('btn-plain', 'Skip', () => void this.skip()));
      if (o.leaveAllowed !== false && this.mode !== 'practice') actions.append(btn('btn-plain', 'Leave', () => void this.leave()));
      const icons = /** @type {const} */ ({ Undo: 'undo', Reset: 'reset', Help: 'help', Skip: 'skip', Leave: 'leave' });
      for (const button of actions.children) {
        button.prepend(icon(icons[/** @type {keyof typeof icons} */ (button.textContent)]));
      }
      actions.append(this.el.finish);
    }
    const key = (/** @type {string} */ text) => h('kbd', { text });
    const keys = h('div', { class: 'keys-help' },
      h('span', null, key('← ↑ ↓ →'), ' arrow keys select a cell'),
      h('span', null, key('Enter'), ' or ', key('Space'), ' place or remove'),
      ...(lesson ? [] : [h('span', null, key('U'), ' undo'), h('span', null, key('R'), ' reset'), h('span', null, key('F'), ' finish')]));

    o.mount.replaceChildren(head, boardMount, this.el.status, keys, actions);
    this.view.setPuzzle(p, this.board);
    if (!lesson) this.view.canvas.focus({ preventScroll: true });
    this.refresh(true);
    this.setStatus(this.idleStatus());

    this.onResize = () => this.view.layout();
    this.onPointer = (/** @type {PointerEvent} */ e) => this.touch(e.pointerType === 'touch' ? 't' : e.pointerType === 'pen' ? 'p' : 'm');
    this.onKeyInput = () => this.touch('k');
    this.onVisibility = () => {
      const visible = document.visibilityState === 'visible';
      this.vis.push([this.now(), visible ? 1 : 0]);
      api.log('visibility_change', { visible, where: this.mode, attemptMs: this.now() }, this.ids());
      if (!visible) this.flushNow(true);
      else {
        this.lastInput = performance.now();
        this.scheduleFlush();
      }
    };
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    o.mount.addEventListener('pointerdown', this.onPointer);
    o.mount.addEventListener('keydown', this.onKeyInput);
    if (!lesson) {
      this.heartbeat = window.setInterval(() => {
        api.log('activity_heartbeat', { attemptMs: this.now(), msSinceInput: Math.round(performance.now() - this.lastInput), visible: document.visibilityState === 'visible' }, this.ids());
      }, 20000);
    }
    // Sizes depend on fonts and layout that settle a frame later.
    requestAnimationFrame(() => { if (!this.closed) this.view.layout(); });
  }

  ids() {
    return this.mode === 'lesson' ? {} : { offerId: this.o.offer.offerId, attemptId: this.attemptId };
  }

  /**
   * Note an input. Its time is kept as raw data; the running "active" total
   * (gaps capped at 30 s) is only a convenience figure.
   * @param {string} kind  'm' mouse, 't' touch, 'p' pen, 'k' key
   */
  touch(kind) {
    const now = performance.now();
    this.activeMs += Math.min(IDLE_CAP_MS, now - this.lastInput);
    this.lastInput = now;
    this.inputs.push([this.now(), kind]);
    if (this.inputs.length > MAX_UNSENT_TIMING) {
      // Long offline: keep the most recent inputs; the numbering shows that some are missing.
      this.inputs.shift();
      this.inputBase++;
    }
  }

  /** Milliseconds on this attempt's own clock, continuous across page loads. */
  now() {
    return Math.round(this.timeBase + (performance.now() - this.pageStart));
  }

  idleStatus() {
    if (this.mode === 'lesson') return '';
    // Coming back to a board that already meets the target: say what is left to do.
    return this.complete ? this.targetText() : 'Tap a brick to slide a spacer under it. Tap a spacer to take it back.';
  }

  /** @param {string} text @param {'info' | 'warn'} [tone] */
  setStatus(text, tone = 'info') {
    window.clearTimeout(this.statusTimer);
    this.el.status.textContent = text;
    this.el.status.classList.toggle('status-good', this.complete && tone !== 'warn');
    this.el.status.classList.toggle('status-warn', tone === 'warn');
  }

  /** @param {import('./board.js').CellInfo | null} cell */
  showCell(cell) {
    if (cell && cell.kind !== 'empty') this.setStatus(describeCell(cell));
  }

  /** Why a move was refused, said next to the board. @param {string} reason @param {number} col */
  refuse(reason, col) {
    const p = this.puzzle;
    const why =
      {
        no_tokens: `No spacers left: all ${p.tokenLimit} are on the board. Take one back by tapping it, or press Undo.`,
        height_cap: `That column already reaches the top row (row ${p.heightCap}), so it cannot rise any further.`,
        no_brick_above: 'A spacer has to go under a brick.',
        not_a_gap: 'There is no spacer there.',
      }[reason] || 'That move is not allowed.';
    this.view.shake(col);
    this.setStatus(why, 'warn');
    api.log('illegal_move_attempt', { reason, col }, this.ids());
  }

  /** @param {{ col: number, pos: number, op: '+' | '-' }[]} moves @param {string} src @param {boolean} animate */
  applyLogged(moves, src, animate) {
    const act = this.nextAction++;
    for (const m of moves) {
      this.board = applyMoveUnchecked(this.board, m);
      this.moves.push([m.col, m.pos, m.op, this.now(), src, act]);
    }
    this.view.setBoard(this.board, animate && moves.length === 1 ? moves[0] : undefined);
    this.scheduleFlush();
  }

  /** @param {import('./board.js').CellInfo} cell */
  act(cell) {
    if (this.busy || this.closed || cell.kind === 'empty') return;
    const move = { col: cell.col, pos: cell.row, op: /** @type {'+' | '-'} */ (cell.kind === 'gap' ? '-' : '+') };
    const allowed = this.o.allowMove ? this.o.allowMove(move) : true;
    if (allowed !== true) {
      this.view.shake(cell.col);
      this.setStatus(typeof allowed === 'string' ? allowed : 'Use the brick the arrow points at for this step.', 'warn');
      return;
    }
    const reason = checkMove(this.puzzle, this.board, move);
    if (reason) return this.refuse(reason, cell.col);
    const before = describeBoard(this.puzzle, this.board);
    this.applyLogged([move], SRC_PLAYER, true);
    this.undoStack.push([move]);
    const after = this.refresh(false, before.detail.score);
    // Keep the selection on the thing that was used: the brick that rose, or the brick that dropped into place.
    this.view.select(move.col, move.op === '+' ? move.pos + 1 : move.pos, 'pointer');
    this.setStatus(this.moveStatus(move, before.detail, after.detail) + this.crossingNote(before.detail.score, after.detail.score));
    this.o.onMove?.(move, before, after);
  }

  /** One sentence on what a move did to the score. @param {any} move @param {any} before @param {any} after */
  moveStatus(move, before, after) {
    const d = after.score - before.score;
    const what = move.op === '+' ? 'Spacer placed. Stack up one row.' : 'Spacer removed. Stack down one row.';
    const change = d === 0 ? 'Score unchanged.' : `Score ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} (${before.score} to ${after.score}).`;
    // Leave room for the explicit Finish instruction on narrow screens.
    if (this.mode !== 'lesson' && before.score < this.puzzle.target && after.score >= this.puzzle.target) return change;
    return `${what} ${change}`;
  }

  undo() {
    if (this.busy || this.closed) return;
    const last = this.undoStack.pop();
    if (!last) return this.setStatus('Nothing to undo.');
    const before = describeBoard(this.puzzle, this.board).detail.score;
    this.applyLogged(inverseMoves(last), SRC_UNDO, true);
    const after = this.refresh(false, before);
    this.setStatus(`Undone${last.length > 1 ? ` (${last.length} spacers put back)` : ''}. Score ${before} to ${after.detail.score}.${this.crossingNote(before, after.detail.score)}`);
  }

  reset() {
    if (this.busy || this.closed) return;
    const clear = resetMoves(this.board);
    if (!clear.length) return this.setStatus('The board is already at its starting position.');
    const before = describeBoard(this.puzzle, this.board).detail.score;
    this.applyLogged(clear, SRC_RESET, false);
    this.undoStack.push(clear);
    const after = this.refresh(false, before);
    api.log('board_reset', { spacersCleared: clear.length, scoreBefore: before, scoreAfter: after.detail.score }, this.ids());
    // No confirmation: a reset is one Undo away from being reversed.
    this.setStatus(`All ${clear.length} spacers taken back. Press Undo to put them back.${this.crossingNote(before, after.detail.score)}`);
  }

  /** Keyboard shortcuts while the board has focus. @param {KeyboardEvent} e */
  shortcut(e) {
    if (this.mode === 'lesson') return false;
    const k = e.key.toLowerCase();
    if (k === 'u') this.undo();
    else if (k === 'r') this.reset();
    else if (k === 'f') void this.submit();
    else if (e.key === '?' && this.o.onHelp) this.o.onHelp();
    else return false;
    return true;
  }

  /** @param {boolean} first @param {number} [previousScore] */
  refresh(first, previousScore) {
    const d = describeBoard(this.puzzle, this.board);
    const p = this.puzzle;
    const score = d.detail.score;
    this.el.score.textContent = String(score);
    if (previousScore != null) {
      const delta = score - previousScore;
      this.el.delta.textContent = delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '±0';
      this.el.delta.className = `hud-delta ${delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : 'delta-flat'}`;
    }
    const left = p.tokenLimit - d.gapsUsed;
    this.el.tokensText.textContent = `${left} of ${p.tokenLimit}`;
    this.el.tokens.replaceChildren(...(p.tokenLimit <= 20 ? Array.from({ length: p.tokenLimit }, (_, i) => h('span', { class: `pip${i < left ? ' pip-on' : ''}` })) : []));
    // The score is matches plus the full-row bonus; say so, with the numbers.
    const rows = d.detail.fullRows.length;
    this.el.breakdown.textContent =
      rows > 0
        ? `${d.detail.matches} matching bricks + ${d.detail.bonus} bonus for ${rows} full row${rows > 1 ? 's' : ''}`
        : `${d.detail.matches} matching bricks. Fill a row for a bonus.`;
    if (this.mode !== 'lesson') {
      const need = p.target - score;
      this.el.need.textContent = need > 0 ? `${need} more point${need === 1 ? '' : 's'} needed` : 'Target reached';
      this.el.need.classList.toggle('need-done', need <= 0);
      // The bar runs from the starting score to the target: it is empty before the first move.
      const span = Math.max(1, p.target - this.startScore);
      this.el.bar.style.width = `${Math.max(0, Math.min(100, ((score - this.startScore) / span) * 100))}%`;
      this.el.bar.classList.toggle('bar-full', d.complete);
      this.el.finish.disabled = !d.complete;
      this.el.finish.classList.toggle('btn-ready', d.complete);
      this.el.undo.disabled = this.undoStack.length === 0;
      this.el.reset.disabled = d.gapsUsed === 0;
    }
    this.complete = d.complete;
    return d;
  }

  /** What to do once the target is met: nothing happens until the player presses Finish. */
  targetText() {
    const reward = Number(this.o.offer.reward) || 0;
    return `Target reached. Press "${this.el.finish.textContent}" when you are ready.${reward > 0 ? ' Scoring higher does not change the reward.' : ''}`;
  }

  /** A sentence for the status line when a change took the score across the target. @param {number} before @param {number} after */
  crossingNote(before, after) {
    const target = this.puzzle.target;
    if (this.mode === 'lesson') return '';
    if (before < target && after >= target) return ` ${this.targetText()}`;
    if (before >= target && after < target) return ` That is below the target again: ${target - after} more point${target - after === 1 ? '' : 's'} needed.`;
    return '';
  }

  scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = 0;
      this.flushNow(false);
    }, 2000);
  }

  /** What accompanies every delivery: raw inputs, visibility changes and this page's clocks. */
  timing() {
    return {
      clientActiveMs: Math.round(this.activeMs),
      inputs: this.inputs.slice(),
      inputFrom: this.inputBase,
      vis: this.vis.slice(),
      visFrom: this.visBase,
      clock: { pageId: api.pageId, epochMs: Date.now(), attemptMs: this.now() },
    };
  }

  /** The transport has stored these; stop holding them. @param {{ inputs: any[], vis: any[] }} sent */
  delivered(sent) {
    this.inputs.splice(0, sent.inputs.length);
    this.inputBase += sent.inputs.length;
    this.vis.splice(0, sent.vis.length);
    this.visBase += sent.vis.length;
  }

  /** Send what the transport has not seen. Calls are chained so they arrive in order. @param {boolean} keepalive */
  flushNow(keepalive) {
    if (this.closed) return this.chain;
    this.chain = this.chain.then(async () => {
      if (this.closed || (this.sent >= this.moves.length && !this.inputs.length && !this.vis.length)) return;
      const from = this.sent;
      const timing = this.timing();
      try {
        const res = await this.transport.moves({ attemptId: this.attemptId, fromIndex: from, moves: this.moves.slice(from), ...timing }, keepalive);
        this.delivered(timing);
        if (res.ok) this.sent = Math.max(this.sent, res.total);
        else this.resync(res);
      } catch (err) {
        // Offline or a server hiccup: everything is still held here and goes out with the next try.
        if (err instanceof ApiError && (err.code === 'attempt_closed' || err.code === 'unknown_attempt')) this.closed = true;
        else this.scheduleFlush();
      }
    });
    return this.chain;
  }

  /** The server's board wins. @param {any} res */
  resync(res) {
    this.board = res.board.slice();
    this.moves = this.moves.slice(0, res.total);
    this.sent = res.total;
    const history = undoStackFromLog(this.moves);
    this.undoStack = history.stack;
    this.nextAction = history.nextAction;
    this.view.setBoard(this.board);
    this.refresh(false);
    this.setStatus('The board was re-synced with the server.', 'warn');
  }

  async submit() {
    if (this.busy || this.closed) return;
    if (!this.complete) return this.setStatus('Reach the target score first, then Finish.', 'warn');
    this.setBusy(true);
    try {
      await this.flushNow(false);
      const timing = this.timing();
      const res = await this.transport.submit({ attemptId: this.attemptId, fromIndex: this.sent, moves: this.moves.slice(this.sent), ...timing });
      this.delivered(timing);
      if (res.complete) {
        this.destroy();
        this.o.onComplete?.(res);
        return;
      }
      if (res.rejected) this.resync(res);
      else this.setStatus('The server scored this board below the target. Keep going.', 'warn');
    } catch (err) {
      toast(err instanceof ApiError && err.status < 500 && err.status > 0 ? 'This puzzle is already closed.' : 'Could not reach the server. Try again.', 'warn');
    }
    this.setBusy(false);
  }

  async skip() {
    if (this.busy || this.closed) return;
    const reward = Number(this.o.offer.reward) || 0;
    const choice = await dialog({
      title: 'Skip this puzzle?',
      body: [reward > 0 ? `Skipping moves on to the next round. You will not earn this puzzle's ${reward} ${coinWord(reward)}, and it will not come back.` : 'Skipping moves on to the next puzzle. This one will not come back.'],
      buttons: [
        { id: 'stay', label: 'Keep playing', kind: 'primary' },
        { id: 'skip', label: 'Skip puzzle', kind: 'danger' },
      ],
    });
    if (choice !== 'skip') return;
    this.setBusy(true);
    try {
      await this.flushNow(false);
      await this.transport.skip(this.o.offer.offerId);
      this.destroy();
      this.o.onSkipped?.();
    } catch {
      toast('Could not skip. Try again.', 'warn');
      this.setBusy(false);
    }
  }

  async leave() {
    if (this.busy || this.closed) return;
    this.setBusy(true);
    await this.flushNow(false);
    this.destroy();
    this.o.onLeave?.();
  }

  /** @param {boolean} busy */
  setBusy(busy) {
    this.busy = busy;
    this.view.locked = busy;
    this.o.mount.classList.toggle('is-busy', busy);
  }

  /** Tutorial support: mark a cell, or clear the mark. @param {{ col: number, row: number } | null} cell */
  hint(cell) {
    this.view.setHint(cell);
  }

  /** @param {boolean} locked */
  lock(locked) {
    this.view.locked = locked;
    this.o.mount.classList.toggle('is-locked', locked);
  }

  destroy() {
    this.closed = true;
    this.view.destroy();
    window.clearTimeout(this.flushTimer);
    window.clearTimeout(this.statusTimer);
    window.clearInterval(this.heartbeat);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.o.mount.removeEventListener('pointerdown', this.onPointer);
    this.o.mount.removeEventListener('keydown', this.onKeyInput);
  }
}
