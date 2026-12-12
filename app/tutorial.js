// @ts-check
/**
 * Tutorial: three short interactive examples, then one real puzzle played
 * without help.
 *
 * Each example asks for an action on a tiny board and then says, next to the
 * board, what that action did and why the score changed. A key to the tiles
 * sits below each board, and the cell to use is marked by an arrow beside it,
 * never by changing how the tile itself is drawn. The examples cover
 * placing a spacer (the whole stack above it moves), taking one back, the
 * limited number of spacers, full-row bonuses, and a move that costs points
 * before it pays off. They are demonstrations on made-up boards and are not
 * sent to the server as attempts; the practice puzzle is a real one and is
 * recorded like any other attempt, separately from paid rounds.
 *
 * The wording and boards come from the tutorial configuration, so the exact
 * tutorial a participant saw is part of the recorded configuration version.
 */
import { api } from './api.js';
import { h, icon, openPanel, setScreen } from './ui.js';
import { PlayController, localTransport } from './play.js';
import { tileLegend } from './board.js';
import { parseMove } from '../engine/engine.js';

const LESSONS_DONE = 'gapline.lessonsDone';

/** @param {string} key */
function sessionGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
/** @param {string} key @param {string} value */
function sessionSet(key, value) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    /* storage blocked: the examples simply show again after a reload */
  }
}

/**
 * Run the examples one after another inside `host`.
 * @param {HTMLElement} host @param {any[]} lessons @param {{ onDone: () => void, lastLabel: string, version?: string, onPlay?: (c: PlayController) => void }} opts
 */
export function runLessons(host, lessons, opts) {
  let lessonIndex = 0;
  /** @type {PlayController | null} */ let play = null;

  const showLesson = () => {
    play?.destroy();
    const lesson = lessons[lessonIndex];
    const steps = /** @type {any[]} */ (lesson.steps);
    let stepIndex = 0;
    let waiting = true;
    const coachText = h('p', { class: 'coach-text' });
    const next = /** @type {HTMLButtonElement} */ (h('button', { class: 'btn btn-primary', type: 'button', text: 'Next' }));
    const cue = h('strong', { class: 'cue' });
    const coach = h('div', { class: 'coach', role: 'status', 'aria-live': 'polite' }, cue, coachText, next);
    const mount = h('div', { class: 'play-mount lesson' });
    host.replaceChildren(
      h(
        'div',
        { class: 'lesson-head' },
        h('span', { class: 'eyebrow', text: `Example ${lessonIndex + 1} of ${lessons.length}` }),
        h('div', { class: 'dots', 'aria-hidden': 'true' }, ...lessons.map((_, k) => h('span', { class: `dot${k === lessonIndex ? ' dot-on' : k < lessonIndex ? ' dot-done' : ''}` }))),
      ),
      h('h2', { class: 'lesson-title', text: lesson.title }),
      mount,
      tileLegend(),
    );
    const expected = () => /** @type {import('../engine/engine.js').Move} */ (parseMove(steps[stepIndex].do));
    const controller = new PlayController({
      offer: { offerId: `lesson:${lesson.id}`, reward: 0, puzzle: { ...lesson.board, target: Number.MAX_SAFE_INTEGER } },
      attempt: { attemptId: `lesson:${lesson.id}`, moves: [], board: lesson.board.columns.slice() },
      mount,
      mode: 'lesson',
      transport: localTransport,
      allowMove: (move) => {
        if (!waiting) return 'Press Next to go on.';
        const want = expected();
        if (move.col === want.col && move.pos === want.pos && move.op === want.op) return true;
        return want.op === '+' ? 'For this step, use the brick the arrow points at.' : 'For this step, tap the spacer the arrow points at.';
      },
      onMove: (_move, before, after) => {
        const step = steps[stepIndex];
        waiting = false;
        controller.hint(null);
        coach.classList.add('answered');
        cue.replaceChildren(icon('check'), 'Move made');
        coachText.textContent = String(step.after).replace('{delta}', `Score ${before.detail.score} → ${after.detail.score}`);
        const lastStep = stepIndex === steps.length - 1;
        next.textContent = !lastStep ? 'Next' : lessonIndex === lessons.length - 1 ? opts.lastLabel : 'Next example';
        next.hidden = false;
        next.focus({ preventScroll: true });
        api.log('tutorial_step_done', { lesson: lesson.id, step: step.id, scoreBefore: before.detail.score, scoreAfter: after.detail.score, version: opts.version });
      },
    });
    play = controller;
    opts.onPlay?.(controller);
    mount.querySelector('.board-well')?.after(coach);

    const showStep = () => {
      const step = steps[stepIndex];
      const want = expected();
      waiting = true;
      next.hidden = true;
      coach.classList.remove('answered');
      cue.replaceChildren(icon('tiles'), 'Try it');
      coachText.textContent = step.say;
      controller.setStatus('');
      controller.view.canvas.setAttribute('aria-description', step.say + ' Column ' + (want.col + 1) + ', row ' + (want.pos + 1) + '.');
      controller.view.canvas.focus({ preventScroll: true });
      controller.hint({ col: want.col, row: want.pos });
      api.log('tutorial_step_shown', { lesson: lesson.id, step: step.id, version: opts.version });
    };
    next.addEventListener('click', () => {
      if (stepIndex < steps.length - 1) {
        stepIndex++;
        return showStep();
      }
      api.log('tutorial_lesson_done', { lesson: lesson.id, version: opts.version });
      if (lessonIndex < lessons.length - 1) {
        lessonIndex++;
        return showLesson();
      }
      controller.destroy();
      opts.onDone();
    });
    api.log('tutorial_lesson_shown', { lesson: lesson.id, index: lessonIndex, version: opts.version });
    showStep();
  };
  showLesson();
  return { destroy: () => play?.destroy() };
}

/**
 * First-time tutorial: examples, then the unaided practice puzzle.
 * @param {{ tutorial: any, onPlay: (c: PlayController | null) => void, onDone: () => Promise<void>, onHelp: () => void }} ctx
 */
export async function showTutorial(ctx) {
  const res = await api.call('POST', '/api/offer', { kind: 'tutorial' });
  if (res.finished) return ctx.onDone();
  const offer = res.offer;
  const lessons = /** @type {any[]} */ (ctx.tutorial.lessons || []);
  const version = ctx.tutorial.version;
  // A practice attempt that already has moves means the examples are behind us.
  const skipLessons = !lessons.length || sessionGet(LESSONS_DONE) === version || (res.attempt && res.attempt.moves.length > 0);

  const practice = async () => {
    sessionSet(LESSONS_DONE, version);
    // Starting is idempotent: it begins the practice attempt or resumes the one in progress.
    const attempt = (await api.call('POST', '/api/attempt/start', { offerId: offer.offerId })).attempt;
    const mount = h('div', { class: 'play-mount' });
    setScreen(
      'tutorial',
      h(
        'section',
        { class: 'panel tutorial practice' },
        h('div', { class: 'lesson-head' }, h('span', { class: 'eyebrow', text: 'Practice puzzle' })),
        h('p', { class: 'coach-text practice-say', text: ctx.tutorial.practiceText || 'Your turn. Raise the score to the target, then press Finish practice.' }),
        mount,
      ),
    );
    api.log('screen_shown', { screen: 'tutorial_practice', version }, { offerId: offer.offerId, attemptId: attempt.attemptId });
    ctx.onPlay(
      new PlayController({
        offer,
        attempt,
        mount,
        mode: 'practice',
        onHelp: ctx.onHelp,
        onComplete: () => void ctx.onDone(),
      }),
    );
  };

  if (skipLessons) return practice();
  const host = h('section', { class: 'panel tutorial' });
  setScreen('tutorial', host);
  api.log('screen_shown', { screen: 'tutorial_examples', version });
  runLessons(host, lessons, { lastLabel: 'Start the practice puzzle', version, onPlay: ctx.onPlay, onDone: () => void practice() });
}

/** Replay the examples in a panel, from Help. @param {any} tutorial */
export function replayLessons(tutorial) {
  const lessons = /** @type {any[]} */ (tutorial.lessons || []);
  if (!lessons.length) return;
  api.log('help_examples_replayed', { version: tutorial.version });
  /** @type {{ destroy: () => void } | null} */ let runner = null;
  const panel = openPanel({
    title: 'How to play: examples',
    wide: true,
    full: true,
    build: (body, close) => {
      const host = h('div', { class: 'tutorial' });
      body.append(host);
      // Let the panel lay out before the boards measure their space.
      requestAnimationFrame(() => {
        runner = runLessons(host, lessons, { lastLabel: 'Done', version: tutorial.version, onDone: close });
      });
    },
  });
  void panel.closed.then(() => runner?.destroy());
}
