// @ts-check
/**
 * Showcase backend: a stand-in for the server that runs inside the browser.
 *
 * It answers the same requests as the real server (src/server/http.js) from
 * data bundled with the page, so the game screens run unchanged on a static
 * host such as GitHub Pages. It is for showing the design only:
 *   - nothing is recorded or sent anywhere;
 *   - progress lives in this browser's local storage;
 *   - the browser checks its own moves with the shared engine, so the rules
 *     are identical but nobody else verifies them.
 * The real study system is the server. This file never runs there.
 */
import { checkMove, applyMoveUnchecked, scoreBoard, resetMoves } from '../engine/engine.js';
import { SOURCES, SRC_PLAYER } from '../shared/history.js';
import { createPool, designs } from './playtest-data.js';
import { UI_VERSION } from '../shared/version.js';

export class LocalError extends Error {
  /** @param {string} code @param {number} [status] @param {any} [detail] */
  constructor(code, status = 400, detail) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export const STORE_KEY = 'gapline.showcase.v2';
export const POOL_KEY = 'gapline.showcase.pool.v1';

/** @param {{data:any, storage:any, calibration?:boolean}} opts */
export function createLocalBackend({ data, storage, calibration=false }) {
  const pool = data.pool ? createPool(data.pool) : null;
  const key = pool ? POOL_KEY : STORE_KEY;
  if (pool) data={...data, arms:designs, tutorial:{...data.tutorial,practice:pool.practice}};
  const slot = () => ({ results: /** @type {{ status: string, earned: number }[]} */ ([]), attempt: /** @type {any} */ (null), attempts: 0, last: /** @type {any} */ (null) });
  const fresh = () => ({
    buildId: data.buildId,
    armId: pool && calibration ? 'A0' : data.defaultArm,
    ...(pool ? {allowSkip:true, previewDone:false, run:0} : {}),
    tutorialDone: false,
    balance: 0,
    owned: /** @type {string[]} */ ([]),
    tutorial: slot(),
    round: slot(),
    session: /** @type {any} */ (null),
  });

  const load = () => {
    try {
      const saved = JSON.parse(storage?.getItem(key) || 'null');
      // v6 changes lessons only. The previous pool seed, offer keys, practice
      // and board rules are identical. Never migrate a different generator.
      if (pool && saved?.buildId==='59da91055752' && data.buildId==='55ba298a5e9a')
        saved.buildId=data.buildId;
      if (saved && saved.buildId === data.buildId && data.arms.some((/** @type {any} */ a) => a.id === saved.armId)) return saved;
    } catch {
      /* unreadable storage: start fresh */
    }
    const next=fresh();
    // An old wide board cannot be resumed as a different board. Carry the
    // wallet and tutorial forward, leaving both previous saves untouched.
    if(pool) try {
      const old=JSON.parse(storage?.getItem(calibration?'gapline.playtest.v1':STORE_KEY)||'null');
      if(old && Number.isSafeInteger(old.balance) && old.balance>=0 && Array.isArray(old.owned)) {
        next.balance=old.balance;
        next.owned=old.owned.filter(id=>data.cards.cards.some(c=>c.id===id));
        next.tutorialDone=!!old.tutorialDone;
      }
    } catch {}
    return next;
  };
  let st = load();
  let volatile = false;
  const save = () => {
    try {
      storage?.setItem(key, JSON.stringify(st));
    } catch {
      volatile = true; // Keep this page playable when storage is full or blocked.
    }
  };

  const arm = () => {
    const a=data.arms.find(x=>x.id===st.armId);
    return pool ? {...a,rules:{skipAllowed:st.allowSkip,retryAllowed:true}} : a;
  };
  const questionsDue=()=>pool && st.tutorialDone && !st.previewDone && /^[AH][023]$/.test(st.armId);
  /** @param {'round' | 'tutorial'} kind @returns {{ reward: number, puzzle: any, solution: any[] }[]} */
  const listFor = (kind) => (kind === 'tutorial' ? data.tutorial.practice : pool ? [] : arm().rounds);
  /** @param {'round' | 'tutorial'} kind */
  const holder = (kind) => (kind === 'tutorial' ? st.tutorial : st.round);
  /** @param {'round' | 'tutorial'} kind @param {number} position */
  const offerIdFor = (kind, position) => `${kind === 'tutorial' ? 'practice' : pool ? st.armId+'-'+st.run : st.armId}:${kind}:${position}`;
  const randomId = () => Math.random().toString(36).slice(2, 12);

  /** @param {'round' | 'tutorial'} kind */
  const openOffer = (kind) => {
    const list = listFor(kind);
    const position = holder(kind).results.length;
    const unlimited=pool && kind==='round';
    if (!unlimited && position >= list.length) return null;
    const item = unlimited ? pool.at(st.armId,position,st.round.target) : list[position];
    return {
      position,
      item,
      offer: { offerId: offerIdFor(kind, position), kind, round: position + 1, totalRounds: unlimited ? null : list.length, reward: item.reward, band: null, puzzle: item.puzzle },
    };
  };

  /** @param {any} a */
  const publicAttempt = (a) => (a ? { attemptId: a.id, attemptNo: a.no, moves: a.moves, board: a.board, score: a.score, outcome: 'in_progress', clockMs: a.clock || 0 } : null);

  /** Which slot an attempt id belongs to. @param {string} attemptId */
  const kindOfAttempt = (attemptId) => {
    for (const kind of /** @type {('round' | 'tutorial')[]} */ (['round', 'tutorial'])) {
      const h = holder(kind);
      if (h.attempt?.id === attemptId || h.last?.attemptId === attemptId) return kind;
    }
    throw new LocalError('unknown_attempt', 404);
  };

  /** @param {'round' | 'tutorial'} kind */
  const startAttempt = (kind) => {
    const h = holder(kind);
    const open = openOffer(kind);
    if (!open) throw new LocalError('offer_closed', 409);
    if (!h.attempt) {
      h.attempts += 1;
      const board = open.item.puzzle.columns.slice();
      h.attempt = { id: `${open.offer.offerId}#${h.attempts}`, no: h.attempts, moves: [], board, score: scoreBoard(open.item.puzzle.guides, board).score, clock: 0 };
    }
    return h.attempt;
  };

  /**
   * Same contract as the server: moves already held are skipped, an illegal
   * move stops the batch and the held board is returned.
   * @param {'round' | 'tutorial'} kind @param {any} a @param {number} fromIndex @param {any[]} moves
   */
  const applyMoves = (kind, a, fromIndex, moves) => {
    const open = openOffer(kind);
    if (!open) throw new LocalError('offer_closed', 409);
    const puzzle = open.item.puzzle;
    if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex > a.moves.length) {
      return { ok: false, reason: 'out_of_sync', total: a.moves.length, board: a.board, score: a.score };
    }
    if (!Array.isArray(moves)) throw new LocalError('bad_moves', 400);
    if (pool && (fromIndex + moves.length < a.moves.length || moves.slice(0,a.moves.length-fromIndex)
        .some((m,i)=>JSON.stringify(m)!==JSON.stringify(a.moves[fromIndex+i])))) {
      return {ok:false,reason:'stale_board',total:a.moves.length,board:a.board,score:a.score,moves:a.moves};
    }
    let board = a.board;
    let rejected = null;
    let applied = 0;
    for (const m of moves.slice(a.moves.length - fromIndex)) {
      const move = Array.isArray(m) ? { col: m[0], pos: m[1], op: m[2] } : null;
      const reason = move ? checkMove(puzzle, board, move) : 'bad_move';
      if (reason) {
        rejected = reason;
        break;
      }
      board = applyMoveUnchecked(board, /** @type {any} */ (move));
      // Same log entry as the server keeps: [col, pos, op, timeMs, source, action] (shared/history.js).
      const ms = Number.isFinite(m[3]) ? Math.max(0, Math.round(m[3])) : null;
      a.moves.push([m[0], m[1], m[2], ms, SOURCES.includes(m[4]) ? m[4] : SRC_PLAYER, Number.isInteger(m[5]) ? m[5] : null]);
      if (ms != null && ms > (a.clock || 0)) a.clock = ms;
      applied++;
    }
    a.board = board;
    a.score = scoreBoard(puzzle.guides, board).score;
    return rejected
      ? { ok: false, reason: rejected, total: a.moves.length, board, score: a.score, applied }
      : { ok: true, total: a.moves.length, board, score: a.score, target: puzzle.target, complete: a.score >= puzzle.target, applied };
  };

  /** Close the open offer as completed and pay its fixed reward once. @param {'round' | 'tutorial'} kind @param {any} a */
  const complete = (kind, a) => {
    const h = holder(kind);
    const open = /** @type {NonNullable<ReturnType<typeof openOffer>>} */ (openOffer(kind));
    const reward = open.item.reward;
    if (pool && kind==='round') delete st.round.target;
    h.results.push({ status: 'completed', earned: reward });
    h.attempt = null;
    h.last = { attemptId: a.id, score: a.score, target: open.item.puzzle.target, reward };
    st.balance += reward;
    if (kind === 'round' && st.session) {
      st.session.completed += 1;
      st.session.earned += reward;
    }
    return { complete: true, duplicate: false, score: a.score, target: open.item.puzzle.target, reward, balance: st.balance };
  };

  /** @param {any} card */
  const priceOf = (card) => card.price ?? data.cards.price;

  const rewardPath = () => {
    if(pool) return {scope:'none',items:[],totalRounds:null};
    const a = arm();
    const scope = a.preview?.rewardPath?.scope || 'none';
    const count = a.preview?.rewardPath?.count ?? null;
    const position = st.round.results.length;
    const first = scope === 'all' ? 0 : position;
    const last = scope === 'all' ? a.rounds.length : scope === 'upcoming' ? Math.min(a.rounds.length, position + count) : position;
    const items = [];
    for (let i = first; i < last; i++) {
      /** @type {any} */ const item = { round: i + 1, reward: a.rounds[i].reward, status: i < position ? st.round.results[i].status : i === position ? 'current' : 'upcoming' };
      if (a.preview?.showBoardSize) item.size = { columns: a.rounds[i].puzzle.columns.length, rows: a.rounds[i].puzzle.heightCap };
      items.push(item);
    }
    return { scope, count, showBoardSize: a.preview?.showBoardSize === true, showDifficulty: false, version: null, bandNote: null, totalRounds: a.rounds.length, items };
  };

  const summarize = () => {
    const a = arm();
    const results = st.round.results;
    const count = (/** @type {string} */ status) => results.filter((/** @type {any} */ r) => r.status === status).length;
    const live = st.round.attempt;
    const openItem = live ? (pool ? pool.at(st.armId,results.length,st.round.target) : a.rounds[results.length]) : null;
    return {
      open: openItem ? { round: results.length + 1, rewardOffered: openItem.reward, atTarget: live.score >= openItem.puzzle.target, moves: live.moves.length, ...(pool ? {retryId:live.id} : {}) } : null,
      session: { completed: st.session?.completed ?? 0, skipped: st.session?.skipped ?? 0, earned: st.session?.earned ?? 0 },
      overall: {
        completed: count('completed'),
        skipped: count('skipped'),
        earned: results.reduce((/** @type {number} */ s, /** @type {any} */ r) => s + r.earned, 0),
        roundsClosed: results.length,
        totalRounds: pool ? null : a.rounds.length,
        finished: !pool && results.length >= a.rounds.length,
      },
      rounds: results.map((/** @type {any} */ r, /** @type {number} */ i) => ({ round: i + 1, outcome: r.status, rewardOffered: pool ? pool.rewardAt(st.armId,i) : a.rounds[i].reward, earned: r.earned })),
      balance: st.balance,
    };
  };

  const buildState = () => {
    const a = arm();
    const position = st.round.results.length;
    const current = pool?.at(st.armId,position,st.round.target);
    const prices = [...new Set(data.cards.cards.map(priceOf))].sort((x, y) => x - y);
    return {
      phase: 'showcase',
      ...(pool ? {openPool:true, toy:true} : {}),
      dataClass: 'none',
      uiVersion: UI_VERSION,
      recording: false,
      notice: data.notice || null,
      sessionId: st.session?.id ?? null,
      sessionEnded: st.session?.ended === true,
      consent: null,
      tutorial: {
        required: data.tutorial.required === true,
        skippable: data.tutorial.skippable === true,
        done: st.tutorialDone,
        version: data.tutorial.version,
        lessons: data.tutorial.lessons || [],
        practiceText: data.tutorial.practiceText || null,
        practiceCount: data.tutorial.practice.length,
      },
      baseline: questionsDue() ? {due:true,questions:data.pool.questions,version:data.pool.version} : null,
      eligible: (st.tutorialDone || data.tutorial.required !== true) && !questionsDue(),
      assigned: !pool || (st.tutorialDone && !questionsDue()),
      balance: st.balance,
      coinsHelp: `Coins can be traded for postcards: pictures to keep. ${prices.length === 1 ? `Each postcard costs ${prices[0]} coins.` : `Postcards cost ${prices[0]} to ${prices[prices.length - 1]} coins.`}`,
      cards: { available: true, redemptionOpen: true },
      progress: { totalRounds: pool ? null : a.rounds.length, position, finished: !pool && position >= a.rounds.length },
      rewardPath: rewardPath(),
      rules: { skipAllowed: a.rules.skipAllowed === true, retryAllowed: a.rules.retryAllowed !== false, progression: a.rules.skipAllowed === true ? 'skippable' : 'completion_gated' },
      survey: null,
      // The showcase lets a finished sequence be played again; the real system never re-opens a schedule.
      afterSchedule: { practice: false, practiceLeft: 0, replay: !pool },
      cardsOwned: st.owned.length,
      summary: summarize(),
      devTools: pool ? {armId:st.armId,arms:designs,showcase:true,pool:true,position,
        task:current.role,minMoves:current.minMoves,target:current.puzzle.target,
        levels:pool.targets(pool.at(st.armId,position))} : { armId: st.armId, arms: data.arms.map((/** @type {any} */ x) => ({ id: x.id, label: x.label, weight: x.weight })), assignedBy: 'showcase', showcase: true },
    };
  };

  /** @type {Record<string, (body: any) => any>} */
  const routes = {
    'POST /api/player': () => ({ playerKey: 'local' }),

    'POST /api/session': (body) => {
      if (pool && st.session?.ended && body.restoreOnly)
        return { sessionId: st.session.id, isNew: false, state: buildState() };
      const live = st.session && !st.session.ended && st.session.id === body.sessionId;
      if (!live) st.session = { id: `s_${randomId()}`, ended: false, completed: 0, skipped: 0, earned: 0 };
      save();
      return { sessionId: st.session.id, isNew: !live, state: buildState() };
    },

    'GET /api/state': () => buildState(),

    'POST /api/baseline': () => {
      // This is a visual rehearsal. Discard the answers before any storage write.
      if (!pool || !st.tutorialDone) throw new LocalError('tutorial_required',409);
      st.previewDone=true;
      save();
      return {state:buildState()};
    },

    'POST /api/offer': (body) => {
      // The showcase has no after-schedule practice; it offers "Play again" instead.
      if (body.kind === 'practice') return { finished: true, totalRounds: 0 };
      const kind = body.kind === 'tutorial' ? 'tutorial' : 'round';
      if (kind === 'round' && data.tutorial.required && !st.tutorialDone) throw new LocalError('tutorial_required', 409);
      const open = openOffer(kind);
      if (!open) return { finished: true, totalRounds: listFor(kind).length };
      const attempt = publicAttempt(holder(kind).attempt);
      if (pool && kind==='round' && !attempt) open.offer.puzzle = null;
      return { finished: false, offer: open.offer, attempt };
    },

    'POST /api/attempt/start': (body) => {
      const kind = /** @type {'round' | 'tutorial'} */ (['round', 'tutorial'].find((k) => openOffer(/** @type {any} */ (k))?.offer.offerId === body.offerId));
      if (!kind) throw new LocalError('offer_closed', 409);
      const attempt = startAttempt(kind);
      save();
      return { attempt: publicAttempt(attempt), ...(pool && kind==='round' ? {puzzle:openOffer(kind)?.item.puzzle} : {}) };
    },

    'POST /api/attempt/retry': (body) => {
      const h = st.round;
      if (!pool || !h.attempt) throw new LocalError('attempt_closed',409);
      if (h.attempt.id === body.attemptId) {
        h.attempt = null;
        const a = startAttempt('round');
        a.previous = body.attemptId;
        save();
      } else if (h.attempt.previous !== body.attemptId) throw new LocalError('attempt_closed',409);
      return {attempt:publicAttempt(h.attempt)};
    },

    'POST /api/attempt/moves': (body) => {
      const kind = kindOfAttempt(body.attemptId);
      const a = holder(kind).attempt;
      if (!a || a.id !== body.attemptId) throw new LocalError('attempt_closed', 409);
      const res = applyMoves(kind, a, body.fromIndex, body.moves);
      save();
      return res;
    },

    'POST /api/attempt/submit': (body) => {
      const kind = kindOfAttempt(body.attemptId);
      const h = holder(kind);
      if (h.last?.attemptId === body.attemptId) {
        // A repeat of a finished submission changes nothing and pays nothing.
        return { complete: true, duplicate: true, score: h.last.score, target: h.last.target, reward: h.last.reward, balance: st.balance, state: buildState() };
      }
      const a = h.attempt;
      const res = applyMoves(kind, a, body.fromIndex ?? a.moves.length, body.moves ?? []);
      if (!res.ok) {
        save();
        return { complete: false, rejected: true, ...res, target: /** @type {any} */ (openOffer(kind)).item.puzzle.target };
      }
      if (!res.complete) {
        save();
        return { complete: false, score: res.score, target: res.target, total: res.total, board: res.board };
      }
      const done = complete(kind, a);
      save();
      return { ...done, state: buildState() };
    },

    'POST /api/offer/skip': (body) => {
      const open = openOffer('round');
      if (!open || open.offer.offerId !== body.offerId) throw new LocalError('offer_closed', 409);
      if (arm().rules.skipAllowed !== true) throw new LocalError('skip_not_allowed', 403);
      if (pool) delete st.round.target;
      st.round.results.push({ status: 'skipped', earned: 0 });
      st.round.attempt = null;
      if (st.session) st.session.skipped += 1;
      save();
      return { skipped: true, balance: st.balance, state: buildState() };
    },

    'POST /api/tutorial/complete': () => {
      if (!st.tutorialDone) {
        if (st.tutorial.results.length < data.tutorial.practice.length) throw new LocalError('tutorial_practice_incomplete', 409);
        st.tutorialDone = true;
        save();
      }
      return { done: true, state: buildState() };
    },

    'POST /api/exit': () => {
      if (st.session) st.session.ended = true;
      save();
      return { summary: summarize() };
    },

    // Showcase only: start the same example sequence again. Coins and postcards stay.
    'POST /api/replay': () => {
      if(pool)throw new LocalError('open_pool',409);
      if (st.round.results.length < arm().rounds.length) throw new LocalError('schedule_not_finished', 409);
      st.round = slot();
      if (st.session) Object.assign(st.session, { completed: 0, skipped: 0, earned: 0, ended: false });
      save();
      return { state: buildState() };
    },

    // Browser-observed events go nowhere in the showcase.
    'POST /api/events': () => ({ stored: 0, rejected: 0, duplicates: 0 }),

    'GET /api/cards': () => ({
      catalogVersion: data.cards.catalogVersion,
      placeholder: data.cards.placeholder === true,
      notice: data.cards.notice || null,
      currency: data.cards.currency,
      balance: st.balance,
      explanation: data.cards.explanation || null,
      redemption: { open: true, timing: 'anytime', closedText: null },
      interest: null,
      cards: data.cards.cards.map((/** @type {any} */ c) => ({
        id: c.id,
        name: c.name,
        number: c.number ?? null,
        blurb: c.blurb || '',
        art: c.art,
        price: priceOf(c),
        owned: st.owned.includes(c.id),
        shareId: st.owned.includes(c.id) ? c.id : null,
      })),
    }),

    'POST /api/cards/redeem': (body) => {
      const card = data.cards.cards.find((/** @type {any} */ c) => c.id === body.cardId);
      if (!card) return { ok: false, reason: 'unknown_card', balance: st.balance, price: null };
      if (st.owned.includes(card.id)) return { ok: true, already: true, balance: st.balance, cardId: card.id, shareId: card.id };
      const price = priceOf(card);
      if (st.balance < price) return { ok: false, reason: 'insufficient_balance', balance: st.balance, price };
      st.balance -= price;
      st.owned.push(card.id);
      save();
      return { ok: true, already: false, balance: st.balance, cardId: card.id, shareId: card.id };
    },

    // ---- showcase controls (the DEMO button)
    'POST /api/dev/target': (body) => {
      if (!pool || !st.round.attempt || st.round.attempt.id!==body.attemptId)
        throw new LocalError('attempt_closed',409);
      const allowed=pool.targets(pool.at(st.armId,st.round.results.length));
      if (!allowed.some(x=>x.target===body.target)) throw new LocalError('bad_target',400);
      st.round.target=body.target;
      save();
      return {state:buildState()};
    },
    'POST /api/dev/skip-rule': (body) => {
      if(!pool || typeof body.allowed!=='boolean')throw new LocalError('bad_rule',400);
      st.allowSkip=body.allowed;
      save();
      return {state:buildState()};
    },
    'POST /api/dev/reassign': (body) => {
      const armId = body.armId || st.armId;
      if (!data.arms.some((/** @type {any} */ a) => a.id === armId)) throw new LocalError('unknown_arm', 400);
      st.armId = armId;
      if(pool) {
        st.run++;
        if(body.resetTutorial)st.previewDone=false;
      }
      st.round = slot();
      if (st.session) Object.assign(st.session, { completed: 0, skipped: 0, earned: 0, ended: false });
      if (body.resetTutorial) {
        st.tutorialDone = false;
        st.tutorial = slot();
      }
      save();
      return { state: buildState() };
    },

    'POST /api/dev/grant': (body) => {
      const amount = Number(body.amount);
      if (!Number.isInteger(amount) || amount < 0 || amount > 100000) throw new LocalError('bad_amount', 400);
      st.balance += amount;
      save();
      return { balance: st.balance, state: buildState() };
    },

    'POST /api/dev/solve': (body) => {
      const kind = body.kind === 'tutorial' ? 'tutorial' : 'round';
      const open = openOffer(kind);
      if (!open) throw new LocalError('nothing_to_solve', 409);
      const a = startAttempt(kind);
      const undo = resetMoves(a.board).map((m) => [m.col, m.pos, m.op, null]);
      const res = applyMoves(kind, a, a.moves.length, [...undo, ...open.item.solution.map((/** @type {any[]} */ m) => [m[0], m[1], m[2], null])]);
      if (!res.ok || !res.complete) throw new LocalError('solution_failed', 500);
      const done = complete(kind, a);
      save();
      return { ...done, state: buildState() };
    },

    'POST /api/dev/reset': () => {
      const session = st.session;
      const run=st.run;
      st = fresh();
      if(pool)st.run=run+1;
      st.session = session ? { id: session.id, ended: false, completed: 0, skipped: 0, earned: 0 } : null;
      save();
      return { state: buildState() };
    },
  };

  return {
    /** @param {string} method @param {string} path @param {any} [body] */
    handle(method, path, body = {}) {
      if(pool){
        if (storage && !volatile) st=load();
        if((!st.tutorialDone || questionsDue()) && (
            (path==='/api/offer' && body.kind!=='tutorial') ||
            (path==='/api/attempt/start' && body.offerId!==openOffer('tutorial')?.offer.offerId)))
          throw new LocalError('onboarding_required',409);
      }
      const route = routes[`${method} ${path}`];
      if (!route) throw new LocalError('not_found', 404);
      return route(body || {});
    },
  };
}
