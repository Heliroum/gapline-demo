// @ts-check
/** Worked examples for Help. These never touch the player's board, moves or coins. */
import { applyMove, GAP, scoreBoard, ROW_BONUS_NUM, ROW_BONUS_DEN } from '../engine/engine.js';
import { BRICKS, backingScale, drawBrick, drawGuideBrick, drawPointer, drawToken } from './board.js';
import { h } from './ui.js';
import { sound } from './audio.js';

// Each example is a separate board. A second guide symbol accepts either shape.
export const ROW_EXAMPLES = [
  { guide: 'T', bricks: 'AGC' },
  { guide: 'T', bricks: 'ATC' },
  { guide: 'AC', bricks: 'ATC' },
  { guide: 'AC', bricks: 'AAC' },
];

/** @param {string} type */
const symbol = type => /** @type {keyof typeof BRICKS} */ (type);
/** @param {string} type */
const name = type => type === GAP ? 'spacer' : BRICKS[symbol(type)].name;

/** @param {number} w @param {number} hgt @param {string} description
 * @param {(g: CanvasRenderingContext2D) => void} paint */
function art(w, hgt, description, paint) {
  const scale = backingScale();
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', {
    width: w * scale, height: hgt * scale, role: 'img', 'aria-label': description,
  }));
  canvas.style.width = w + 'px';
  canvas.style.maxWidth = '100%';
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.imageSmoothingEnabled = false;
  paint(g);
  return canvas;
}

/** @param {CanvasRenderingContext2D} g @param {string} guide @param {number} y @param {number} s */
function guides(g, guide, y, s) {
  const chip = Math.round(s * .75);
  const x = Math.round((s * 2 - chip * guide.length) / 2);
  [...guide].forEach((t, i) => drawGuideBrick(g, x + i * chip, y + Math.round((s - chip) / 2), chip, symbol(t)));
}

/** @param {CanvasRenderingContext2D} g @param {string} guide @param {string} row
 * @param {number} x @param {number} y @param {number} s @param {boolean} full */
function bricks(g, guide, row, x, y, s, full) {
  g.fillStyle = full ? '#614e31' : '#1c2030';
  g.fillRect(x, y, s * row.length, s);
  if (full) {
    g.fillStyle = '#f2b33d';
    g.fillRect(x - 3, y + 2, 3, s - 4);
    g.fillRect(x + row.length * s, y + 2, 3, s - 4);
  }
  [...row].forEach((t, i) => {
    if (t === GAP) drawToken(g, x + i * s, y, s);
    else if (t !== ' ') drawBrick(g, x + i * s, y, s, symbol(t), { lit: guide.includes(t) });
  });
}

export function scoreExamples() {
  const s = 38;
  const rows = ROW_EXAMPLES.map(({ guide, bricks: row }) => {
    const d = scoreBoard([guide], [...row]);
    const label = [...row].map(t => name(t) + (guide.includes(t) ? ' scores' : ' misses')).join(', ');
    return h('tr', { class: d.bonus ? 'full-example' : '' },
      h('td', null, art(s * 2, s, [...guide].map(name).join(' or '), g => guides(g, guide, 0, s))),
      h('td', null, art(s * row.length + 6, s, label, g => bricks(g, guide, row, 3, 0, s, !!d.bonus))),
      h('td', null, h('strong', { text: d.score }),
        d.bonus ? h('small', { text: `${d.matches} + ${d.bonus} bonus` }) : null));
  });
  return h('section', { class: 'score-examples' },
    h('h3', { text: 'How to score' }),
    h('p', null, 'Match the guide on the left. Each match earns ', h('strong', { text: '1 point' }), '.'),
    h('table', { class: 'score-table', 'aria-label': 'Four separate scoring examples' },
      h('thead', null, h('tr', null, ...['Guide', 'Bricks', 'Points'].map(text => h('th', { scope: 'col', text })))),
      h('tbody', null, ...rows)),
    h('p', { class: 'row-rule', text: 'Match every column in a row to earn a bonus. The row turns gold.' }),
    h('details', { class: 'help-fold bonus-rule' },
      h('summary', { text: 'How much is the bonus?' }),
      h('p', { text: `Count the bricks in all full rows together. Take ${100 * ROW_BONUS_NUM / ROW_BONUS_DEN}% and round up once.` }),
      h('p', { text: 'Two full rows of 3 bricks give 1 bonus point in total. A full row of 7 gives 2.' })));
}

// Same move as the second guided example. Score each state independently.
const puzzle = { columns: ['AT', 'CT', 'T'], guides: ['AC', 'T'], tokenLimit: 1, heightCap: 2, target: 6 };
/** @param {boolean} lifted */
export function demoPosition(lifted) {
  const board = lifted ? applyMove(puzzle, puzzle.columns, { col: 2, pos: 0, op: '+' }).board : puzzle.columns.slice();
  return { board, detail: scoreBoard(puzzle.guides, board) };
}

export function moveExample() {
  const s = 44;
  const picture = h('span', { class: 'demo-picture' });
  const result = h('span', { class: 'demo-result', role: 'status', 'aria-atomic': 'true' });
  let lifted = false;
  const action = h('button', { class: 'demo-action btn btn-primary', type: 'button',
    onClick: () => { lifted = !lifted; update(); sound(lifted ? 'row' : 'lower'); } });
  const update = () => {
    const { board, detail } = demoPosition(lifted);
    const description = lifted
      ? 'Three crosses match across the top. A spacer sits below the last cross.'
      : 'Two crosses match across the top. The last cross is one row too low.';
    picture.replaceChildren(art(s * 5 + 6, s * 2, description, g => {
      puzzle.guides.forEach((guide, r) => {
        const y = (1 - r) * s;
        const row = board.map(column => column[r] || ' ').join('');
        guides(g, guide, y, s);
        bricks(g, guide, row, s * 2 + 3, y, s, detail.fullRows.includes(r));
      });
      drawPointer(g, s * 4 + 3, s, s);
    }));
    result.replaceChildren(h('strong', { text: `${detail.score} points` }),
      ' ', h('span', { text: lifted ? `${detail.matches} matches + ${detail.bonus} bonus` : `${detail.matches} matches` }));
    action.textContent = lifted ? 'Remove spacer' : 'Lift the cross';
  };
  update();
  return h('section', { class: 'move-example' },
    h('h3', { text: 'Try a move' }),
    h('p', { text: 'Tap a brick to lift it and everything above it. Tap the spacer to lower the stack.' }),
    h('div', { class: 'demo-stage' }, picture, result, action));
}
