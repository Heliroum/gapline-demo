// @ts-check
/**
 * Cards: an optional way to spend coins. Each card is one pixel-art postcard,
 * chosen by the player and redeemed at a posted price. There are no packs,
 * sets, bonuses or collection targets, and cards never affect puzzles.
 */
import { api, ApiError } from './api.js';
import { h, coins, coinWord, toast, dialog, setScreen } from './ui.js';
import { renderCard } from '../shared/cardart.js';

/** Draw a card onto a new canvas. @param {any} card @param {number} scale */
export function cardCanvas(card, scale) {
  const img = renderCard(card, { scale });
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { class: 'card-art', width: String(img.width), height: String(img.height), role: 'img', 'aria-label': `${card.name} postcard` }));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  g.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return canvas;
}

/**
 * @param {{ onBack: () => void, onBalance: (balance: number) => void }} opts
 */
export async function showCards(opts) {
  let data;
  try {
    data = await api.call('GET', '/api/cards');
  } catch {
    toast('Could not load the cards.', 'warn');
    return opts.onBack();
  }
  let filter = 'all';

  const render = () => {
    const owned = data.cards.filter((/** @type {any} */ c) => c.owned);
    const shown = filter === 'mine' ? owned : data.cards;
    const tab = (/** @type {string} */ id, /** @type {string} */ label) =>
      h('button', {
        class: `tab${filter === id ? ' tab-on' : ''}`,
        type: 'button',
        role: 'tab',
        'aria-selected': filter === id ? 'true' : 'false',
        text: label,
        onClick: () => {
          filter = id;
          render();
        },
      });
    const grid = h(
      'div',
      { class: 'card-grid' },
      ...shown.map((/** @type {any} */ card) =>
        h(
          'button',
          { class: `card-tile${card.owned ? ' card-owned' : ''}`, type: 'button', onClick: () => void openCard(card), 'aria-label': `${card.name}, ${card.owned ? 'owned' : `${card.price} ${coinWord(card.price)}`}` },
          cardCanvas(card, 2),
          h('span', { class: 'card-tag' }, card.owned ? h('span', { class: 'owned-mark', text: 'Yours' }) : coins(card.price)),
        ),
      ),
    );
    setScreen(
      'cards',
      h(
        'section',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h1', { text: 'Postcards' }), h('button', { class: 'btn btn-plain', type: 'button', text: 'Back', onClick: opts.onBack })),
        h('p', { class: 'lede', text: 'Trade coins for any postcard you like. A card is a picture to keep, save or share. Cards do not change the puzzles.' }),
        h('div', { class: 'cards-bar' }, h('div', { class: 'tabs', role: 'tablist' }, tab('all', 'All cards'), tab('mine', 'My cards')), h('div', { class: 'balance-line' }, 'You have ', coins(data.balance))),
        shown.length ? grid : h('p', { class: 'empty', text: 'You have not picked a postcard yet.' }),
        data.placeholder ? h('p', { class: 'fineprint', text: data.notice || 'Prices are development placeholders.' }) : null,
      ),
    );
  };

  /** @param {any} card */
  const openCard = async (card) => {
    api.log('card_preview_opened', { cardId: card.id, owned: card.owned, price: card.price, balance: data.balance });
    const short = card.price - data.balance;
    const body = [
      h('div', { class: 'card-detail' }, cardCanvas(card, 4)),
      h('p', { class: 'card-blurb', text: card.blurb }),
      card.owned
        ? h('p', { class: 'fineprint', text: 'This postcard is yours. Saving or sharing it is optional and earns nothing.' })
        : h('p', { class: 'price-line' }, 'Price ', coins(card.price), short > 0 ? h('span', { class: 'muted', text: `  (${short} more ${coinWord(short)} needed)` }) : null),
    ];
    const buttons = card.owned
      ? [
          { id: 'close', label: 'Close' },
          { id: 'link', label: 'Copy share link' },
          { id: 'save', label: 'Save image', kind: /** @type {'primary'} */ ('primary') },
        ]
      : [
          { id: 'close', label: 'Close' },
          ...(short > 0 ? [] : [{ id: 'redeem', label: `Redeem for ${card.price}`, kind: /** @type {'primary'} */ ('primary') }]),
        ];
    const choice = await dialog({ title: card.name, body, buttons, wide: true });
    if (choice === 'redeem') await redeem(card);
    else if (choice === 'save') saveImage(card);
    else if (choice === 'link') await copyLink(card);
  };

  /** @param {any} card */
  const redeem = async (card) => {
    try {
      const res = await api.call('POST', '/api/cards/redeem', { cardId: card.id });
      if (res.ok) {
        card.owned = true;
        card.shareId = res.shareId;
        data.balance = res.balance;
        opts.onBalance(res.balance);
        toast(res.already ? 'You already have this postcard.' : `${card.name} is yours.`, 'good');
        render();
        void openCard(card);
      } else {
        data.balance = res.balance;
        opts.onBalance(res.balance);
        toast(res.reason === 'insufficient_balance' ? 'Not enough coins for that postcard yet.' : 'That postcard is not available.', 'warn');
        render();
      }
    } catch (err) {
      toast(err instanceof ApiError ? 'Could not redeem. Nothing was charged.' : 'Network problem. Nothing was charged.', 'warn');
    }
  };

  /** @param {any} card */
  const saveImage = (card) => {
    api.log('card_export_clicked', { cardId: card.id });
    cardCanvas(card, 8).toBlob((blob) => {
      if (!blob) return toast('Could not create the image.', 'warn');
      const url = URL.createObjectURL(blob);
      const a = /** @type {HTMLAnchorElement} */ (h('a', { href: url, download: `gapline-${card.id}.png` }));
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    }, 'image/png');
  };

  /** @param {any} card */
  const copyLink = async (card) => {
    const link = api.shareUrl(card);
    api.log('card_share_link_copied', { cardId: card.id });
    try {
      await navigator.clipboard.writeText(link);
      toast('Share link copied.', 'good');
    } catch {
      await dialog({ title: 'Share link', body: [h('input', { class: 'link-box', type: 'text', readonly: true, value: link, 'aria-label': 'Share link' })], buttons: [{ id: 'ok', label: 'Done', kind: 'primary' }] });
    }
  };

  api.log('card_catalog_shown', { balance: data.balance, owned: data.cards.filter((/** @type {any} */ c) => c.owned).length, catalogVersion: data.catalogVersion });
  render();
}
