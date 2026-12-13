// @ts-check
/**
 * Cards: an optional way to spend coins. Each card is one pixel-art postcard,
 * chosen by the player and redeemed at a posted price. There are no packs,
 * sets, bonuses or collection targets, and cards never affect puzzles.
 *
 * Events recorded here name only what the page can actually observe: that a
 * button was pressed, that an image file was handed to the browser, that the
 * clipboard accepted a link. Whether a file was kept or a link was posted
 * anywhere is unknowable from here and is never claimed.
 */
import { api, ApiError } from './api.js';
import { h, coins, coinWord, toast, openPanel, setScreen } from './ui.js';
import { renderCard } from '../shared/cardart.js';
import { sound } from './audio.js';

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
    toast('Could not load the postcards.', 'warn');
    return opts.onBack();
  }
  let filter = 'all';
  const redemptionOpen = data.redemption?.open !== false;

  /** One optional question about the postcards, asked once (only where the configuration has it). */
  const interestCard = () => {
    const q = data.interest;
    if (!q) return null;
    const answer = (/** @type {any} */ body) => {
      data.interest = null;
      void api.call('POST', '/api/cards/interest', body).catch(() => {});
      render();
    };
    return h(
      'div',
      { class: 'survey', role: 'group', 'aria-label': q.text },
      h('p', { class: 'question-text', text: q.text }),
      h('div', { class: 'choices' }, ...q.scale.map((/** @type {string} */ label, /** @type {number} */ i) => h('button', { class: 'choice', type: 'button', text: label, onClick: () => answer({ answer: i }) }))),
      h('button', { class: 'linklike', type: 'button', text: 'Skip this question', onClick: () => answer({ skipped: true }) }),
    );
  };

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
          { class: `card-tile${card.owned ? ' card-owned' : ''}`, type: 'button', onClick: () => openCard(card), 'aria-label': `${card.name}, ${card.owned ? 'yours' : `preview, ${card.price} ${coinWord(card.price)}`}` },
          cardCanvas(card, 2),
          h('span', { class: 'card-tag' }, card.owned ? h('span', { class: 'owned-mark', text: 'Yours' }) : h('span', { class: 'preview-mark' }, 'Preview · ', coins(card.price))),
        ),
      ),
    );
    setScreen(
      'cards',
      h(
        'section',
        { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h1', { text: 'Postcards' }), h('button', { class: 'btn btn-primary', type: 'button', text: 'Back to the puzzles', onClick: opts.onBack })),
        h('p', { class: 'lede', text: data.explanation || 'Trade coins for any postcard you like. A card is a picture to keep, save or share. Cards do not change the puzzles.' }),
        redemptionOpen ? null : h('p', { class: 'banner', text: data.redemption?.closedText || 'Postcards cannot be redeemed right now. You can look at them.' }),
        interestCard(),
        h('div', { class: 'cards-bar' }, h('div', { class: 'tabs', role: 'tablist' }, tab('all', 'All postcards'), tab('mine', 'My postcards')), h('div', { class: 'balance-line' }, 'Your coins: ', coins(data.balance))),
        shown.length ? grid : h('p', { class: 'empty', text: 'You have not picked a postcard yet.' }),
        data.placeholder ? h('p', { class: 'fineprint', text: data.notice || 'Prices are development placeholders.' }) : null,
      ),
    );
  };

  /** Open one postcard. The dialog stays open while saving, copying or redeeming. @param {any} card */
  const openCard = (card) => {
    openPanel({
      title: card.name,
      wide: true,
      build: (body) => {
        const status = h('p', { class: 'card-status', role: 'status', 'aria-live': 'polite' });
        const say = (/** @type {string} */ text, /** @type {'good' | 'warn' | 'info'} */ tone = 'info') => {
          status.textContent = text;
          status.className = `card-status card-status-${tone}`;
        };
        const fill = () => {
          const short = Math.max(0, card.price - data.balance);
          const canRedeem = !card.owned && short === 0 && redemptionOpen;
          api.log('card_preview_opened', { cardId: card.id, owned: card.owned, price: card.price, balance: data.balance, shortfall: card.owned ? 0 : short, shortfallShown: !card.owned && short > 0, redeemOffered: canRedeem, catalogVersion: data.catalogVersion });
          const actions = h('div', { class: 'dialog-actions' });
          if (card.owned) {
            actions.append(
              h('button', { class: 'btn btn-plain', type: 'button', text: 'Copy share link', onClick: () => void copyLink(card, say, linkBox) }),
              h('button', { class: 'btn btn-primary', type: 'button', text: 'Save image', onClick: () => saveImage(card, say) }),
            );
          } else if (canRedeem) {
            const redeemBtn = /** @type {HTMLButtonElement} */ (
              h('button', {
                class: 'btn btn-primary',
                type: 'button',
                text: `Redeem for ${card.price} ${coinWord(card.price)}`,
                onClick: async () => {
                  redeemBtn.disabled = true;
                  if (await redeem(card, say)) fill();
                  else redeemBtn.disabled = false;
                },
              })
            );
            actions.append(redeemBtn);
          }
          const linkBox = /** @type {HTMLInputElement} */ (h('input', { class: 'link-box', type: 'text', readonly: true, hidden: true, 'aria-label': 'Share link' }));
          body.replaceChildren(
            h('div', { class: 'card-detail' }, cardCanvas(card, 4)),
            h('p', { class: 'card-blurb', text: card.blurb }),
            card.owned
              ? h('p', { class: 'fineprint', text: 'This postcard is yours. Saving or sharing it is optional and earns nothing.' })
              : h(
                  'p',
                  { class: 'price-line' },
                  h('span', { class: 'preview-mark', text: 'Preview' }),
                  ' Price ',
                  coins(card.price),
                  short > 0 ? h('span', { class: 'muted', text: ` You have ${data.balance}: ${short} more ${coinWord(short)} needed.` }) : !redemptionOpen ? h('span', { class: 'muted', text: ' Redeeming is not open right now.' }) : null,
                ),
            status,
            linkBox,
            actions,
          );
        };
        fill();
      },
    });
  };

  /** @param {any} card @param {(text: string, tone?: 'good' | 'warn' | 'info') => void} say @returns {Promise<boolean>} */
  const redeem = async (card, say) => {
    try {
      const res = await api.call('POST', '/api/cards/redeem', { cardId: card.id });
      data.balance = res.balance;
      opts.onBalance(res.balance);
      if (res.ok) {
        if (!res.already) sound('postcard');
        card.owned = true;
        card.shareId = res.shareId;
        render();
        say(res.already ? 'You already had this postcard. Nothing was charged.' : `${card.name} is yours. ${card.price} ${coinWord(card.price)} spent; you have ${res.balance} left.`, 'good');
        return true;
      }
      render();
      say(res.reason === 'insufficient_balance' ? 'Not enough coins for this postcard yet. Nothing was charged.' : res.reason === 'redemption_closed' ? 'Postcards cannot be redeemed right now. Nothing was charged.' : 'This postcard is not available. Nothing was charged.', 'warn');
    } catch (err) {
      say(err instanceof ApiError ? 'Could not redeem. Nothing was charged.' : 'Network problem. Nothing was charged.', 'warn');
    }
    return false;
  };

  /** @param {any} card @param {(text: string, tone?: 'good' | 'warn' | 'info') => void} say */
  const saveImage = (card, say) => {
    api.log('card_export_requested', { cardId: card.id });
    const name = `gapline-${card.id}.png`;
    cardCanvas(card, 8).toBlob((blob) => {
      if (!blob) {
        api.log('card_export_failed', { cardId: card.id, stage: 'encode' });
        return say('Could not create the image.', 'warn');
      }
      const url = URL.createObjectURL(blob);
      const a = /** @type {HTMLAnchorElement} */ (h('a', { href: url, download: name }));
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      // The page hands the file to the browser; what happens to it after that is not visible from here.
      api.log('card_export_file_offered', { cardId: card.id, bytes: blob.size, fileName: name });
      say(`Image handed to your browser as ${name}. Look in your downloads.`, 'good');
    }, 'image/png');
  };

  /** @param {any} card @param {(text: string, tone?: 'good' | 'warn' | 'info') => void} say @param {HTMLInputElement} linkBox */
  const copyLink = async (card, say, linkBox) => {
    const link = api.shareUrl(card);
    api.log('card_share_copy_requested', { cardId: card.id });
    try {
      await navigator.clipboard.writeText(link);
      api.log('card_share_copied', { cardId: card.id });
      say('Link copied. It opens a page that shows this postcard.', 'good');
    } catch {
      // No clipboard access: show the link so it can be copied by hand.
      api.log('card_share_copy_failed', { cardId: card.id, fallbackShown: true });
      linkBox.value = link;
      linkBox.hidden = false;
      linkBox.focus();
      linkBox.select();
      say('Could not copy automatically. Copy the link below.', 'warn');
    }
  };

  api.log('card_catalog_shown', { balance: data.balance, owned: data.cards.filter((/** @type {any} */ c) => c.owned).length, catalogVersion: data.catalogVersion, redemptionOpen, prices: [...new Set(data.cards.map((/** @type {any} */ c) => c.price))] });
  render();
}
