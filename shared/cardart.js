// @ts-check
/**
 * Card artwork: original procedural pixel-art "postcards".
 *
 * Pure JavaScript with no DOM, so the same code draws a card in the browser
 * (onto a canvas) and on the server (into a PNG for the shareable card page).
 * A card's picture is fully determined by the recipe in the card catalog, so a
 * catalog version always reproduces the same images.
 */

export const CARD_W = 72;
export const CARD_H = 100;
const ART = { x: 4, y: 4, w: 64, h: 70 };

// ------------------------------------------------------------------ helpers

/** @param {string} hex @returns {[number, number, number]} */
function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** @param {[number,number,number]} a @param {[number,number,number]} b @param {number} t @returns {[number,number,number]} */
function mix(a, b, t) {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}
/** Deterministic random source (mulberry32). @param {number} seed */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Ordered-dither threshold in [0,1). @param {number} x @param {number} y */
const dither = (x, y) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;

// ------------------------------------------------------------------ 5x7 pixel font

const FONT = {
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11100 10010 10001 10001 10001 10010 11100',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111',
  H: '10001 10001 10001 11111 10001 10001 10001',
  I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001',
  L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 10001 11001 10101 10011 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010',
  X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 10001 01010 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110',
  1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111',
  3: '11111 00010 00100 00010 00001 10001 01110',
  4: '00010 00110 01010 10010 11111 00010 00010',
  5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110',
  7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110',
  9: '01110 10001 10001 01111 00001 00010 01100',
  '.': '00000 00000 00000 00000 00000 01100 01100',
  '-': '00000 00000 00000 11111 00000 00000 00000',
  ' ': '00000 00000 00000 00000 00000 00000 00000',
};

/** Width in pixels of a string in the 5x7 font. @param {string} text */
export function textWidth(text) {
  return text.length * 6 - 1;
}

// ------------------------------------------------------------------ sprites

/** Small hand-drawn details. Letters index into the palette passed by the recipe. */
const SPRITES = {
  cactus: ['..a..', '..a.a', 'a.a.a', 'a.aaa', 'aaa..', '..a..', '..a..', '..a..'],
  pine: ['...a...', '..aaa..', '..aaa..', '.aaaaa.', '.aaaaa.', 'aaaaaaa', '...b...', '...b...'],
  pineSmall: ['..a..', '.aaa.', '.aaa.', 'aaaaa', '..b..'],
  palm: ['.aa.aa..', 'a.aaa.a.', '...b....', '...b....', '....b...', '....b...', '....b...'],
  boat: ['...a....', '...aa...', '...aaa..', '...a....', 'bbbbbbbb', '.bbbbbb.'],
  lighthouse: ['..c..', '.aaa.', '.aba.', '.aaa.', '.bbb.', '.aaa.', '.bbb.', '.aaa.', 'aaaaa'],
  cabin: ['...aaa....', '..aaaaa...', '.aaaaaaa..', 'bbbbbbbbb.', 'bbcbbbbbb.', 'bbcbbbddb.', 'bbbbbbddb.'],
  birds: ['a...a......a...a', '.a.a........a.a.', '..a..........a..'],
  rock: ['..aa..', '.aaaa.', 'aaaaba', 'aaabbb'],
  reeds: ['.a...a..a', '.a.a.a..a', 'aa.a.a.aa', 'aa.aaa.aa', 'aa.aaa.aa'],
  tent: ['...a...', '..aaa..', '.aabaa.', 'aaabaaa'],
};

// ------------------------------------------------------------------ renderer

/**
 * @typedef {Object} CardRecipe
 * @property {string} id
 * @property {string} name
 * @property {number} [number]
 * @property {any} art
 */

/**
 * Draw a card. Returns RGBA pixels at `scale` times the logical 72x100 size.
 * @param {CardRecipe} card @param {{ scale?: number }} [opts]
 * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
 */
export function renderCard(card, opts = {}) {
  const buf = new Uint8ClampedArray(CARD_W * CARD_H * 4);
  /** @type {{ x0: number, y0: number, x1: number, y1: number }} */
  let clip = { x0: 0, y0: 0, x1: CARD_W, y1: CARD_H };
  const put = (/** @type {number} */ x, /** @type {number} */ y, /** @type {[number,number,number]} */ c) => {
    x |= 0;
    y |= 0;
    if (x < clip.x0 || y < clip.y0 || x >= clip.x1 || y >= clip.y1) return;
    const i = (y * CARD_W + x) * 4;
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
    buf[i + 3] = 255;
  };
  const get = (/** @type {number} */ x, /** @type {number} */ y) => {
    const i = ((y | 0) * CARD_W + (x | 0)) * 4;
    return /** @type {[number,number,number]} */ ([buf[i], buf[i + 1], buf[i + 2]]);
  };
  const rect = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h, /** @type {[number,number,number]} */ c) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) put(xx, yy, c);
  };
  const text = (/** @type {string} */ s, /** @type {number} */ x, /** @type {number} */ y, /** @type {[number,number,number]} */ c) => {
    let cx = x;
    for (const ch of s.toUpperCase()) {
      const glyph = FONT[/** @type {keyof typeof FONT} */ (ch)] || FONT[' '];
      glyph.split(' ').forEach((row, ry) => {
        for (let rx = 0; rx < 5; rx++) if (row[rx] === '1') put(cx + rx, y + ry, c);
      });
      cx += 6;
    }
  };

  const art = card.art || {};
  const frame = rgb(art.frame || '#1b1d2b');
  const edge = rgb(art.edge || '#e9e4d4');
  const plate = rgb(art.plate || '#11131c');

  // Card body and border.
  rect(0, 0, CARD_W, CARD_H, edge);
  rect(1, 1, CARD_W - 2, CARD_H - 2, frame);
  // Clipped corners give the card a slightly rounded pixel silhouette.
  for (const [cx, cy] of [[0, 0], [CARD_W - 1, 0], [0, CARD_H - 1], [CARD_W - 1, CARD_H - 1]]) {
    const i = (cy * CARD_W + cx) * 4;
    buf[i + 3] = 0;
  }
  rect(ART.x - 1, ART.y - 1, ART.w + 2, ART.h + 2, rgb('#07080d'));

  // ---- the scene, drawn inside the art window
  clip = { x0: ART.x, y0: ART.y, x1: ART.x + ART.w, y1: ART.y + ART.h };
  const ox = ART.x;
  const oy = ART.y;
  const rand = rng((art.seed || 1) * 2654435761);

  // Sky: banded gradient with ordered dithering between neighbouring bands.
  const sky = (art.sky || ['#1b2340', '#3b4a7a']).map(rgb);
  const horizon = art.horizon ?? 48;
  for (let y = 0; y < ART.h; y++) {
    const t = Math.min(0.9999, y / Math.max(1, horizon)) * (sky.length - 1);
    const i = Math.min(sky.length - 2, Math.floor(t));
    const f = t - i;
    for (let x = 0; x < ART.w; x++) put(ox + x, oy + y, f > dither(x, y) ? sky[i + 1] : sky[i]);
  }

  // Aurora: soft vertical curtains.
  if (art.aurora) {
    const cols = art.aurora.colors.map(rgb);
    for (let band = 0; band < cols.length; band++) {
      const phase = rand() * 6.28;
      const base = art.aurora.y + band * 5;
      for (let x = 0; x < ART.w; x++) {
        const top = Math.round(base + Math.sin(x / 9 + phase) * 4 + Math.sin(x / 3.5 + phase * 2) * 1.5);
        const len = 7 + Math.round(Math.sin(x / 5 + band) * 3);
        for (let k = 0; k < len; k++) {
          if (1 - k / len > dither(x, top + k) * 1.15) put(ox + x, oy + top + k, mix(get(ox + x, oy + top + k), cols[band], 0.75));
        }
      }
    }
  }

  // Stars.
  for (let i = 0; i < (art.stars || 0); i++) {
    const x = Math.floor(rand() * ART.w);
    const y = Math.floor(rand() * Math.max(4, horizon - 10));
    const bright = rand() < 0.2;
    const c = rgb(bright ? '#ffffff' : art.starColor || '#cfd6f5');
    put(ox + x, oy + y, c);
    if (bright && rand() < 0.6) {
      const dim = mix(get(ox + x, oy + y - 1), c, 0.45);
      put(ox + x - 1, oy + y, dim);
      put(ox + x + 1, oy + y, dim);
      put(ox + x, oy + y - 1, dim);
      put(ox + x, oy + y + 1, dim);
    }
  }

  // Sun or moon.
  const orb = art.orb;
  if (orb) {
    const c = rgb(orb.color);
    if (orb.glow) {
      const g = rgb(orb.glow);
      const R = orb.r + (orb.glowSize ?? 4);
      for (let y = -R; y <= R; y++) {
        for (let x = -R; x <= R; x++) {
          const d = Math.sqrt(x * x + y * y);
          if (d > orb.r && d <= R && (R - d) / (R - orb.r) > dither(orb.x + x, orb.y + y) * 1.3) {
            put(ox + orb.x + x, oy + orb.y + y, mix(get(ox + orb.x + x, oy + orb.y + y), g, 0.6));
          }
        }
      }
    }
    for (let y = -orb.r; y <= orb.r; y++) {
      for (let x = -orb.r; x <= orb.r; x++) {
        if (x * x + y * y <= orb.r * orb.r + orb.r * 0.4) {
          // A crescent is the disc minus an offset disc.
          if (orb.kind === 'crescent') {
            const dx = x - orb.r * 0.55;
            const dy = y + orb.r * 0.2;
            if (dx * dx + dy * dy <= orb.r * orb.r * 0.85) continue;
          }
          put(ox + orb.x + x, oy + orb.y + y, c);
        }
      }
    }
    if (orb.kind === 'moon') {
      const crater = mix(c, sky[0], 0.25);
      put(ox + orb.x - 2, oy + orb.y - 1, crater);
      put(ox + orb.x + 1, oy + orb.y + 2, crater);
      put(ox + orb.x + 2, oy + orb.y - 2, crater);
    }
  }

  // Clouds: stacked lozenges.
  if (art.clouds) {
    const c = rgb(art.clouds.color);
    const c2 = art.clouds.shade ? rgb(art.clouds.shade) : mix(c, sky[Math.min(sky.length - 1, 1)], 0.4);
    for (let i = 0; i < art.clouds.n; i++) {
      const w = 10 + Math.floor(rand() * 14);
      const x = Math.floor(rand() * (ART.w + 10)) - 10;
      const y = (art.clouds.y ?? 6) + Math.floor(rand() * (art.clouds.spread ?? 16));
      rect(ox + x + 2, oy + y, w - 6, 1, c);
      rect(ox + x, oy + y + 1, w, 1, c);
      rect(ox + x + 3, oy + y + 2, w - 4, 1, c2);
    }
  }

  // Birds sit in the sky, behind the land.
  for (const e of art.extras || []) if (e.kind === 'birds') sprite(e);

  // Land and water layers, far to near.
  for (const layer of art.layers || []) {
    const main = rgb(layer.color);
    const shade = layer.shade ? rgb(layer.shade) : main;
    if (layer.kind === 'water') {
      const ripple = rgb(layer.ripple || layer.color);
      for (let y = layer.y; y < ART.h; y++) {
        for (let x = 0; x < ART.w; x++) {
          const depth = (y - layer.y) / Math.max(1, ART.h - layer.y);
          put(ox + x, oy + y, layer.deep && depth > dither(x, y) ? rgb(layer.deep) : main);
        }
      }
      for (let i = 0; i < (layer.ripples ?? 26); i++) {
        const y = layer.y + 1 + Math.floor(rand() * (ART.h - layer.y - 1));
        const w = 2 + Math.floor(rand() * 5);
        rect(ox + Math.floor(rand() * ART.w), oy + y, w, 1, ripple);
      }
      if (layer.reflect && orb) {
        const c = rgb(layer.reflect === true ? orb.color : layer.reflect);
        for (let y = layer.y + 1; y < ART.h; y += 2) {
          const spreadW = Math.max(1, Math.round(orb.r * 1.4 - (y - layer.y) * 0.12 + Math.sin(y * 1.7) * 2));
          const jitter = Math.round(Math.sin(y * 2.3 + (art.seed || 1)) * 2);
          rect(ox + orb.x - spreadW + jitter, oy + y, spreadW * 2, 1, mix(get(ox + orb.x, oy + y), c, 0.8));
        }
      }
      continue;
    }
    if (layer.kind === 'mist') {
      const c = rgb(layer.color);
      for (let y = layer.y; y < layer.y + layer.h; y++) {
        const edgeT = 1 - Math.abs((y - layer.y) / layer.h - 0.5) * 2;
        for (let x = 0; x < ART.w; x++) if (edgeT * (layer.density ?? 0.7) > dither(x + y, y)) put(ox + x, oy + y, mix(get(ox + x, oy + y), c, 0.7));
      }
      continue;
    }
    const exact = profile(layer, rand);
    const heights = exact.map((v) => Math.round(v));
    const litRight = orb ? orb.x >= ART.w / 2 : true;
    // Slope over a short window, so each face of a hill is shaded as one piece.
    const at = (/** @type {number} */ i) => exact[Math.max(0, Math.min(ART.w - 1, i))];
    const reach = layer.kind === 'mountains' ? 4 : 3;
    for (let x = 0; x < ART.w; x++) {
      const h = heights[x];
      let rise = 0;
      for (let k = 1; k <= reach; k++) rise += at(x + k) - at(x - k);
      // Ground that climbs toward the light's far side faces away from it.
      const facesAway = litRight ? rise > 0.6 : rise < -0.6;
      const top = layer.y - h;
      for (let y = top; y < ART.h; y++) put(ox + x, oy + y, facesAway ? shade : main);
      if (layer.cap && h >= (layer.capAbove ?? layer.amp * 0.55)) {
        const capC = rgb(layer.cap);
        const depth = Math.max(1, Math.round((h - (layer.capAbove ?? layer.amp * 0.55)) * 0.6));
        for (let y = top; y < top + depth; y++) put(ox + x, oy + y, facesAway ? mix(capC, shade, 0.35) : capC);
      }
    }
  }

  // Foreground details.
  for (const e of art.extras || []) {
    if (e.kind === 'birds') continue;
    if (e.kind === 'fireflies') {
      const c = rgb(e.color);
      for (let i = 0; i < e.n; i++) {
        const x = Math.floor(rand() * ART.w);
        const y = e.y + Math.floor(rand() * e.h);
        put(ox + x, oy + y, c);
        if (rand() < 0.4) put(ox + x + 1, oy + y, mix(get(ox + x + 1, oy + y), c, 0.5));
      }
    } else if (e.kind === 'rain') {
      const c = rgb(e.color);
      for (let i = 0; i < e.n; i++) {
        const x = Math.floor(rand() * (ART.w + 8));
        const y = Math.floor(rand() * ART.h);
        for (let k = 0; k < 3; k++) put(ox + x - k, oy + y + k, mix(get(ox + Math.max(0, Math.min(ART.w - 1, x - k)), oy + Math.min(ART.h - 1, y + k)), c, 0.55));
      }
    } else if (e.kind === 'snow') {
      const c = rgb(e.color);
      for (let i = 0; i < e.n; i++) put(ox + Math.floor(rand() * ART.w), oy + Math.floor(rand() * ART.h), c);
    } else sprite(e);
  }

  /** @param {any} e */
  function sprite(e) {
    const rows = SPRITES[/** @type {keyof typeof SPRITES} */ (e.kind)];
    if (!rows) return;
    const pal = (e.colors || [e.color]).map(rgb);
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        const ch = row[e.flip ? row.length - 1 - rx : rx];
        if (ch === '.') continue;
        put(ox + e.x + rx, oy + e.y + ry, pal[Math.min(pal.length - 1, ch.charCodeAt(0) - 97)]);
      }
    });
  }

  // ---- name plate
  clip = { x0: 0, y0: 0, x1: CARD_W, y1: CARD_H };
  rect(ART.x - 1, ART.y + ART.h + 3, ART.w + 2, 20, plate);
  const name = String(card.name || '').toUpperCase();
  text(name, Math.round((CARD_W - textWidth(name)) / 2), ART.y + ART.h + 6, edge);
  const tag = `NO.${String(card.number ?? 0).padStart(2, '0')}`;
  text(tag, Math.round((CARD_W - textWidth(tag)) / 2), ART.y + ART.h + 15, rgb(art.accent || '#f2b33d'));

  return scaleUp(buf, Math.max(1, Math.round(opts.scale || 1)));
}

/** Height profile of a land layer, one (fractional) value per column. @param {any} layer @param {() => number} rand */
function profile(layer, rand) {
  const w = ART.w;
  const amp = layer.amp ?? 8;
  /** @type {number[]} */ let h = new Array(w).fill(0);
  const kind = layer.kind;
  if (kind === 'mountains') {
    // Midpoint displacement gives jagged ridges.
    const pts = new Array(w + 1).fill(0);
    pts[0] = rand() * amp;
    pts[w] = rand() * amp;
    const step = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ range) => {
      if (b - a < 2) return;
      const m = (a + b) >> 1;
      pts[m] = (pts[a] + pts[b]) / 2 + (rand() - 0.5) * range;
      step(a, m, range * (layer.rough ?? 0.55));
      step(m, b, range * (layer.rough ?? 0.55));
    };
    step(0, w, amp * 1.6);
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    h = pts.slice(0, w).map((v) => ((v - lo) / Math.max(1e-6, hi - lo)) * amp);
  } else if (kind === 'mesa') {
    let level = rand() * amp;
    let run = 0;
    for (let x = 0; x < w; x++) {
      if (run <= 0) {
        level = Math.round(rand() * 3) * (amp / 3);
        run = 5 + Math.floor(rand() * 12);
      }
      h[x] = level;
      run--;
    }
  } else if (kind === 'flat') {
    h.fill(0);
  } else {
    // hills, dunes, pines: a few summed waves.
    const waves = [0, 1, 2].map((i) => ({ f: (0.05 + rand() * 0.08) * (i + 1) * (kind === 'dunes' ? 0.7 : 1), p: rand() * 6.28, a: 1 / (i + 1) }));
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (const wv of waves) v += Math.sin(x * wv.f + wv.p) * wv.a;
      h[x] = ((v / 1.83 + 1) / 2) * amp;
    }
    if (kind === 'pines') {
      const ground = h.slice();
      let x = Math.floor(rand() * 3);
      while (x < w) {
        const tall = 4 + Math.floor(rand() * (layer.tree ?? 6));
        const half = Math.max(1, Math.round(tall / 3));
        for (let d = -half; d <= half; d++) {
          const xx = x + d;
          if (xx >= 0 && xx < w) h[xx] = Math.max(h[xx], ground[x] + tall * (1 - Math.abs(d) / (half + 1)));
        }
        x += 2 + Math.floor(rand() * 4);
      }
    }
  }
  return h;
}

/** @param {Uint8ClampedArray} src @param {number} scale */
function scaleUp(src, scale) {
  if (scale === 1) return { width: CARD_W, height: CARD_H, data: src };
  const width = CARD_W * scale;
  const height = CARD_H * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < width; x++) {
      const si = (sy * CARD_W + Math.floor(x / scale)) * 4;
      const di = (y * width + x) * 4;
      data[di] = src[si];
      data[di + 1] = src[si + 1];
      data[di + 2] = src[si + 2];
      data[di + 3] = src[si + 3];
    }
  }
  return { width, height, data };
}
