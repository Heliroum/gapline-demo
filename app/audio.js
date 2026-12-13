// @ts-check
// One local mix across screens. No files to fetch, and no audio work before user input.
import { BAR_SECONDS, BARS, RATE, mixBar, renderEffect } from './music.js';

const KEY = 'gapline.audio.v1';
const defaults = { music: 32, effects: 65, muted: false };
/** @typedef {typeof defaults} Mix */
/** @param {unknown} value @param {number} fallback */
const level = (value, fallback) => typeof value === 'number' && Number.isFinite(value)
  ? Math.min(100, Math.max(0, Math.round(value))) : fallback;

/** @returns {Mix} */
function preferences() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return { music: level(saved.music, defaults.music), effects: level(saved.effects, defaults.effects), muted: saved.muted === true };
  } catch {
    return { ...defaults };
  }
}

export const mix = preferences();
export const isMuted = () => mix.muted || (!mix.music && !mix.effects);
export const audioAvailable = () => typeof window.AudioContext === 'function' && !failed;
let failed = false;
let active = false;
let away = false;
let suspendTimer = 0;

/** @param {AudioContext} ctx */
function createMixer(ctx) {
  const master = ctx.createGain();
  const music = ctx.createGain();
  const effects = ctx.createGain();
  master.gain.value = .8;
  master.connect(ctx.destination);
  music.connect(master);
  effects.connect(master);
  music.gain.value = 0;
  effects.gain.value = mix.effects / 100;
  return { ctx, music, effects, preparing: false, ready: false, samples: /** @type {Map<string, AudioBuffer>} */ (new Map()) };
}
/** @type {ReturnType<typeof createMixer> | undefined} */
let mixer;

/** Render in short batches so starting a game never waits for the full track.
 * The audio device owns the loop timing. There is no game tick or network dependency.
 * @param {ReturnType<typeof createMixer>} bus */
async function soundtrack(bus) {
  bus.preparing = true;
  const loop = bus.ctx.createBuffer(2, BARS * BAR_SECONDS * RATE, RATE);
  const channels = [loop.getChannelData(0), loop.getChannelData(1)];
  for (let bar = 0; bar < BARS; bar++) {
    if (bar % 2 === 0) await new Promise(resolve => window.setTimeout(resolve, 0));
    mixBar(channels, bar);
  }
  const player = bus.ctx.createBufferSource();
  player.buffer = loop;
  player.loop = true;
  player.connect(bus.music);
  player.start();
  bus.ready = true;
  bus.music.gain.setTargetAtTime(isMuted() ? 0 : mix.music / 100, bus.ctx.currentTime, .16);
}

/** Only a user action may create the context. Resume after a tab switch if already active. */
function sync() {
  window.clearTimeout(suspendTimer);
  const hidden = away || document.visibilityState === 'hidden';
  if (hidden || isMuted()) {
    if (!mixer) return;
    const { ctx, music, effects } = mixer;
    music.gain.setTargetAtTime(0, ctx.currentTime, .012);
    effects.gain.setTargetAtTime(0, ctx.currentTime, .012);
    const pause = () => { void ctx.suspend().catch(() => {}); };
    if (hidden) pause();
    else suspendTimer = window.setTimeout(pause, 85);
    return;
  }
  if (!active || !audioAvailable()) return;
  try {
    mixer ??= createMixer(new window.AudioContext());
    const { ctx, music, effects } = mixer;
    if (ctx.state !== 'running') void ctx.resume().catch(() => {}); // retry on the next gesture
    effects.gain.setTargetAtTime(mix.effects / 100, ctx.currentTime, .012);
    if (mixer.ready) music.gain.setTargetAtTime(mix.music / 100, ctx.currentTime, .025);
    else if (mix.music && !mixer.preparing) void soundtrack(mixer).catch(() => {
      // A device without enough memory for the song can still play the short cues.
      if (mixer) mixer.preparing = false;
    });
  } catch {
    failed = true; // A missing or blocked audio device must never block a puzzle.
  }
}

export function installAudio() {
  const wake = () => {
    if (active && mixer?.ctx.state === 'running') return;
    active = true;
    sync();
  };
  document.addEventListener('click', e => {
    // Let someone mute before starting, even on their very first visit.
    if (e.target instanceof Element && e.target.closest('.sound-button, .sound-controls')) return;
    wake();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.target instanceof HTMLCanvasElement && !e.ctrlKey && !e.metaKey && !e.altKey) wake();
  }, true);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => { away = true; sync(); });
  window.addEventListener('pageshow', () => { away = false; sync(); });
}

/** @param {Partial<Mix>} changes */
export function setMix(changes) {
  if (changes.music != null) mix.music = level(changes.music, mix.music);
  if (changes.effects != null) mix.effects = level(changes.effects, mix.effects);
  if (changes.muted != null) mix.muted = changes.muted;
  if (changes.muted === false && !mix.music && !mix.effects) Object.assign(mix, defaults);
  try { window.localStorage.setItem(KEY, JSON.stringify(mix)); } catch { /* session only */ }
  active = true;
  sync();
}

/** @param {'start'|'lift'|'lower'|'undo'|'reset'|'blocked'|'row'|'target'|'finish'|'postcard'} cue */
export function sound(cue) {
  if (!mixer || !mix.effects || isMuted() || away || document.visibilityState === 'hidden') return;
  try {
    const { ctx, effects, samples } = mixer;
    let buffer = samples.get(cue);
    if (!buffer) {
      const [l, r] = renderEffect(cue);
      buffer = ctx.createBuffer(2, l.length, RATE);
      buffer.copyToChannel(l, 0);
      buffer.copyToChannel(r, 1);
      samples.set(cue, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(effects);
    source.start();
  } catch {
    // Audio is optional feedback, including if the device disappears in mid-round.
  }
}
