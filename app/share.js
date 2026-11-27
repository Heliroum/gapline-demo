// @ts-check
/** Share page of the browser-only showcase: draws one postcard named in the address. */
import { SHOWCASE } from './showcase-data.js';
import { renderCard } from '../shared/cardart.js';

const id = new URLSearchParams(window.location.search).get('card');
const card = SHOWCASE.cards.cards.find((/** @type {any} */ c) => c.id === id);
const title = /** @type {HTMLElement} */ (document.getElementById('card-name'));
const blurb = /** @type {HTMLElement} */ (document.getElementById('card-blurb'));
const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('card-art'));

if (!card) {
  title.textContent = 'This postcard does not exist';
  canvas.hidden = true;
} else {
  document.title = `${card.name} · a Gapline postcard`;
  title.textContent = card.name;
  blurb.textContent = card.blurb || '';
  const img = renderCard(card, { scale: 6 });
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.setAttribute('aria-label', `${card.name} pixel-art postcard`);
  /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
}
