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
import { sound } from './audio.js';
import { h, icon, coins, coinWord, toast, dialog, prefersReducedMotion } from './ui.js';
import { checkMove, applyMoveUnchecked, describeBoard, resetMoves, scoreBoard } from '../engine/engine.js';
import { undoStackFromLog, inverseMoves, SRC_PLAYER, SRC_UNDO, SRC_RESET } from '../shared/history.js';

const IDLE_CAP_MS = 30000;
const MAX_UNSENT_TIMING = 1500;

/** Shown below the amount on the round offer. @param {number} reward */
export function settlementText(reward) {
  return reward > 0
    ? 'Reach the target, then press Finish to collect. Extra points earn no extra coins.'
    : 'Reach the target, then press Finish. No coins this round.';
}

/** @param {string} guide */
function guideNames(guide) {
  return [...guide].map((ch) => BRICKS[/** @type {keyof typeof BRICKS} */ (ch)]?.name || ch).join(' or ');
}

/** Plain-language description of a cell, for the status line and screen readers. @param {import('./board.js').CellInfo} c */
export function describeCell(c) {
  const where = `Column ${c.col + 1}, row ${c.row + 1}`;
  if (c.kind === 'gap') return `${where}: spacer. Press Enter to remove it.`;
  const row = c.guide ? `Guide: ${guideNames(c.guide)}` : 'No guide';
  const name = BRICKS[/** @type {keyof typeof BRICKS} */ (c.type || 'A')].name;
  return `${where}: ${name}. ${row}. ${c.lit ? '1 point' : 'No match'}.`;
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
    this.build();
    this.observer = api.observe?.(this);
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
      bar: h('div', { class: 'bar-fill' }),
      tokens: h('div', { class: 'pips', 'aria-hidden': 'true' }),
      tokensText: h('span', { class: 'hud-small hud-spacers-n' }),
      status: h('p', { class: 'board-status', role: 'status', 'aria-live': 'polite' }),
      finish: btn('btn-primary btn-big finish', '', () => void this.submit(), 'F'),
      undo: btn('btn-plain undo', 'Undo', () => this.undo(), 'U'),
      reset: btn('btn-plain reset', 'Reset', () => this.reset(), 'R'),
    };
    this.el.finish.textContent = this.mode === 'practice' ? 'Finish practice' : reward > 0 ? 'Finish & collect' : 'Finish puzzle';
    if (reward > 0) this.el.finish.setAttribute('aria-label', `Finish & collect ${reward} ${coinWord(reward)}`);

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

    const scoreBlock = h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Score' }), h('div', { class: 'hud-score' }, this.el.score, lesson ? null : this.el.delta));
    const spacers = h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Spacers left' }), h('div', { class: 'hud-spacers' }, this.el.tokensText, this.el.tokens));
    const hudRow = h('div', { class: 'hud-row' }, scoreBlock);
    if (!lesson) {
      hudRow.append(h('div', { class: 'hud-block' }, h('span', { class: 'hud-label', text: 'Target' }), h('div', { class: 'hud-score hud-target-n', text: String(p.target) })));
    }
    hudRow.append(spacers);
    if (this.mode === 'round') {
      hudRow.append(h('div', { class: 'hud-block hud-reward' }, h('span', { class: 'hud-label', text: 'Reward' }), reward > 0 ? coins(reward) : h('span', { class: 'hud-small', text: 'no coins' })));
    }
    const head = h('div', { class: 'hud' }, hudRow);
    if (!lesson) {
      head.append(
        h(
          'div',
          { class: 'gapbar' },
          h('div', { class: 'bar', 'aria-hidden': 'true', title: `Progress from your starting score of ${this.startScore}` }, this.el.bar),
          this.el.need,
        ),
      );
    }

    const actions = h('div', { class: 'play-actions' });
    if (!lesson) {
      actions.append(this.el.undo, this.el.reset);
      if (o.onHelp) actions.append(btn('btn-plain', 'Help', () => o.onHelp?.(), '?'));
      const skip=btn('btn-plain', 'Skip', () => void this.skip());
      if (this.mode !== 'practice' && o.skipAllowed) actions.append(skip);
      if (o.leaveAllowed !== false && this.mode !== 'practice') actions.append(btn('btn-plain', 'Leave', () => void this.leave()));
      const icons = /** @type {const} */ ({ Undo: 'undo', Reset: 'reset', Help: 'help', Skip: 'skip', Leave: 'leave' });
      for (const button of actions.children) {
        button.prepend(icon(icons[/** @type {keyof typeof icons} */ (button.textContent)]));
      }
      if (this.mode === 'round') {
        if(!o.skipAllowed) skip.prepend(icon('skip'));
        const leave=actions.lastElementChild;
        this.setSkipAllowed = (/** @type {boolean} */ allowed) => {
          this.o.skipAllowed=allowed;
          if (allowed && !skip.isConnected) actions.insertBefore(skip,leave);
          else if (!allowed) skip.remove();
        };
      }
      actions.append(this.el.finish);
    }
    const key = (/** @type {string} */ text) => h('kbd', { text });
    const keys = h('div', { class: 'keys-help' },
      h('span', null, key('← ↑ ↓ →'), ' Select'),
      h('span', null, key('Enter'), ' or ', key('Space'), ' Add or remove spacer'));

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
        this.observer?.note('heartbeat');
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
    return this.complete ? this.targetText() : 'Tap a brick to lift it. Tap a spacer to take it back.';
  }

  /** @param {string} text @param {'info' | 'warn'} [tone] */
  setStatus(text, tone = 'info') {
    window.clearTimeout(this.statusTimer);
    this.el.status.textContent = text;
    this.el.status.classList.toggle('status-good', this.complete && tone !== 'warn');
    this.el.status.classList.toggle('status-warn', tone === 'warn');
  }

  /** Announce the new score alongside the move without repeating the HUD on screen. @param {string} message */
  moveFeedback(message) {
    this.setStatus(message);
    this.el.status.append(h('span', { class: 'sr-only', text: ` Score ${this.el.score.textContent}. ${this.el.need.textContent}.` }));
  }

  /** @param {import('./board.js').CellInfo | null} cell */
  showCell(cell) {
    if (cell && cell.kind !== 'empty') this.setStatus(describeCell(cell));
  }

  /** Why a move was refused, said next to the board. @param {string} reason @param {number} col */
  refuse(reason, col) {
    const why =
      {
        no_tokens: 'No spacers left. Tap one to take it back.',
        height_cap: 'This stack is at the top. Try another column.',
        no_brick_above: 'A spacer has to go under a brick.',
        not_a_gap: 'There is no spacer there.',
      }[reason] || 'That move is not allowed.';
    this.view.shake(col);
    sound('blocked');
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
    this.observer?.action();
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
      sound('blocked');
      this.setStatus(typeof allowed === 'string' ? allowed : 'Tap the brick under the arrow.', 'warn');
      return;
    }
    const reason = checkMove(this.puzzle, this.board, move);
    if (reason) return this.refuse(reason, cell.col);
    const before = describeBoard(this.puzzle, this.board);
    this.applyLogged([move], SRC_PLAYER, true);
    this.undoStack.push([move]);
    const after = this.refresh(false, before.detail.score);
    if (this.mode !== 'lesson' && !before.complete && after.complete) sound('target');
    else if (after.detail.fullRows.length > before.detail.fullRows.length) sound('row');
    else sound(move.op === '+' ? 'lift' : 'lower');
    // Only keyboard actions have a cursor. Follow the brick that rose or dropped.
    if (this.view.cursor) this.view.select(move.col, move.op === '+' ? move.pos + 1 : move.pos);
    // Guided examples already announce the change in the coach.
    if (this.mode === 'lesson') this.setStatus('');
    else this.moveFeedback(this.moveStatus(move, before.detail, after.detail));
    this.o.onMove?.(move, before, after);
  }

  /** Brief feedback on the effect of a move. @param {any} move @param {any} before @param {any} after */
  moveStatus(move, before, after) {
    if (after.score >= this.puzzle.target) return this.targetText();
    if (before.score >= this.puzzle.target) return 'Below target. Undo restores your score.';
    const rows = after.fullRows.length - before.fullRows.length;
    if (rows > 0) return rows === 1 ? 'Full row!' : `${rows} more full rows!`;
    if (rows < 0) return 'A row lost a match.';
    const matches = after.matches - before.matches;
    if (!matches) return move.op === '+' ? 'Spacer added. Same score.' : 'Spacer removed. Same score.';
    const count = Math.abs(matches);
    return `${count} ${count === 1 ? 'match' : 'matches'} ${matches > 0 ? 'gained' : 'lost'}.`;
  }

  undo() {
    if (this.busy || this.closed) return;
    const last = this.undoStack.pop();
    if (!last) return this.setStatus('Nothing to undo.');
    const before = describeBoard(this.puzzle, this.board).detail.score;
    this.applyLogged(inverseMoves(last), SRC_UNDO, true);
    sound('undo');
    const after = this.refresh(false, before);
    this.moveFeedback(`Move undone.${this.crossingNote(before, after.detail.score)}`);
  }

  reset() {
    if (this.busy || this.closed) return;
    const clear = resetMoves(this.board);
    if (!clear.length) return this.setStatus('The board is already at its starting position.');
    const before = describeBoard(this.puzzle, this.board).detail.score;
    this.applyLogged(clear, SRC_RESET, false);
    sound('reset');
    this.undoStack.push(clear);
    const after = this.refresh(false, before);
    api.log('board_reset', { spacersCleared: clear.length, scoreBefore: before, scoreAfter: after.detail.score }, this.ids());
    // No confirmation: a reset is one Undo away from being reversed.
    this.moveFeedback(`Board reset. Press Undo to restore it.${this.crossingNote(before, after.detail.score)}`);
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
    if (previousScore == null) this.el.delta.textContent = '';
    if (previousScore != null && this.mode !== 'lesson') {
      const delta = score - previousScore;
      this.el.delta.textContent = delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '';
      this.el.delta.className = `hud-delta ${delta > 0 ? 'delta-up' : 'delta-down'}`;
    }
    const left = p.tokenLimit - d.gapsUsed;
    this.el.tokensText.textContent = `${left} of ${p.tokenLimit}`;
    this.el.tokens.replaceChildren(...(p.tokenLimit <= 20 ? Array.from({ length: p.tokenLimit }, (_, i) => h('span', { class: `pip${i < left ? ' pip-on' : ''}` })) : []));
    if (this.mode !== 'lesson') {
      const need = p.target - score;
      this.el.need.textContent = need > 0 ? `${need} point${need === 1 ? '' : 's'} to go` : 'Target reached';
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
    return this.o.offer.reward > 0 ? 'Press Finish to collect your coins.' : `Press ${this.el.finish.textContent}.`;
  }

  /** A sentence for the status line when a change took the score across the target. @param {number} before @param {number} after */
  crossingNote(before, after) {
    const target = this.puzzle.target;
    if (this.mode === 'lesson') return '';
    if (before < target && after >= target) return ` ${this.targetText()}`;
    if (before >= target && after < target) return ' Below target again.';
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
        if (res.ok) {
          this.sent = Math.max(this.sent, res.total);
          this.observer?.ack(this.sent);
        }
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
    this.moves = res.moves || this.moves.slice(0, res.total);
    this.observer?.note('conflict');
    this.observer?.ack(Infinity);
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
    this.observer?.note('finish');
    const confirmed = this.moves;
    try {
      await this.flushNow(false);
      // A concurrent visit may have replaced the board while Finish was pending.
      if (this.closed || this.moves !== confirmed) return this.setBusy(false);
      const timing = this.timing();
      const res = await this.transport.submit({ attemptId: this.attemptId, fromIndex: this.sent, moves: this.moves.slice(this.sent), ...timing });
      this.delivered(timing);
      if (res.complete) {
        this.observer?.ack(Infinity);
        sound(res.reward > 0 ? 'finish' : 'row');
        this.destroy();
        this.o.onComplete?.(res);
        return;
      }
      if (res.rejected) this.resync(res);
      else this.setStatus('The server scored this board below the target. Keep going.', 'warn');
    } catch (err) {
      if (this.observer) api.log('client_error', { where: 'finish', code: err instanceof ApiError ? err.code : 'network' }, this.ids());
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
    this.observer?.note('leave');
    await this.flushNow(false);
    this.destroy();
    this.o.onLeave?.();
  }

  /** @param {boolean} busy */
  setBusy(busy) {
    this.busy = busy;
    this.observer?.note(busy ? 'busy' : 'resume');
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
    this.observer?.stop();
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
