// @ts-check
// "Afterglow" — original 32-bar loop for Gapline, in D major.
// Render a bar at a time, leaving the release and stereo echo free to cross the bar line.
// The same PCM routines run in the offline preview and on the hosted site.
export const RATE = 24000;
const beat = 60 / 96;
export const BAR_SECONDS = 4 * beat;
const tau = 2 * Math.PI;

/** A small, band-limited waveform memory, with 16-bit amplitude steps.
 * @param {number[]} harmonics */
function wave(harmonics) {
  const samples = Float32Array.from({ length: 1024 }, (_, i) =>
    harmonics.reduce((sum, a, j) => sum + a * Math.sin(tau * (j + 1) * i / 1024), 0));
  const scale = 32767 / Math.max(...samples);
  return samples.map(v => Math.round(v * scale) / 32767);
}

const lead = wave([1, .25, .29, .07, .08, .04, .03]);
const harp = wave([1, .45, .18, .22, .10, .04, .09, .04]);
const reed = wave([1, .09, .32, .035, .12, .015, .04]);
const pad = wave([1, .15, .07, .03]);
const bass = wave([1, .25, -.13, .05, .04]);
const bell = wave([1, .32, .03, .16, .02, .04]);
const pulse = wave([1, 0, .34, 0, .19, 0, .105, 0, .05]);

/** @param {number} seconds */
function track(seconds) {
  const left = new Float32Array(Math.ceil(seconds * RATE));
  const right = new Float32Array(left.length);
  /** @param {Float32Array} instrument @param {number} note MIDI pitch @param {number} start
   * @param {number} duration @param {number} level @param {number} pan
   * @param {number} attack @param {number} decay @param {number} slide initial semitones */
  function tone(instrument, note, start, duration, level, pan = 0, attack = .005, decay = 2, slide = 0) {
    const offset = Math.round(RATE * start);
    const length = Math.min(left.length - offset, Math.round(duration * RATE));
    const pitch = 440 * 2 ** ((note - 69) / 12) * 1024 / RATE;
    const fade = Math.min(.12 * RATE, length * .35);
    const fall = Math.exp(-decay / length);
    let bend = 2 ** (slide / 12) - 1;
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const env = Math.min(1, i / (attack * RATE), (length - i) / fade);
      const sample = instrument[phase & 1023] * level * env;
      left[offset + i] += sample * (1 - pan);
      right[offset + i] += sample * (1 + pan);
      phase += pitch * (1 + bend);
      bend *= .998;
      level *= fall;
    }
  }
  /** Short, seeded noise bursts for brushed snares, closed hats and button transients.
   * @param {number} start @param {number} duration @param {number} level @param {boolean} high */
  function noise(start, duration, level, high = false) {
    const offset = Math.round(start * RATE);
    const length = Math.min(Math.round(duration * RATE), left.length - offset);
    let seed = 7343 + offset, low = 0;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const sample = seed / 2147483648 - 1;
      low += .32 * (sample - low);
      const out = (high ? sample - low : low) * level * (1 - i / length) ** 4;
      left[offset + i] += out;
      right[offset + i] += out;
    }
  }
  return { left, right, tone, noise };
}

// Bass root plus four chord tones, ordered for smooth changes between bars.
const D = [38, 57, 61, 64, 66], Fm = [42, 57, 61, 64, 69], G = [43, 59, 62, 66, 69];
const A = [45, 57, 61, 64, 71], Bm = [35, 54, 57, 62, 66], Em = [40, 55, 59, 62, 66];
const Asus = [33, 55, 59, 62, 64], Df = [42, 57, 62, 64, 69];
// Each melody event is [eighth-note offset, pitch, length in eighths].
/** @type {[number[], number[][]][]} */
const score = [
  [D,    [[1,69,1],[2,73,1],[3,76,2],[6,74,1],[7,73,1]]],
  [Fm,   [[0,69,3],[4,66,1],[5,69,2]]],
  [G,    [[1,71,1],[2,74,1],[3,78,2],[5,76,1],[6,74,2]]],
  [A,    [[0,73,3],[4,71,1],[5,69,2]]],
  [Bm,   [[0,66,1],[1,69,1],[2,71,3],[6,69,1],[7,66,1]]],
  [Fm,   [[0,64,2],[3,66,1],[4,69,2],[6,73,1],[7,76,1]]],
  [Em,   [[0,74,3],[3,71,1],[5,67,2]]],
  [Asus, [[0,69,4]]],
  [D,    [[1,69,1],[2,73,1],[3,76,2],[5,78,1],[6,81,2]]],
  [Fm,   [[0,80,2],[2,76,1],[3,73,2],[6,69,2]]],
  [G,    [[0,71,2],[2,74,1],[3,78,2],[6,74,1],[7,71,1]]],
  [A,    [[0,73,3],[4,69,1],[5,71,1],[6,73,1]]],
  [Bm,   [[0,74,3],[4,73,1],[5,69,2]]],
  [Df,   [[0,66,2],[3,69,1],[4,74,3]]],
  [Em,   [[0,71,2],[2,67,1],[3,66,1],[4,64,3]]],
  [A,    [[1,64,1],[2,69,2],[5,73,1],[6,76,1]]],
  [G,    [[0,74,4],[5,71,2]]],
  [Fm,   [[0,73,1],[1,69,3],[6,66,2]]],
  [Em,   [[0,67,3],[4,71,3]]],
  [Bm,   [[0,66,4]]],
  [G,    [[0,62,2],[3,66,1],[4,67,1],[5,71,2]]],
  [Df,   [[0,69,4],[5,66,2]]],
  [Em,   [[0,64,1],[2,67,1],[3,71,1],[4,74,3]]],
  [Asus, [[0,76,4],[5,74,1],[6,71,1]]],
  [D,    [[0,69,1],[1,73,1],[2,76,2],[4,74,1],[5,73,1],[6,69,2]]],
  [Fm,   [[0,66,2],[3,69,1],[4,73,2],[7,69,1]]],
  [G,    [[0,71,2],[2,74,1],[3,78,3],[6,76,1],[7,74,1]]],
  [A,    [[0,76,2],[3,73,2],[6,69,2]]],
  [Bm,   [[0,71,3],[3,69,1],[5,66,2]]],
  [Em,   [[0,67,2],[2,71,1],[3,74,2],[6,76,1]]],
  [Asus, [[0,74,2],[2,71,1],[3,69,3]]],
  [A,    [[0,64,2],[2,61,2]]],
];
export const BARS = score.length;

/** @param {number} index */
export function renderBar(index) {
  const bar = index % BARS;
  const [chord, melody] = score[bar];
  const bridge = bar >= 16 && bar < 24;
  const { left, right, tone, noise } = track(BAR_SECONDS + 1.2);
  const eighth = beat / 2;
  /** @param {number} step */
  const at = step => step * eighth + (step % 2 ? .017 : 0);
  for (const [step, note, length] of melody) {
    const duration = length * eighth * .94;
    tone(bridge ? reed : lead, note, at(step), duration, .145, -.08, .014, 1.05, -.35);
    tone(pad, note + .05, at(step) + 1.5 * eighth, duration, .044, .46, .025, 2);
  }
  // Soft sustained chord under the melody and a plucked response on the offbeats.
  for (let j = 1; j <= 4; j++) {
    const side = j % 2 ? 1 : -1;
    tone(pad, chord[j] + side * .034, 0, BAR_SECONDS + .16, .043, side * .39, .16, .98);
  }
  const pattern = bar % 2 ? [1,3,2,4,2,3,1,2] : [1,2,4,3,2,1,3,4];
  pattern.forEach((j, i) => {
    if (i % 2 && bar < 8 || i === 0 && bar % 4 === 3) return;
    const high = bridge || bar % 8 === 7;
    tone(harp, chord[j] + (high ? 12 : 0), at(i), .47, high ? .054 : .069, i % 2 ? -.38 : .34, .004, 4.6);
  });
  tone(bass, chord[0], 0, beat * 1.85, .178, 0, .012, 1.4);
  tone(bass, chord[0] + (bar % 2 ? 7 : 12), at(4), beat * 1.3, .128, 0, .009, 1.55);
  if (!bridge && bar % 4 !== 3) tone(bass, chord[0] + 7, at(7), .27, .082);
  if (!bridge || bar >= 20) {
    for (const i of [0, 4]) tone(pad, 35, at(i), .18, .124, 0, .002, 4, 19);
    for (const i of [2, 6]) {
      noise(at(i), .16, .112);
      tone(bass, 52, at(i), .10, .05, 0, .002, 4, 4);
    }
    for (const i of [1, 3, 5, 7]) noise(at(i), .064, i === 3 ? .024 : .039, true);
  }
  return [left, right];
}

// Short cues borrow the tune's pentatonic notes. One cue per interaction.
/** @type {Record<string, number[]>} */
const cues = {
  start: [66, 69, 74], lift: [66, 74], lower: [74, 66], undo: [71, 64],
  reset: [74, 69, 66, 62], blocked: [47, 45], row: [69, 74, 78],
  target: [66, 69, 74, 81], finish: [74, 78, 81, 86], postcard: [71, 74, 81, 78],
};
export const EFFECTS = Object.keys(cues);

/** @param {string} cue */
export function renderEffect(cue) {
  const notes = cues[cue];
  const bright = ['target', 'finish', 'postcard', 'row', 'start'].includes(cue);
  const spacing = bright ? .076 : .045;
  const { left, right, tone, noise } = track(notes.length * spacing + (bright ? .4 : .14));
  noise(0, .025, .15);
  notes.forEach((note, i) => {
    const last = i === notes.length - 1;
    const duration = bright ? last ? .43 : .20 : last ? .15 : .065;
    tone(bright ? bell : pulse, note, i * spacing, duration, bright ? .235 : .185, 0, .003, bright ? 3 : 2.7, i ? 0 : -1.1);
    if (bright && last) tone(pad, note - 12, i * spacing, .38, .115);
  });
  return [left, right];
}

/** Mix a release into the next bar, including the wrap from bar 32 to bar 1.
 * @param {Float32Array[]} channels @param {number} bar */
export function mixBar(channels, bar) {
  const offset = bar * RATE * BAR_SECONDS;
  renderBar(bar).forEach((samples, channel) => {
    const output = channels[channel];
    for (let i = 0; i < samples.length; i++) output[(offset + i) % output.length] += samples[i];
  });
}
