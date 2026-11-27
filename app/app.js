// @ts-check
/**
 * Screen flow: landing -> tutorial -> (offer -> play -> result)* -> summary,
 * with the optional card catalog reachable between puzzles.
 *
 * The server owns all state. On every load the browser asks where the player
 * is and resumes there, including in the middle of a puzzle.
 */
import { api, ApiError } from './api.js';
import { h, coins, coinWord, toast, dialog, setScreen } from './ui.js';
import { PlayController } from './play.js';
import { showCards } from './cards.js';
import { drawBrick, drawToken } from './board.js';
import { parseMove } from '../engine/engine.js';

/** @type {{ state: any, lastResult: any, play: PlayController | null, previewShown: string }} */
const S = { state: null, lastResult: null, play: null, previewShown: '' };

const PHASE_TAG = { development: 'DEV BUILD', beta: 'BETA', study: '', showcase: 'SHOWCASE' };

/** False only in the browser-only showcase build, which sends nothing anywhere. */
const recording = () => S.state?.recording !== false;

// ------------------------------------------------------------------ chrome

function renderTopbar() {
  const bar = /** @type {HTMLElement} */ (document.getElementById('topbar'));
  const st = S.state;
  const tag = st ? PHASE_TAG[/** @type {keyof typeof PHASE_TAG} */ (st.phase)] : '';
  bar.replaceChildren(
    h('div', { class: 'brand' }, logo(), h('span', { class: 'brand-name', text: 'GAPLINE' }), tag ? h('span', { class: 'phase-tag', text: tag }) : null),
    h(
      'div',
      { class: 'top-actions' },
      st?.devTools ? h('button', { class: 'chip chip-dev', type: 'button', text: st.devTools.showcase ? 'DEMO' : 'DEV', 'aria-label': st.devTools.showcase ? 'Showcase controls' : 'Development tools', onClick: toggleDevTools }) : null,
      st ? h('button', { class: 'chip', type: 'button', 'aria-label': `${st.balance} ${coinWord(st.balance)}. Open postcards.`, onClick: () => void openCards() }, coins(st.balance)) : null,
      h('button', { class: 'chip chip-icon', type: 'button', 'aria-label': 'About this game', text: '?', onClick: () => void about() }),
    ),
  );
}

/** Four small bricks as a mark. */
function logo() {
  const size = 11;
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { class: 'logo', width: String(size * 4), height: String(size), 'aria-hidden': 'true' }));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ['A', 'C', 'G', 'T'].forEach((t, i) => drawBrick(g, i * size, 0, size, /** @type {any} */ (t), { lit: true }));
  return canvas;
}

/** A row of bricks used as decoration on the landing screen. */
function heroArt() {
  const s = 28;
  const rows = ['.GA.T', 'CT-AG', 'AGCTA'];
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { class: 'hero-art', width: String(s * 5), height: String(s * 3), 'aria-hidden': 'true' }));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const lit = [[0, 1], [1, 1], [1, 0], [2, 0], [2, 2], [2, 3], [0, 4], [2, 4]];
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      if (ch === '-') drawToken(g, c * s, r * s, s);
      else drawBrick(g, c * s, r * s, s, /** @type {any} */ (ch), { lit: lit.some(([lr, lc]) => lr === r && lc === c) });
    });
  });
  return canvas;
}

async function about() {
  await dialog({
    title: 'About this game',
    wide: true,
    body: [
      recording()
        ? 'Gapline is a small research prototype about how puzzle games are paced. It is a beta: things may change.'
        : 'Gapline is a small research prototype about how puzzle games are paced. This page is a design showcase of it.',
      'The puzzles come from the public Borderlands Science phase-1 data release (McGill University, MMOS and Gearbox). This is an independent project, not affiliated with or endorsed by them. Playing here does not contribute to any scientific analysis of those puzzles.',
      recording()
        ? 'No account is needed. The game stores a random ID in this browser and records gameplay only: which puzzles you were shown, your moves and their timing, and what you chose to do. It does not ask for or store your name, email or other personal details.'
        : 'The showcase runs entirely in your browser. Nothing you do is recorded or sent anywhere, and no server checks the scores. Your place and coins are kept only in this browser. The DEMO button switches between the example puzzle sequences.',
      'Coins have no cash value. They can be traded for postcards, which are pictures and do not affect the puzzles.',
    ],
    buttons: [{ id: 'ok', label: 'Close', kind: 'primary' }],
  });
}

/** @param {unknown} err @param {() => void} retry */
function failure(err, retry) {
  console.error(err);
  const offline = !(err instanceof ApiError) || err.status === 0 || err.status >= 500;
  setScreen(
    'error',
    h(
      'section',
      { class: 'panel panel-narrow' },
      h('h1', { text: offline ? 'Cannot reach the game server' : 'Something went wrong' }),
      h('p', { class: 'lede', text: offline ? 'Check your connection and try again. Your progress is saved on the server.' : 'Your progress is saved. Try again.' }),
      h('button', { class: 'btn btn-primary', type: 'button', text: 'Try again', onClick: retry }),
    ),
  );
}

/** Run a screen function, showing the retry screen if it throws. @param {() => Promise<void>} fn */
async function guard(fn) {
  try {
    await fn();
  } catch (err) {
    failure(err, () => void guard(fn));
  }
}

async function refreshState() {
  S.state = await api.call('GET', '/api/state');
  renderTopbar();
}

// ------------------------------------------------------------------ landing

function showLanding() {
  api.log('screen_shown', { screen: 'landing' });
  setScreen(
    'landing',
    h(
      'section',
      { class: 'panel panel-narrow landing' },
      heroArt(),
      h('h1', { class: 'title', text: 'Gapline' }),
      h('p', { class: 'lede', text: 'Slide spacers under bricks to line them up with the guides. Reach the target score to finish a puzzle and earn coins.' }),
      h(
        'ul',
        { class: 'points' },
        h('li', { text: 'A one-minute tutorial, then short puzzles.' }),
        h('li', { text: 'Every puzzle shows its coin reward before you start.' }),
        h('li', { text: 'Stop whenever you like. Your place is kept.' }),
      ),
      h('button', { class: 'btn btn-primary btn-big', type: 'button', text: 'Start', onClick: () => void guard(showTutorial) }),
      S.state.notice ? h('p', { class: 'fineprint', text: S.state.notice }) : null,
      h('p', { class: 'fineprint' }, recording() ? 'No account needed. Anonymous gameplay data is recorded for research. ' : 'Design showcase. Nothing is recorded or sent anywhere. ', h('button', { class: 'linklike', type: 'button', text: 'Details', onClick: () => void about() })),
    ),
  );
}

// ------------------------------------------------------------------ tutorial

async function showTutorial() {
  const res = await api.call('POST', '/api/offer', { kind: 'tutorial' });
  if (res.finished) return finishTutorial();
  const offer = res.offer;
  // Starting is idempotent: it begins the practice attempt or resumes the one in progress.
  const attempt = (await api.call('POST', '/api/attempt/start', { offerId: offer.offerId })).attempt;
  const steps = /** @type {any[]} */ (S.state.tutorial.steps);
  // Resuming a practice puzzle that already has moves: the guided step is behind us.
  let guidedDone = attempt.moves.length > 0;
  let index = guidedDone ? Math.max(0, steps.findIndex((s) => s.type === 'guided_move') + 1) : 0;

  const title = h('h2', { class: 'step-title' });
  const text = h('p', { class: 'step-text' });
  const dots = h('div', { class: 'dots', 'aria-hidden': 'true' });
  const back = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-plain', type: 'button', text: 'Back', onClick: () => show(index - 1) }));
  const next = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary', type: 'button', text: 'Next', onClick: () => show(index + 1) }));
  const mount = h('div', { class: 'play-mount' });

  setScreen(
    'tutorial',
    h('section', { class: 'panel tutorial' }, h('div', { class: 'step' }, h('div', { class: 'step-head' }, h('span', { class: 'eyebrow', text: 'Tutorial' }), dots), title, text, h('div', { class: 'step-actions' }, back, next)), mount),
  );

  const guidedMove = (/** @type {any} */ step) => /** @type {import('../engine/engine.js').Move} */ (parseMove(step.move));
  const play = new PlayController({
    offer,
    attempt,
    mount,
    skipAllowed: false,
    tutorial: true,
    allowMove: (move) => {
      const step = steps[index];
      if (step.type !== 'guided_move' || guidedDone) return true;
      const want = guidedMove(step);
      return move.col === want.col && move.pos === want.pos && move.op === want.op;
    },
    onMove: () => {
      const step = steps[index];
      if (step.type === 'guided_move' && !guidedDone) {
        guidedDone = true;
        api.log('tutorial_step_done', { id: step.id, index }, { offerId: offer.offerId });
        window.setTimeout(() => show(index + 1), 450);
      }
    },
    onComplete: () => void guard(finishTutorial),
    onSkipped: () => {},
    onLeave: () => {},
  });
  S.play = play;

  /** @param {number} i */
  function show(i) {
    index = Math.max(0, Math.min(steps.length - 1, i));
    const step = steps[index];
    title.textContent = step.title;
    text.textContent = step.text;
    dots.replaceChildren(...steps.map((_, k) => h('span', { class: `dot${k === index ? ' dot-on' : k < index ? ' dot-done' : ''}` })));
    back.disabled = index === 0;
    const waitingForMove = step.type === 'guided_move' && !guidedDone;
    next.hidden = step.type === 'complete';
    next.disabled = waitingForMove;
    // Until the guided move is made the board only accepts that one move.
    play.lock(!guidedDone && step.type !== 'guided_move');
    if (waitingForMove) {
      const m = guidedMove(step);
      play.hint({ col: m.col, row: m.pos });
    } else play.hint(null);
    api.log('tutorial_step_shown', { id: step.id, index, type: step.type, version: S.state.tutorial.version }, { offerId: offer.offerId });
  }
  api.log('screen_shown', { screen: 'tutorial' });
  show(index);
}

async function finishTutorial() {
  const res = await api.call('POST', '/api/tutorial/complete', {});
  S.state = res.state;
  renderTopbar();
  S.lastResult = { tutorial: true };
  await showHub();
}

// ------------------------------------------------------------------ hub: result + next offer

/** The reward path, limited by the server to the configured preview scope. @param {any} path */
function rewardPathView(path) {
  if (!path.items.length) return null;
  const chips = path.items.map((/** @type {any} */ it) =>
    h(
      'li',
      { class: `path-chip path-${it.status}`, 'aria-label': `Round ${it.round}: ${it.reward} ${coinWord(it.reward)}, ${it.status}` },
      h('span', { class: 'path-round', text: String(it.round) }),
      coins(it.reward),
      it.size ? h('span', { class: 'path-size', text: `${it.size.columns}×${it.size.rows}` }) : null,
      h('span', { class: 'path-mark', text: it.status === 'completed' ? '✓' : it.status === 'skipped' || it.status === 'forfeited' ? '–' : it.status === 'current' ? '▲' : '' }),
    ),
  );
  const list = h('ol', { class: 'path' }, ...chips);
  const label = path.scope === 'all' ? `Reward for each of the ${path.totalRounds} rounds` : 'Rewards coming up';
  // Record exactly what was displayed, once per distinct content.
  const shown = JSON.stringify(path);
  if (shown !== S.previewShown) {
    S.previewShown = shown;
    api.log('schedule_preview_shown', { scope: path.scope, count: path.count, showBoardSize: path.showBoardSize, totalRounds: path.totalRounds, items: path.items });
  }
  requestAnimationFrame(() => list.querySelector('.path-current')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
  return h('div', { class: 'path-box' }, h('span', { class: 'eyebrow', text: label }), list);
}

/** @param {any} r */
function resultBanner(r) {
  if (!r) return null;
  if (r.tutorial) return h('div', { class: 'banner banner-good' }, h('strong', { text: 'Tutorial done.' }), ' From here on, puzzles pay coins.');
  if (r.skipped) return h('div', { class: 'banner' }, h('strong', { text: `Round ${r.round} skipped.` }), ' No coins for that one.');
  return h(
    'div',
    { class: 'banner banner-good' },
    h('strong', { text: `Round ${r.round} complete.` }),
    ` Score ${r.score}, target ${r.target}. `,
    h('span', { class: 'earned' }, '+', coins(r.reward)),
  );
}

async function showHub() {
  S.play = null;
  const res = await api.call('POST', '/api/offer', { kind: 'round' });
  if (res.finished) {
    await refreshState();
    return showSummary(true);
  }
  // A refresh in the middle of a puzzle goes straight back to the board. Asking the
  // server to start the attempt again is harmless and records the resume.
  if (res.attempt) {
    const resumed = await api.call('POST', '/api/attempt/start', { offerId: res.offer.offerId });
    toast('Picking up where you left off.');
    return showPlay(res.offer, resumed.attempt);
  }
  await refreshState();
  const offer = res.offer;
  const st = S.state;
  api.log('screen_shown', { screen: 'hub' });
  api.log('offer_shown', { round: offer.round, totalRounds: offer.totalRounds, reward: offer.reward, columns: offer.puzzle.columns.length, target: offer.puzzle.target }, { offerId: offer.offerId });
  const start = /** @type {HTMLButtonElement} */ (
    h('button', {
      class: 'btn btn-primary btn-big',
      type: 'button',
      text: 'Start puzzle',
      onClick: () =>
        void guard(async () => {
          start.disabled = true;
          const started = await api.call('POST', '/api/attempt/start', { offerId: offer.offerId });
          S.lastResult = null;
          showPlay(offer, started.attempt);
        }),
    })
  );
  setScreen(
    'hub',
    h(
      'section',
      { class: 'panel panel-narrow' },
      resultBanner(S.lastResult),
      h(
        'div',
        { class: 'offer' },
        h('span', { class: 'eyebrow', text: `Round ${offer.round} of ${offer.totalRounds}` }),
        h('div', { class: 'offer-reward' }, h('span', { class: 'offer-label', text: 'Reward for completing this puzzle' }), coins(offer.reward, 'coins-big')),
        h('p', { class: 'fineprint', text: 'Paid once when you reach the target. Scoring above the target does not change it.' }),
        start,
      ),
      rewardPathView(st.rewardPath),
      h(
        'div',
        { class: 'hub-actions' },
        h('button', { class: 'btn btn-plain', type: 'button', text: 'Postcards', onClick: () => void openCards() }),
        h('button', { class: 'btn btn-plain', type: 'button', text: 'Leave for now', onClick: () => void guard(leave) }),
      ),
    ),
  );
  start.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ play

/** @param {any} offer @param {any} attempt */
function showPlay(offer, attempt) {
  const mount = h('div', { class: 'play-mount' });
  setScreen(
    'play',
    h(
      'section',
      { class: 'panel play' },
      h('div', { class: 'play-head' }, h('span', { class: 'eyebrow', text: `Round ${offer.round} of ${offer.totalRounds}` }), h('span', { class: 'reward-chip' }, 'Reward ', coins(offer.reward))),
      mount,
    ),
  );
  api.log('screen_shown', { screen: 'play' }, { offerId: offer.offerId, attemptId: attempt.attemptId });
  S.play = new PlayController({
    offer,
    attempt,
    mount,
    skipAllowed: S.state.rules.skipAllowed,
    onComplete: (res) => {
      S.state = res.state;
      renderTopbar();
      S.lastResult = { round: offer.round, score: res.score, target: res.target, reward: res.reward };
      void guard(showHub);
    },
    onSkipped: () => {
      S.lastResult = { round: offer.round, skipped: true };
      void guard(showHub);
    },
    onLeave: () => void guard(leave),
  });
}

// ------------------------------------------------------------------ leave / summary

async function leave() {
  const res = await api.call('POST', '/api/exit', {});
  await api.flush();
  await refreshState();
  S.state.summary = res.summary;
  showSummary(false);
}

/** @param {boolean} finished */
function showSummary(finished) {
  S.play = null;
  const sum = S.state.summary;
  const done = finished || sum.overall.finished;
  api.log('summary_shown', { finished: done, session: sum.session, overall: { completed: sum.overall.completed, roundsClosed: sum.overall.roundsClosed, totalRounds: sum.overall.totalRounds }, balance: sum.balance });
  api.log('screen_shown', { screen: 'summary' });
  const stat = (/** @type {string} */ label, /** @type {Node | string} */ value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value' }, value));
  setScreen(
    'summary',
    h(
      'section',
      { class: 'panel panel-narrow' },
      h('span', { class: 'eyebrow', text: done ? 'All rounds finished' : 'Session summary' }),
      h('h1', { text: done ? 'That was the last puzzle.' : 'See you next time.' }),
      h(
        'div',
        { class: 'stats' },
        stat('Puzzles completed this visit', String(sum.session.completed)),
        stat('Coins earned this visit', coins(sum.session.earned)),
        stat('Your coins', coins(sum.balance)),
        stat('Rounds played so far', `${sum.overall.roundsClosed} of ${sum.overall.totalRounds}`),
      ),
      done
        ? h('p', { class: 'lede', text: 'Thanks for playing this beta. Your coins stay yours: you can still trade them for postcards.' })
        : h('p', { class: 'lede', text: 'Your place and your coins are saved in this browser. Come back any time to continue.' }),
      h(
        'div',
        { class: 'hub-actions' },
        h('button', { class: 'btn btn-plain', type: 'button', text: 'Postcards', onClick: () => void openCards() }),
        done
          ? null
          : h('button', {
              class: 'btn btn-primary',
              type: 'button',
              text: 'Keep playing',
              onClick: () =>
                void guard(async () => {
                  const res = await api.newSession();
                  S.state = res.state;
                  renderTopbar();
                  await showHub();
                }),
            }),
      ),
    ),
  );
}

// ------------------------------------------------------------------ cards

async function openCards() {
  if (S.play) {
    // Mid-puzzle: keep the board; the catalog is offered between puzzles.
    toast('Finish or leave this puzzle to visit the postcards.');
    return;
  }
  const from = document.getElementById('screen')?.dataset.screen;
  api.log('screen_shown', { screen: 'cards', from });
  await showCards({
    onBalance: (balance) => {
      S.state.balance = balance;
      renderTopbar();
    },
    onBack: () => void guard(route),
  });
}

// ------------------------------------------------------------------ dev tools (development and showcase builds only)

function mountDevTools() {
  document.getElementById('dev')?.remove();
  const dev = S.state?.devTools;
  if (!dev) return;
  const showcase = dev.showcase === true;
  const select = /** @type {HTMLSelectElement} */ (h('select', { class: 'dev-select', 'aria-label': 'Sequence' }, ...dev.arms.map((/** @type {any} */ a) => h('option', { value: a.id, text: `${a.id}${a.weight || showcase ? '' : ' (manual only)'}` }))));
  select.value = dev.armId;
  const describe = h('p', { class: 'fineprint dev-describe' });
  const showDescription = () => {
    describe.textContent = dev.arms.find((/** @type {any} */ a) => a.id === select.value)?.label || '';
  };
  select.addEventListener('change', showDescription);
  showDescription();
  const resetTutorial = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'dev-tut' }));
  const run = (/** @type {() => Promise<void>} */ fn) => () =>
    void guard(async () => {
      S.play?.destroy();
      S.play = null;
      await fn();
      renderTopbar();
      mountDevTools();
      await route();
    });
  const panel = h(
    'div',
    { class: 'dev-panel', hidden: true },
    h('strong', { text: showcase ? 'Showcase controls' : 'Development tools' }),
    h('p', { class: 'fineprint', text: showcase ? `Current sequence: ${dev.armId}. These controls exist only in this showcase.` : `Arm: ${dev.armId} (${dev.assignedBy}). Not shown to participants.` }),
    h('label', { class: 'dev-row' }, showcase ? 'Switch sequence and restart' : 'Switch arm and restart', select),
    describe,
    h('label', { class: 'dev-row' }, resetTutorial, ' also replay tutorial'),
    h('button', {
      class: 'btn btn-plain',
      type: 'button',
      text: showcase ? 'Switch' : 'Reassign',
      onClick: run(async () => {
        S.state = (await api.call('POST', '/api/dev/reassign', { armId: select.value, resetTutorial: resetTutorial.checked })).state;
        S.lastResult = null;
      }),
    }),
    h('button', {
      class: 'btn btn-plain',
      type: 'button',
      text: 'Solve current puzzle',
      onClick: run(async () => {
        const kind = S.state.tutorial.done ? 'round' : 'tutorial';
        const res = await api.call('POST', '/api/dev/solve', { kind });
        S.state = res.state;
        if (kind === 'tutorial') S.state = (await api.call('POST', '/api/tutorial/complete', {})).state;
        S.lastResult = null;
      }),
    }),
    h('button', {
      class: 'btn btn-plain',
      type: 'button',
      text: '+100 coins',
      onClick: run(async () => {
        S.state = (await api.call('POST', '/api/dev/grant', { amount: 100 })).state;
      }),
    }),
    showcase
      ? h('button', {
          class: 'btn btn-plain',
          type: 'button',
          text: 'Start over',
          onClick: run(async () => {
            S.state = (await api.call('POST', '/api/dev/reset', {})).state;
            S.lastResult = null;
          }),
        })
      : null,
  );
  document.body.append(h('div', { id: 'dev', class: 'dev' }, panel));
}

/** Opened from the DEV chip in the top bar, which exists only when the server enables dev tools. */
function toggleDevTools() {
  const panel = /** @type {HTMLElement | null} */ (document.querySelector('#dev .dev-panel'));
  if (panel) panel.hidden = !panel.hidden;
}

// ------------------------------------------------------------------ boot

async function route() {
  const st = S.state;
  if (st.tutorial.required && !st.tutorial.done) return showLanding();
  if (st.sessionEnded) return showSummary(false);
  return showHub();
}

async function boot() {
  renderTopbar();
  const res = await api.init();
  S.state = res.state;
  renderTopbar();
  mountDevTools();
  await route();
}

window.addEventListener('pagehide', () => api.flushOnHide());
document.addEventListener('visibilitychange', () => {
  if (!S.play) api.log('visibility_change', { visible: document.visibilityState === 'visible', where: document.getElementById('screen')?.dataset.screen || null });
  if (document.visibilityState === 'hidden') api.flushOnHide();
});
window.addEventListener('error', (e) => api.log('client_error', { message: String(e.message).slice(0, 300) }));

void guard(boot);
