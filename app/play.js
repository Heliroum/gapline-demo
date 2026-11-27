// @ts-check
/**
 * Play controller: one attempt at one offered puzzle.
 *
 * The browser applies moves locally with the shared engine for instant
 * feedback and streams them to the server, which replays them and remains the
 * authority on the board, the score, completion and the reward.
 */
import { api, ApiError } from './api.js';
import { BoardView } from './board.js';
import { h, coinWord, toast, dialog, prefersReducedMotion } from './ui.js';
import { checkMove, applyMoveUnchecked, describeBoard, resetMoves } from '../engine/engine.js';

const WHY = {
  no_tokens: 'No spacers left. Tap a spacer to take one back.',
  height_cap: 'That column is already at the top.',
  no_brick_above: 'A spacer has to go under a brick.',
  not_a_gap: 'There is no spacer there.',
};
const IDLE_CAP_MS = 30000;

/**
 * @typedef {Object} PlayOptions
 * @property {any} offer          Public offer from the server.
 * @property {any} attempt        Public attempt (moves, board) from the server.
 * @property {HTMLElement} mount  Where to render.
 * @property {boolean} skipAllowed
 * @property {(result: any) => void} onComplete
 * @property {() => void} onSkipped
 * @property {() => void} onLeave
 * @property {boolean} [tutorial]         Practice puzzle: no skip/leave row, optional move filter.
 * @property {(move: any) => boolean} [allowMove]   Tutorial gate for a move.
 * @property {(move: any) => void} [onMove]
 */

export class PlayController {
  /** @param {PlayOptions} o */
  constructor(o) {
    this.o = o;
    this.puzzle = o.offer.puzzle;
    this.attemptId = o.attempt.attemptId;
    /** @type {string[]} */ this.board = o.attempt.board.slice();
    /** @type {any[]} */ this.moves = o.attempt.moves.slice();
    this.sent = this.moves.length;
    this.timeBase = this.moves.length ? this.moves[this.moves.length - 1][3] || 0 : 0;
    this.pageStart = performance.now();
    this.activeMs = 0;
    this.lastInput = performance.now();
    this.busy = false;
    this.closed = false;
    /** @type {Promise<void>} */ this.chain = Promise.resolve();
    this.flushTimer = 0;
    this.heartbeat = 0;
    this.build();
  }

  build() {
    const o = this.o;
    const p = this.puzzle;
    this.el = {
      score: h('span', { class: 'hud-score-n' }),
      target: h('span', { class: 'hud-target-n', text: String(p.target) }),
      bar: h('div', { class: 'bar-fill' }),
      tokens: h('div', { class: 'pips', 'aria-hidden': 'true' }),
      tokensText: h('span', { class: 'hud-small' }),
      complete: /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary btn-big', type: 'button', text: 'Complete puzzle', onClick: () => void this.submit() })),
      reset: /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-plain', type: 'button', text: 'Reset', onClick: () => this.reset() })),
      live: h('div', { class: 'sr-only', 'aria-live': 'polite' }),
      hintLine: h('p', { class: 'hud-hint' }),
    };
    const canvas = /** @type {HTMLCanvasElement} */ (
      h('canvas', { class: 'board', tabindex: '0', role: 'application', 'aria-label': 'Puzzle board. Arrow keys move the cursor. Enter slides a spacer under the selected brick or takes a selected spacer back.' })
    );
    const well = h('div', { class: 'board-well' }, canvas);
    this.view = new BoardView(canvas, {
      onAct: (cell) => this.act(cell),
      reducedMotion: prefersReducedMotion(),
      maxHeight: () => Math.max(200, window.innerHeight - (o.tutorial ? 420 : 330)),
    });

    const head = h(
      'div',
      { class: 'hud' },
      h(
        'div',
        { class: 'hud-row' },
        h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Score' }), h('div', { class: 'hud-score' }, this.el.score, h('span', { class: 'hud-slash', text: '/' }), this.el.target)),
        h('div', { class: 'hud-block hud-block-right' }, h('span', { class: 'hud-label', text: 'Spacers left' }), this.el.tokens, this.el.tokensText),
      ),
      h('div', { class: 'bar', role: 'progressbar', 'aria-label': 'Score toward target', 'aria-valuemin': '0', 'aria-valuemax': String(p.target) }, this.el.bar),
    );

    const actions = h('div', { class: 'play-actions' }, this.el.reset);
    if (!o.tutorial) {
      if (o.skipAllowed) actions.append(h('button', { class: 'btn btn-plain', type: 'button', text: 'Skip', onClick: () => void this.skip() }));
      actions.append(h('button', { class: 'btn btn-plain', type: 'button', text: 'Leave', onClick: () => void this.leave() }));
    }
    actions.append(this.el.complete);

    o.mount.replaceChildren(head, well, this.el.hintLine, actions, this.el.live);
    this.view.setPuzzle(p, this.board);
    this.refresh(true);

    this.onResize = () => this.view.layout();
    this.onInput = () => this.touch();
    this.onVisibility = () => {
      api.log('visibility_change', { visible: document.visibilityState === 'visible', where: 'play' }, this.ids());
      if (document.visibilityState === 'hidden') this.flushNow(true);
      else this.lastInput = performance.now();
    };
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('pointerdown', this.onInput);
    canvas.addEventListener('keydown', this.onInput);
    this.heartbeat = window.setInterval(() => {
      api.log('activity_heartbeat', { activeMs: Math.round(this.activeMs), msSinceInput: Math.round(performance.now() - this.lastInput), visible: document.visibilityState === 'visible' }, this.ids());
    }, 20000);
    // Sizes depend on fonts and layout that settle a frame later.
    requestAnimationFrame(() => this.view.layout());
  }

  ids() {
    return { offerId: this.o.offer.offerId, attemptId: this.attemptId };
  }

  /** Count time since the previous input as active, up to a cap, so an idle tab is not counted as play. */
  touch() {
    const now = performance.now();
    this.activeMs += Math.min(IDLE_CAP_MS, now - this.lastInput);
    this.lastInput = now;
  }

  now() {
    return Math.round(this.timeBase + (performance.now() - this.pageStart));
  }

  /** @param {{ col: number, row: number, kind: 'brick' | 'gap' }} cell */
  act(cell) {
    if (this.busy || this.closed) return;
    const move = { col: cell.col, pos: cell.row, op: /** @type {'+' | '-'} */ (cell.kind === 'gap' ? '-' : '+') };
    if (this.o.allowMove && !this.o.allowMove(move)) {
      this.view.shake(cell.col);
      return;
    }
    const reason = checkMove(this.puzzle, this.board, move);
    if (reason) {
      this.view.shake(cell.col);
      toast(WHY[/** @type {keyof typeof WHY} */ (reason)] || 'That move is not allowed.', 'warn');
      api.log('illegal_move_attempt', { reason, move: [move.col, move.pos, move.op] }, this.ids());
      return;
    }
    this.board = applyMoveUnchecked(this.board, move);
    this.moves.push([move.col, move.pos, move.op, this.now()]);
    this.view.setBoard(this.board, move);
    this.refresh(false);
    this.scheduleFlush();
    this.o.onMove?.(move);
  }

  reset() {
    if (this.busy || this.closed) return;
    const undo = resetMoves(this.board);
    if (!undo.length) return;
    for (const m of undo) {
      this.board = applyMoveUnchecked(this.board, m);
      this.moves.push([m.col, m.pos, m.op, this.now()]);
    }
    api.log('board_reset', { spacersCleared: undo.length }, this.ids());
    this.view.setBoard(this.board);
    this.refresh(false);
    this.scheduleFlush();
  }

  /** @param {boolean} first */
  refresh(first) {
    const d = describeBoard(this.puzzle, this.board);
    const p = this.puzzle;
    this.el.score.textContent = String(d.detail.score);
    const pct = Math.max(0, Math.min(100, (d.detail.score / p.target) * 100));
    this.el.bar.style.width = `${pct}%`;
    this.el.bar.parentElement?.setAttribute('aria-valuenow', String(Math.min(d.detail.score, p.target)));
    this.el.bar.classList.toggle('bar-full', d.complete);
    const left = p.tokenLimit - d.gapsUsed;
    this.el.tokensText.textContent = `${left} of ${p.tokenLimit}`;
    if (p.tokenLimit <= 20) {
      this.el.tokens.replaceChildren(...Array.from({ length: p.tokenLimit }, (_, i) => h('span', { class: `pip${i < left ? ' pip-on' : ''}` })));
    } else this.el.tokens.replaceChildren();
    this.el.complete.disabled = !d.complete;
    this.el.complete.classList.toggle('btn-ready', d.complete);
    this.el.reset.disabled = d.gapsUsed === 0;
    const bonus = d.detail.fullRows.length ? ` · ${d.detail.fullRows.length} full row${d.detail.fullRows.length > 1 ? 's' : ''} (+${d.detail.bonus})` : '';
    this.el.hintLine.textContent = d.complete
      ? `Target reached${bonus}. Press Complete when you are ready.`
      : `${p.target - d.detail.score} more to reach the target${bonus}.`;
    if (!first) this.el.live.textContent = `Score ${d.detail.score} of ${p.target}. ${left} spacers left.`;
    this.complete = d.complete;
  }

  scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = 0;
      this.flushNow(false);
    }, 2000);
  }

  /** Send moves the server has not seen. Calls are chained so they arrive in order. @param {boolean} keepalive */
  flushNow(keepalive) {
    if (this.closed) return this.chain;
    this.chain = this.chain.then(async () => {
      if (this.sent >= this.moves.length || this.closed) return;
      const from = this.sent;
      const batch = this.moves.slice(from);
      try {
        const res = await api.call('POST', '/api/attempt/moves', { attemptId: this.attemptId, fromIndex: from, moves: batch, clientActiveMs: Math.round(this.activeMs) }, { keepalive });
        if (res.ok) this.sent = Math.max(this.sent, res.total);
        else this.resync(res);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status >= 500 || err.status === 0) return; // offline or server hiccup: retry on the next flush
        if (err.code === 'attempt_closed' || err.code === 'unknown_attempt') this.closed = true;
      }
    });
    return this.chain;
  }

  /** The server's board wins. @param {any} res */
  resync(res) {
    this.board = res.board.slice();
    this.moves = this.moves.slice(0, res.total);
    this.sent = res.total;
    this.view.setBoard(this.board);
    this.refresh(false);
    toast('Board re-synced with the server.', 'warn');
  }

  async submit() {
    if (this.busy || this.closed || !this.complete) return;
    this.setBusy(true);
    try {
      await this.flushNow(false);
      const res = await api.call('POST', '/api/attempt/submit', {
        attemptId: this.attemptId,
        fromIndex: this.sent,
        moves: this.moves.slice(this.sent),
        clientActiveMs: Math.round(this.activeMs),
      });
      if (res.complete) {
        this.destroy();
        this.o.onComplete(res);
        return;
      }
      if (res.rejected) this.resync(res);
      else toast('The server scored this below the target. Keep going.', 'warn');
    } catch (err) {
      toast(err instanceof ApiError && err.status < 500 && err.status > 0 ? 'This puzzle is already closed.' : 'Could not reach the server. Try again.', 'warn');
    }
    this.setBusy(false);
  }

  async skip() {
    if (this.busy || this.closed) return;
    const reward = this.o.offer.reward;
    const choice = await dialog({
      title: 'Skip this puzzle?',
      body: [`Skipping moves on to the next round. You will not earn this puzzle's ${reward} ${coinWord(reward)}, and it will not come back.`],
      buttons: [
        { id: 'stay', label: 'Keep playing', kind: 'primary' },
        { id: 'skip', label: 'Skip puzzle', kind: 'danger' },
      ],
    });
    if (choice !== 'skip') return;
    this.setBusy(true);
    try {
      await this.flushNow(false);
      await api.call('POST', '/api/offer/skip', { offerId: this.o.offer.offerId });
      this.destroy();
      this.o.onSkipped();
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
    this.o.onLeave();
  }

  /** @param {boolean} busy */
  setBusy(busy) {
    this.busy = busy;
    this.view.locked = busy;
    this.o.mount.classList.toggle('is-busy', busy);
  }

  /** Tutorial support: point at a cell, or clear the pointer. @param {{ col: number, row: number } | null} cell */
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
    window.clearTimeout(this.flushTimer);
    window.clearInterval(this.heartbeat);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}

