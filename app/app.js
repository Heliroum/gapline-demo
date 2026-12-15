// @ts-check
/**
 * Screen flow: landing -> tutorial -> (offer -> play -> result)* -> summary,
 * with the optional card catalog reachable between puzzles.
 *
 * The server owns all state. On every load the browser asks where the player
 * is and resumes there, including in the middle of a puzzle.
 */
import { api, ApiError } from './api.js';
import { h, icon, coins, coinWord, toast, openPanel, setScreen } from './ui.js';
import { PlayController, settlementText } from './play.js';
import { showCards } from './cards.js';
import { showTutorial, replayLessons } from './tutorial.js';
import { logo, crest, wordmark, postStamp } from './art.js';
import { tileLegend } from './board.js';
import { scoreExamples, moveExample } from './scoring.js';
import { audioAvailable, installAudio, isMuted, mix, setMix, sound } from './audio.js';

/** @type {{ state: any, lastResult: any, play: PlayController | null, previewShown: string }} */
const S = { state: null, lastResult: null, play: null, previewShown: '' };

const PHASE_TAG = { development: 'DEV BUILD', beta: 'BETA', calibration: 'PILOT', pilot: 'PILOT', study: '', showcase: 'SHOWCASE' };
/** A rehearsal is a test run of a pilot or study configuration; it says so on every screen. */
const tagOf = (/** @type {any} */ st) => (st.dataClass === 'rehearsal' ? 'TEST RUN' : PHASE_TAG[/** @type {keyof typeof PHASE_TAG} */ (st.phase)]);
const viewStore = () => S.state?.openPool ? 'gapline.pool.view' : 'gapline.view';

/** False only in the browser-only showcase build, which sends nothing anywhere. */
const recording = () => S.state?.recording !== false;

/** Remember which side screen is open, so a reload comes back to it. @param {string | null} view */
function rememberView(view) {
  try {
    if (view) window.sessionStorage.setItem(viewStore(), view);
    else window.sessionStorage.removeItem(viewStore());
  } catch {
    /* storage blocked: a reload simply returns to the main flow */
  }
}
function rememberedView() {
  try {
    return window.sessionStorage.getItem(viewStore());
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ chrome

function soundButton() {
  const button = h('button', { class: 'chip chip-icon sound-button', type: 'button',
    'aria-label': 'Sound settings', 'aria-haspopup': 'dialog', onClick: show });
  function reflect() {
    button.replaceChildren(icon(isMuted() || !audioAvailable() ? 'muted' : 'speaker'));
    button.title = isMuted() ? 'Sound settings (muted)' : 'Sound settings';
  }
  function show() {
    openPanel({ title: 'Sound', build(body) {
      if (!audioAvailable()) {
        body.append(h('p', { text: 'Audio is unavailable in this browser.' }));
        return;
      }
      const controls = h('div', { class: 'sound-controls' });
      const mute = h('button', { type: 'button', class: 'btn sound-mute', onClick: () => {
        setMix({ muted: !isMuted() });
        refresh();
      } });
      const sliders = (/** @type {const} */ (['music', 'effects'])).map(key => {
        const name = key === 'music' ? 'Music' : 'Sound effects';
        const value = h('span', { class: 'sound-value', 'aria-hidden': 'true' });
        const slider = /** @type {HTMLInputElement} */ (h('input', {
          type: 'range', min: '0', max: '100', 'aria-label': name,
          onInput: () => { setMix({ [key]: Number(slider.value) }); refresh(); },
          onChange: () => { if (key === 'effects') sound('lift'); },
        }));
        controls.append(h('label', { class: 'sound-channel' }, icon(key), name, value, slider));
        return { slider, key, value };
      });
      function refresh() {
        for (const { slider, key, value } of sliders) {
          slider.value = String(mix[key]);
          slider.disabled = mix.muted;
          value.textContent = `${mix[key]}%`;
          slider.setAttribute('aria-valuetext', value.textContent);
        }
        mute.replaceChildren(icon(isMuted() ? 'speaker' : 'muted'), isMuted() ? 'Turn sound on' : 'Mute all');
        reflect();
      }
      controls.append(mute);
      body.append(controls);
      refresh();
    } });
  }
  reflect();
  return button;
}

function renderTopbar() {
  const bar = /** @type {HTMLElement} */ (document.getElementById('topbar'));
  const st = S.state;
  const tag = st ? tagOf(st) : '';
  bar.replaceChildren(
    h('div', { class: 'brand' }, logo(), h('span', { class: 'brand-name', text: 'Gapline' }), tag ? h('span', { class: 'phase-tag', text: tag }) : null),
    h(
      'div',
      { class: 'top-actions' },
      st?.devTools ? h('button', { class: 'chip chip-dev', type: 'button', text: st.devTools.showcase ? 'DEMO' : 'DEV', 'aria-label': st.devTools.showcase ? 'Showcase controls' : 'Development tools', 'aria-expanded': 'false', 'aria-controls': 'dev-panel', onClick: toggleDevTools }, icon('sliders')) : null,
      st ? h('button', { class: 'chip', type: 'button', 'aria-label': `Your coins: ${st.balance}. Open postcards.`, onClick: () => void openCards() }, coins(st.balance)) : null,
      soundButton(),
      h('button', { class: 'chip chip-icon', type: 'button', 'aria-label': 'Help and about', onClick: () => void help() }, icon('help')),
    ),
  );
}

/** What is and is not recorded, in the words used on the landing screen and in Help. */
function dataParagraphs() {
  if (S.state?.openPool) return ['Progress stays in this browser. Answers are discarded. Use DEMO to choose a sequence or turn skipping on or off.'];
  if (!recording()) {
    return ['Your progress and coins stay in this browser. No server checks your score or records your moves. Use DEMO to switch puzzle sequences.'];
  }
  return (
    S.state?.consent?.text || [
      'No account is needed. The game stores a random ID in this browser and records gameplay only: which puzzles you were shown, your moves and their timing, and what you chose to do. It does not ask for or store your name, email or other personal details.',
    ]
  );
}

/** Help that can be opened at any time: the rules in short, the keys, the examples again, and what this is. */
async function help(details = false) {
  api.log('help_opened', { screen: document.getElementById('screen')?.dataset.screen || null });
  const lessons = S.state?.tutorial?.lessons?.length > 0;
  openPanel({
    title: 'Help',
    wide: true,
    build: (body, close) => {
      const fold = (/** @type {string} */ label, /** @type {Node[]} */ ...content) =>
        h('details', { class: 'help-fold' }, h('summary', { text: label }), ...content);
      const about = fold('About and privacy',
        h('p', { text: 'Gapline is a research prototype about puzzle pacing.' }),
        h('p', {
          text: S.state?.toy ? 'These puzzles were made for playtesting.' : 'The puzzles come from the public Borderlands Science phase-1 data release (McGill University, MMOS and Gearbox). This independent project has no affiliation with or endorsement from them. Playing here does not contribute to scientific analysis of the puzzles.',
        }),
        ...dataParagraphs().map((/** @type {string} */ t) => h('p', { text: t })),
        h('p', { text: 'Coins have no cash value. Postcards are pictures to keep and do not affect play.' }));
      const keyboard = h('dl', { class: 'key-list' });
      for (const [key, label] of [['Tab', 'Focus the board'], ['← ↑ ↓ →', 'Select a cell'], ['Enter / Space', 'Add or remove a spacer'], ['U', 'Undo'], ['R', 'Reset'], ['F', 'Finish'], ['?', 'Help']]) {
        keyboard.append(h('dt', null, h('kbd', { text: key })), h('dd', { text: label }));
      }
      const finish = S.play?.mode === 'practice' ? 'Reach the target, then press Finish practice. Practice earns no coins.'
        : S.play?.mode === 'round' ? settlementText(S.play.o.offer.reward)
        : 'Reach the target, then press Finish. Extra points earn no extra coins.';
      body.append(scoreExamples(), moveExample(), h('p', { class: 'finish-rule', text: finish }));
      if (lessons) body.append(h('button', {
        class: 'btn replay-examples',
        type: 'button',
        onClick: () => {
          close();
          replayLessons(S.state.tutorial);
        },
      }, icon('play'), 'Replay the examples'));
      body.append(
        fold('Tiles and controls', tileLegend({ types: true }),
          h('p', { text: 'A spacer lifts a stack by one row. If you run out, tap a spacer to reuse it. Stacks stop at the top.' }),
          h('p', { text: 'Reset removes all spacers. Undo reverses your last move, even a Reset.' })),
        fold('Keyboard shortcuts', keyboard),
        about);
      if (details) {
        about.setAttribute('open', '');
        requestAnimationFrame(() => {
          const summary = about.querySelector('summary');
          if (summary?.isConnected) {
            summary.focus({ preventScroll: true });
            summary.scrollIntoView({ block: 'start' });
          }
        });
      }
    },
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

/** Run a screen function, showing the retry screen if it throws. @param {() => Promise<void> | void} fn */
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

/** @param {any} state */
function setState(state) {
  S.state = state;
  renderTopbar();
}

// ------------------------------------------------------------------ landing

function showLanding() {
  const st = S.state;
  const consent = st.consent?.required && !st.consent.given ? st.consent : null;
  api.log('screen_shown', { screen: 'landing', consentVersion: consent?.version || null });
  const start = async () => {
    sound('start');
    if (consent) setState((await api.call('POST', '/api/consent', { version: consent.version })).state);
    await runTutorial();
  };
  const startButton = h('button', {
    class: 'btn btn-primary btn-big start', type: 'button',
    onClick: () => {
      startButton.setAttribute('disabled', '');
      void guard(start);
    },
  }, icon('play'), consent ? 'I agree, start' : 'Start');
  const info = (/** @type {Node} */ art, /** @type {string} */ title, /** @type {string} */ description) =>
    h('li', null, art, h('div', null, h('strong', { text: title }), h('p', { text: description })));
  // Leave price and redemption timing entirely to the configured offer.
  const terms = st.coinsHelp?.replace('Coins can be traded for postcards: pictures to keep.', '').trim();
  const intro = h('ul', { class: 'points' },
    info(logo(), 'Learn the moves', 'Three short examples and a practice puzzle.'),
    info(h('span', { class: 'coin', 'aria-hidden': 'true' }), 'Earn coins', 'Reach the target, then press Finish.'),
    st.coinsHelp ? info(postStamp(), 'Trade coins for postcards', terms || 'Choose a picture to keep, save or share.') : null,
  );
  const privacy = h('p', { class: 'fineprint privacy' },
    recording() ? 'No account needed. Anonymous gameplay data is recorded for research. ' : 'Nothing is recorded or sent anywhere. ',
    h('button', { class: 'linklike', type: 'button', text: 'Details', onClick: () => void help(true) }));
  setScreen('landing',
    h('section', { class: 'landing' + (consent ? ' has-consent' : '') },
      h('div', { class: 'title-scene' },
        h('div', { class: 'title-center' },
          crest(),
          h('h1', { class: 'title' }, h('span', { class: 'sr-only', text: 'Gapline' }), wordmark()),
          h('p', { class: 'lede', text: 'Lift bricks to match the symbols on the left.' }),
          consent ? null : h('div', { class: 'title-actions' },
            startButton,
            h('button', { class: 'btn btn-big', type: 'button', onClick: () => void help() }, icon('book'), 'How to play')),
        ),
      ),
      intro,
      consent ? h('div', { class: 'consent panel' },
        h('h2', { text: consent.title || 'Before you start' }),
        ...dataParagraphs().map((/** @type {string} */ t) => h('p', { text: t })),
        startButton) : null,
      h('footer', { class: 'landing-footer' },
        h('p', { class: 'fineprint', text: 'Stop anytime. Your place and coins are saved.' }),
        !consent ? privacy : null,
        st.notice ? h('p', { class: 'fineprint notice', text: st.notice }) : null),
    ),
  );
}

// ------------------------------------------------------------------ tutorial and baseline questions

async function runTutorial() {
  await showTutorial({
    tutorial: S.state.tutorial,
    onPlay: (controller) => (S.play = controller),
    onHelp: () => void help(),
    onDone: async () => {
      S.play = null;
      setState((await api.call('POST', '/api/tutorial/complete', {})).state);
      S.lastResult = { tutorial: true };
      await route();
    },
  });
}

/** A few questions asked once, after the tutorial and before any puzzle sequence is assigned. */
function showBaseline() {
  const base = S.state.baseline;
  /** @type {Record<string, number>} */ const answers = {};
  api.log('screen_shown', { screen: 'baseline', version: base.version });
  const submit = (/** @type {boolean} */ skipped) =>
    guard(async () => {
      setState((await api.call('POST', '/api/baseline', skipped ? { skipped: true } : { answers })).state);
      await route();
    });
  const send = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary', type: 'button', text: 'Continue', disabled: true, onClick: () => void submit(false) }));
  setScreen(
    'baseline',
    h(
      'section',
      { class: 'panel panel-narrow' },
      h('span', { class: 'eyebrow', text: 'Before the puzzles' }),
      h('h1', { text: 'A couple of quick questions' }),
      S.state.openPool ? h('p', { class: 'fineprint', text: 'Preview only. Your answers are discarded.' }) : null,
      ...base.questions.map((/** @type {any} */ q) => choiceQuestion(q, q.options, (i) => {
        answers[q.id] = i;
        send.disabled = Object.keys(answers).length < base.questions.length;
      })),
      h('div', { class: 'hub-actions' }, h('button', { class: 'btn btn-plain', type: 'button', text: 'Prefer not to say', onClick: () => void submit(true) }), send),
    ),
  );
}

/** One question with a row of answer buttons. @param {any} q @param {string[]} options @param {(index: number) => void} onPick */
function choiceQuestion(q, options, onPick) {
  const buttons = options.map((label, i) =>
    h('button', {
      class: 'choice',
      type: 'button',
      text: label,
      'aria-pressed': 'false',
      onClick: () => {
        buttons.forEach((b, k) => b.setAttribute('aria-pressed', k === i ? 'true' : 'false'));
        onPick(i);
      },
    }),
  );
  return h('div', { class: 'question', role: 'group', 'aria-label': q.text }, h('p', { class: 'question-text', text: q.text }), h('div', { class: 'choices' }, ...buttons));
}

// ------------------------------------------------------------------ hub: result + next offer

/** The planned path, limited by the server to the configured preview scope. @param {any} path */
function rewardPathView(path) {
  if (!path || !path.items.length) return null;
  const chips = path.items.map((/** @type {any} */ it) =>
    h(
      'li',
      { class: `path-chip path-${it.status}`, 'aria-label': `Round ${it.round}: ${it.reward} ${coinWord(it.reward)}${it.band ? `, ${it.band}` : ''}, ${it.status}` },
      h('span', { class: 'path-round', text: String(it.round) }),
      coins(it.reward),
      it.band ? h('span', { class: 'path-band', text: it.band }) : null,
      it.size ? h('span', { class: 'path-size', text: `${it.size.columns}×${it.size.rows}` }) : null,
      h('span', { class: 'path-mark', text: it.status === 'completed' ? '✓' : it.status === 'skipped' || it.status === 'forfeited' ? '–' : it.status === 'current' ? '▲' : '' }),
    ),
  );
  const list = h('ol', { class: 'path' }, ...chips);
  const what = path.showDifficulty ? 'Rewards and difficulty' : 'Rewards';
  const label = path.scope === 'all' ? `${what} by round` : `Upcoming ${what.toLowerCase()}`;
  // Record exactly what was displayed, once per distinct content.
  const shown = JSON.stringify(path);
  if (shown !== S.previewShown) {
    S.previewShown = shown;
    api.log('schedule_preview_shown', { scope: path.scope, count: path.count, showBoardSize: path.showBoardSize, showDifficulty: path.showDifficulty === true, previewVersion: path.version || null, totalRounds: path.totalRounds, items: path.items });
  }
  requestAnimationFrame(() => list.querySelector('.path-current')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
  return h('div', { class: 'path-box' }, h('span', { class: 'eyebrow', text: label }), list, path.bandNote ? h('p', { class: 'fineprint', text: path.bandNote }) : null);
}

/** @param {any} r */
function resultBanner(r) {
  if (!r) return null;
  if (r.tutorial) return h('div', { class: 'banner banner-good' }, h('strong', { text: 'Practice finished.' }));
  const unit=S.state.openPool || S.state.optionalPool ? 'Puzzle' : 'Round';
  if (r.skipped) return h('div', { class: 'banner' }, h('strong', { text: `${unit} ${r.round} skipped.` }), ' No coins for that one.');
  if (r.practice) return h('div', { class: 'banner banner-good' }, h('strong', { text: 'Practice puzzle finished.' }), ` Score ${r.score}, target ${r.target}.`);
  return h(
    'div',
    { class: 'banner banner-good' },
    h('strong', { text: `${unit} ${r.round} finished.` }),
    ` Score ${r.score}, target ${r.target}. `,
    h('span', { class: 'earned' }, '+', coins(r.reward)),
    h('span', { class: 'banner-balance' }, ' You now have ', coins(S.state.balance), '.'),
  );
}

/** An occasional question about the puzzle just played (calibration builds only). @param {any} due @param {() => void} rerender */
function surveyCard(due, rerender) {
  /** @type {Record<string, number>} */ const answers = {};
  api.log('survey_shown', { round: due.round, version: due.version }, { offerId: due.offerId });
  const submit = (/** @type {boolean} */ skipped) =>
    guard(async () => {
      setState((await api.call('POST', '/api/survey', skipped ? { offerId: due.offerId, skipped: true } : { offerId: due.offerId, answers })).state);
      rerender();
    });
  const send = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary', type: 'button', text: 'Send', disabled: true, onClick: () => void submit(false) }));
  return h(
    'div',
    { class: 'survey' },
    h('span', { class: 'eyebrow', text: `About round ${due.round}` }),
    ...due.questions.map((/** @type {any} */ q) => choiceQuestion(q, q.scale, (i) => {
      answers[q.id] = i;
      send.disabled = Object.keys(answers).length < due.questions.length;
    })),
    h('div', { class: 'hub-actions' }, h('button', { class: 'btn btn-plain', type: 'button', text: 'Skip the questions', onClick: () => void submit(true) }), send),
  );
}

/** @param {'round' | 'practice'} [kind] */
async function showHub(kind = 'round') {
  S.play = null;
  rememberView(null);
  const res = await api.call('POST', '/api/offer', { kind });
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
  const practice = offer.kind === 'practice';
  api.log('screen_shown', { screen: 'hub', kind: offer.kind });
  const start = /** @type {HTMLButtonElement} */ (
    h('button', {
      class: 'btn btn-primary btn-big',
      type: 'button',
      text: 'Start puzzle',
      onClick: () =>
        void guard(async () => {
          start.disabled = true;
          sound('start');
          const started = await api.call('POST', '/api/attempt/start', { offerId: offer.offerId });
          S.lastResult = null;
          showPlay(started.puzzle ? {...offer,puzzle:started.puzzle} : offer, started.attempt);
        }),
    })
  );
  start.prepend(icon('play'));
  const survey = st.survey?.due ? surveyCard(st.survey.due, () => void guard(() => showHub(kind))) : null;
  setScreen(
    'hub',
    h(
      'section',
      { class: 'panel panel-narrow' },
      resultBanner(S.lastResult),
      survey,
      h(
        'div',
        { class: 'offer' },
        h('h1', { class: 'eyebrow', text: practice ? `Practice puzzle ${offer.round}` : offer.totalRounds == null ? `Puzzle ${offer.round}` : `Round ${offer.round} of ${offer.totalRounds}` }),
        practice ? null : h('div', { class: 'offer-reward' }, h('span', { class: 'offer-label', text: 'Reward' }), coins(offer.reward, 'coins-big')),
        offer.band ? h('p', { class: 'offer-band' }, 'Difficulty band: ', h('strong', { text: offer.band })) : null,
        h('p', { class: 'fineprint', text: settlementText(offer.reward) }),
        st.openPool || st.optionalPool ? h('div',{class:'play-choice'},start,
          h('button',{class:'btn btn-plain',type:'button',onClick:()=>void guard(leave)},icon('leave'),'Stop for now')) : start,
      ),
      practice ? null : rewardPathView(st.rewardPath),
      st.coinsHelp && !practice ? h('p', { class: 'fineprint coins-help', text: st.coinsHelp.replace('Coins can be traded for postcards: pictures to keep. ', '') }) : null,
      h(
        'div',
        { class: 'hub-actions' },
        h('button', { class: 'btn btn-plain', type: 'button', onClick: () => void openCards() }, icon('picture'), 'Postcards'),
        st.openPool || st.optionalPool ? null : h('button', { class: 'btn btn-plain', type: 'button', onClick: () => void guard(leave) }, icon('leave'), 'Leave for now'),
      ),
    ),
  );
  api.log('offer_shown', { kind: offer.kind, round: offer.round, totalRounds: offer.totalRounds, reward: offer.reward, band: offer.band || null, columns: offer.puzzle?.columns.length, target: offer.puzzle?.target, settlementText: settlementText(offer.reward) }, { offerId: offer.offerId });
  if (!survey) start.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ play

/** @param {any} offer @param {any} attempt */
function showPlay(offer, attempt) {
  const mount = h('div', { class: 'play-mount' });
  const practice = offer.kind === 'practice';
  setScreen('play', h('section', { class: 'panel play' }, h('div', { class: 'play-head' }, h('span', { class: 'eyebrow', text: practice ? `Practice puzzle ${offer.round} (no coins)` : offer.totalRounds == null ? `Puzzle ${offer.round}` : `Round ${offer.round} of ${offer.totalRounds}` })), mount));
  api.log('screen_shown', { screen: 'play' }, { offerId: offer.offerId, attemptId: attempt.attemptId });
  S.play = new PlayController({
    offer,
    attempt,
    mount,
    mode: 'round',
    // After-schedule practice is outside the schedule: it can always be passed over.
    skipAllowed: practice || S.state.rules.skipAllowed,
    onHelp: () => void help(),
    onComplete: (res) => {
      setState(res.state);
      S.lastResult = practice ? { practice: true, score: res.score, target: res.target } : { round: offer.round, score: res.score, target: res.target, reward: res.reward };
      void guard(() => showHub(practice ? 'practice' : 'round'));
    },
    onSkipped: () => {
      S.lastResult = practice ? null : { round: offer.round, skipped: true };
      void guard(async () => {
        await refreshState();
        await showHub(practice ? 'practice' : 'round');
      });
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
  rememberView(null);
  const st = S.state;
  const sum = st.summary;
  const done = finished || sum.overall.finished;
  api.log('summary_shown', { finished: done, session: sum.session, overall: { completed: sum.overall.completed, skipped: sum.overall.skipped, roundsClosed: sum.overall.roundsClosed, totalRounds: sum.overall.totalRounds }, balance: sum.balance });
  api.log('screen_shown', { screen: 'summary' });
  const stat = (/** @type {string} */ label, /** @type {Node | string} */ value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value' }, value));
  const o = sum.overall;
  const flexible = st.openPool || st.optionalPool;
  const unit = flexible ? 'Puzzle' : 'Round';
  const continueSession = (/** @type {() => Promise<void>} */ then) => () =>
    void guard(async () => {
      if (st.sessionEnded) setState((await api.newSession()).state);
      await then();
    });
  /** @type {(HTMLElement | null)[]} */ const nextActions = [h('button', { class: 'btn btn-plain', type: 'button', onClick: () => void openCards() }, icon('picture'), 'Postcards')];
  if (!done && sum.open?.retryId && sum.open.moves && !sum.open.atTarget) {
    nextActions.push(h('button', { class: 'btn btn-plain', type: 'button', text: 'Retry from start',
      onClick: continueSession(async () => {
        await api.call('POST','/api/attempt/retry',{attemptId:sum.open.retryId});
        await showHub('round');
      }) }));
  }
  if (!done) nextActions.push(h('button', { class: 'btn btn-primary', type: 'button', text: 'Keep playing', onClick: continueSession(() => showHub('round')) }));
  else if (st.afterSchedule?.replay) {
    // Showcase only: play the same example sequence again. Coins and postcards stay.
    nextActions.push(
      h('button', {
        class: 'btn btn-primary',
        type: 'button',
        text: 'Play again',
        onClick: continueSession(async () => {
          setState((await api.call('POST', '/api/replay', {})).state);
          S.lastResult = null;
          await showHub('round');
        }),
      }),
    );
  } else if (st.afterSchedule?.practice) nextActions.push(h('button', { class: 'btn btn-primary', type: 'button', text: 'Play practice puzzles (no coins)', onClick: continueSession(() => showHub('practice')) }));
  setScreen(
    'summary',
    h(
      'section',
      { class: 'panel panel-narrow' },
      h('span', { class: 'eyebrow', text: done ? 'All rounds finished' : 'Summary' }),
      h('h1', { text: done ? 'That was the last round.' : 'See you next time.' }),
      h('div', { class: 'stats-group' }, h('span', { class: 'eyebrow', text: 'This visit' }), h('div', { class: 'stats' }, stat('Puzzles finished', String(sum.session.completed)), stat('Coins earned', coins(sum.session.earned)))),
      h(
        'div',
        { class: 'stats-group' },
        h('span', { class: 'eyebrow', text: 'Altogether' }),
        h('div', { class: 'stats' }, stat('Puzzles finished', flexible ? String(o.completed) : `${o.completed} of ${o.totalRounds}`), stat('Your coins now', coins(sum.balance))),
        o.skipped ? h('p', { class: 'fineprint', text: flexible ? `Puzzles skipped · ${o.skipped}` : `${o.skipped} round${o.skipped === 1 ? ' was' : 's were'} skipped, so ${o.roundsClosed} of ${o.totalRounds} rounds are behind you.` }) : null,
      ),
      h('p', { class: 'fineprint', text: 'A visit runs from opening the game until you leave or are away for a while. Coins you spent on postcards are not in "Your coins now".' }),
      !done && sum.open
        ? h('p', {
            class: 'banner',
            text: sum.open.atTarget
              ? `${unit} ${sum.open.round} saved at target. Return and press Finish${sum.open.rewardOffered > 0 ? ` to collect ${sum.open.rewardOffered} ${coinWord(sum.open.rewardOffered)}` : ''}.`
              : `${unit} ${sum.open.round} is saved as you left it.`,
          })
        : null,
      done
        ? h('p', { class: 'lede', text: st.afterSchedule?.replay ? 'You can play the sequence again, or pick another one with the DEMO button. Your coins and postcards stay.' : st.afterSchedule?.practice ? 'Your coins stay yours and can still be traded for postcards. You can keep playing unpaid practice puzzles, or come back later.' : 'Thank you for playing. Your coins stay yours: you can come back any time to trade them for postcards.' })
        : h('p', { class: 'lede', text: flexible ? `Your coins are saved. Come back anytime for puzzle ${o.roundsClosed+1}.` : 'Your place and your coins are saved in this browser. Come back any time to continue with the same round.' }),
      h('div', { class: 'hub-actions' }, ...nextActions),
    ),
  );
}

// ------------------------------------------------------------------ cards

async function openCards() {
  if (S.state?.cards && S.state.cards.available === false) {
    toast('Postcards open once the puzzles start.');
    return;
  }
  if (S.play?.mode === 'lesson') {
    toast('Postcards are available between puzzles.');
    return;
  }
  if (S.play) {
    // Mid-puzzle: keep the board; the catalog is offered between puzzles.
    toast('Finish or leave this puzzle to visit the postcards.');
    return;
  }
  const from = document.getElementById('screen')?.dataset.screen;
  api.log('screen_shown', { screen: 'cards', from });
  rememberView('cards');
  await showCards({
    onBalance: (balance) => {
      S.state.balance = balance;
      renderTopbar();
    },
    onBack: () => {
      rememberView(null);
      void guard(route);
    },
  });
}

// ------------------------------------------------------------------ dev tools (development and showcase builds only)

function mountDevTools() {
  document.getElementById('dev')?.remove();
  const dev = S.state?.devTools;
  if (!dev) return;
  const showcase = dev.showcase === true;
  const select = /** @type {HTMLSelectElement} */ (h('select', { class: 'dev-select', 'aria-label': 'Sequence' }, ...dev.arms.map((/** @type {any} */ a) => h('option', { value: a.id, text: a.name || `${a.id}${a.weight || showcase ? '' : ' (manual only)'}` }))));
  if (dev.armId) select.value = dev.armId;
  const describe = h('p', { class: 'fineprint dev-describe' });
  const strip = h('div', {class:'dev-profile',role:'img'});
  const skip = /** @type {HTMLInputElement} */ (h('input',{type:'checkbox',id:'demo-skip'}));
  skip.checked=S.state.rules?.skipAllowed===true;
  skip.addEventListener('change',async () => {
    skip.disabled=true;
    try{
      S.state=(await api.call('POST','/api/dev/skip-rule',{allowed:skip.checked})).state;
      S.play?.setSkipAllowed?.(skip.checked);
    }catch{
      skip.checked=!skip.checked;
      toast('Could not change skipping. Try again.','warn');
    }finally{skip.disabled=false;}
  });
  const active = dev.pool && S.play?.mode==='round' ? S.play : null;
  const target = active ? /** @type {HTMLSelectElement} */ (h('select',{class:'dev-select',id:'demo-target','aria-label':'Target for this puzzle'},
    ...dev.levels.map((/** @type {any} */ level, /** @type {number} */ index)=>h('option',{
      value:String(level.target),text:level.target+' points · '+level.minMoves+' move'+(level.minMoves===1?'':'s')+' min.'+
        (dev.levels.length===1?' (max)':index===0?' (original)':index===dev.levels.length-1?' (max)':'')
    })))) : null;
  if(target){
    target.value=String(dev.target);
    target.disabled=dev.levels.length===1;
    target.addEventListener('change',async()=>{
      if(active!==S.play || active.busy || active.closed) return;
      target.disabled=true;
      try{
        const value=Number(target.value);
        await active.flushNow(false);
        const updated=await api.call('POST','/api/dev/target',{attemptId:active.attemptId,target:value});
        if(active!==S.play)return;
        S.state=updated.state;
        active.puzzle.target=value;
        active.o.mount.querySelector('.hud-target-n').textContent=String(value);
        active.refresh(true);
        active.setStatus(active.idleStatus());
        if(!document.getElementById('dev-panel')?.hidden)toggleDevTools();
        active.view.canvas.focus({preventScroll:true});
      }catch{
        target.value=String(dev.target);
        toast('Could not update the target. Reload to check the current puzzle.','warn');
      }finally{target.disabled=false;}
    });
  }
  const showDescription = () => {
    const choice=dev.arms.find((/** @type {any} */ a) => a.id === select.value);
    describe.textContent=choice?.label || '';
    if(choice?.profile){
      const profile=choice.profile.slice();
      if(select.value===dev.armId && dev.position<profile.length)profile[dev.position]=dev.minMoves;
      strip.setAttribute('aria-label','Minimum moves by puzzle. '+profile.join(', '));
      strip.replaceChildren(...profile.map((/** @type {number} */ n, /** @type {number} */ i)=>
        h('span',{class:'dev-step cost-'+n+(select.value===dev.armId && i===dev.position?' current':''),text:String(n),
          title:'Puzzle '+(i+1)+' · '+n+' min. moves'})));
    }
  };
  select.addEventListener('change', showDescription);
  showDescription();
  const resetTutorial = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'dev-tut' }));
  const run = (/** @type {() => Promise<void>} */ fn) => () =>
    void guard(async () => {
      if (dev.pool && S.play) await S.play.flushNow(false);
      S.play?.destroy();
      S.play = null;
      await fn();
      renderTopbar();
      mountDevTools();
      await route();
    });
  const panel = h(
    'div',
    { class: 'dev-panel'+(dev.pool?' pool-panel':''), id: 'dev-panel', hidden: true },
    h('strong', { text: showcase ? 'Showcase controls' : 'Development tools' }),
    dev.pool ? h('p', {class:'demo-current',text:'Puzzle '+(dev.position+1)+' · '+dev.task+' · '+dev.minMoves+' move'+(dev.minMoves===1?'':'s')+' minimum'})
      : h('p', {class:'fineprint',text:showcase?'Current sequence · '+dev.armId:'Arm · '+(dev.armId || 'pending')}),
    h('label', { class: 'dev-row' }, showcase ? 'Sequence' : 'Switch arm and restart', select),
    dev.pool ? h('div',{class:'dev-graph'},strip,h('span',{class:'fineprint',text:'Opening 10 · minimum moves'})) : null,
    describe,
    target ? h('label',{class:'dev-row'},'Target for this puzzle',target) : null,
    dev.pool ? h('label',{class:'dev-row demo-toggle'}, skip, 'Allow skipping') : null,
    h('label', { class: 'dev-row' }, resetTutorial, 'Replay tutorial on switch'),
    h('button', {
      class: dev.pool ? 'btn btn-primary' : 'btn btn-plain',
      type: 'button',
      text: dev.pool ? 'Switch & restart puzzles' : showcase ? 'Switch' : 'Reassign',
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
  if (S.state?.openPool && document.getElementById('dev-panel')?.hidden) mountDevTools();
  const panel = document.getElementById('dev-panel');
  if (!panel) return;
  panel.hidden = !panel.hidden;
  document.querySelector('.chip-dev')?.setAttribute('aria-expanded', String(!panel.hidden));
}

document.addEventListener('pointerdown', (e) => {
  if (e.target instanceof Element && !e.target.closest('.dev-panel, .chip-dev') && document.querySelector('.dev-panel:not([hidden])')) toggleDevTools();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.dev-panel:not([hidden])')) {
    toggleDevTools();
    /** @type {HTMLElement | null} */ (document.querySelector('.chip-dev'))?.focus();
  }
});

// ------------------------------------------------------------------ boot

async function route() {
  const st = S.state;
  if (st.tutorial.required && !st.tutorial.done) return showLanding();
  if (st.baseline?.due) return showBaseline();
  if (st.slotsFull) return setScreen('closed', h('p', { class: 'panel', text: 'All test slots are filled. No puzzles were assigned.' }));
  if (rememberedView() === 'cards' && st.cards?.available !== false) return openCards();
  if (st.sessionEnded) return showSummary(false);
  return showHub('round');
}

async function boot() {
  installAudio();
  renderTopbar();
  const res = await api.init();
  S.state = res.state;
  renderTopbar();
  mountDevTools();
  await route();
}

window.addEventListener('pagehide', () => api.flushOnHide());
document.addEventListener('visibilitychange', () => {
  if (!S.play || S.play.mode === 'lesson') api.log('visibility_change', { visible: document.visibilityState === 'visible', where: document.getElementById('screen')?.dataset.screen || null });
  if (document.visibilityState === 'hidden') api.flushOnHide();
});
window.addEventListener('error', (e) => api.log('client_error', { message: String(e.message).slice(0, 300) }));

void guard(boot);
