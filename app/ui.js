// @ts-check
/** Small DOM helpers shared by the screens: element builder, toasts, dialogs. */

/**
 * Create an element. Props: `class`, `text`, `html` is deliberately absent,
 * `on<Event>` handlers, `data` (dataset), and any other attribute.
 * @param {string} tag @param {Record<string, any> | null} [props] @param {...(Node | string | null | undefined | false)} kids
 * @returns {HTMLElement}
 */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    el.append(kid);
  }
  return el;
}

/** Small line icons. Buttons always have visible text or an accessible name. */
const paths = {
  speaker: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
  music: 'M9 18V6l11-3v12M9 9l11-3M9 18a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0m11-3a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0',
  effects: 'M3 11v2m4-7v12m5-15v18m5-13v8m4-6v4',
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
  sliders: 'M3 7h3m5 0h10M3 17h10m5 0h3M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m7 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.3c-1.2 1-2 1.2-2 2.7m0 3h.01',
  undo: 'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
  reset: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 0 5',
  skip: 'M5 5v14l10-7zM19 5v14',
  leave: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
  picture: 'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 8h.01',
  check: 'm4 12 5 5L20 6',
  play: 'M6 4v16l14-8z',
  tiles: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
};

/** @param {keyof typeof paths} name */
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  if (name === 'play') path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

/** A coin amount with its icon, e.g. "+10" next to a pixel coin. @param {number | string} amount @param {string} [extraClass] */
export function coins(amount, extraClass = '') {
  return h('span', { class: `coins ${extraClass}`.trim() }, h('span', { class: 'coin', 'aria-hidden': 'true' }), h('span', { class: 'coins-n', text: String(amount) }));
}

/** @param {number} n */
export function coinWord(n) {
  return n === 1 ? 'coin' : 'coins';
}

/** @param {string} message @param {'info' | 'warn' | 'good'} [tone] */
export function toast(message, tone = 'info') {
  const host = /** @type {HTMLElement} */ (document.getElementById('toasts'));
  const el = h('div', { class: `toast toast-${tone}`, text: message, role: 'status' });
  host.append(el);
  while (host.children.length > 3) host.firstElementChild?.remove();
  window.setTimeout(() => {
    el.classList.add('toast-out');
    window.setTimeout(() => el.remove(), 250);
  }, 2600);
}

/** Temporarily take the game and its shortcuts out of the tab order.
 * @param {HTMLElement} backdrop
 */
function mountDialog(backdrop) {
  const behind = [document.getElementById('app'), document.getElementById('dev')];
  document.body.append(backdrop);
  for (const root of behind) if (root) root.inert = true;
  return () => {
    backdrop.remove();
    for (const root of behind) if (root) root.inert = false;
  };
}

/**
 * Show a dialog. Resolves with the id of the button pressed (or null when dismissed).
 * @param {{ title: string, body?: (Node | string)[], buttons: { id: string, label: string, kind?: 'primary' | 'danger' | 'plain' }[], wide?: boolean }} opts
 * @returns {Promise<string | null>}
 */
export function dialog(opts) {
  return new Promise((resolve) => {
    const previous = /** @type {HTMLElement | null} */ (document.activeElement);
    const close = (/** @type {string | null} */ id) => {
      document.removeEventListener('keydown', onKey, true);
      unmount();
      previous?.focus?.();
      resolve(id);
    };
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(null);
      }
    };
    const box = h(
      'div',
      { class: `dialog${opts.wide ? ' dialog-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title },
      h('h2', { class: 'dialog-title', text: opts.title }),
      h('div', { class: 'dialog-body' }, ...(opts.body || []).map((b) => (typeof b === 'string' ? h('p', { text: b }) : b))),
      h(
        'div',
        { class: 'dialog-actions' },
        ...opts.buttons.map((b) => h('button', { class: `btn btn-${b.kind || 'plain'}`, type: 'button', text: b.label, onClick: () => close(b.id) })),
      ),
    );
    const backdrop = h('div', { class: 'backdrop', onClick: (/** @type {MouseEvent} */ e) => e.target === backdrop && close(null) }, box);
    const unmount = mountDialog(backdrop);
    document.addEventListener('keydown', onKey, true);
    /** @type {HTMLElement | null} */ (box.querySelector('.btn-primary') || box.querySelector('button'))?.focus({ preventScroll: true });
  });
}

/**
 * Open a dialog that stays open until it is closed, for content with its own
 * controls (a postcard with Save and Copy buttons, the help page).
 * `build` receives the body element and a close function.
 * @param {{ title: string, wide?: boolean, full?: boolean, build: (body: HTMLElement, close: () => void) => void }} opts
 * @returns {{ close: () => void, closed: Promise<void> }}
 */
export function openPanel(opts) {
  const previous = /** @type {HTMLElement | null} */ (document.activeElement);
  /** @type {() => void} */ let done = () => {};
  const closed = /** @type {Promise<void>} */ (new Promise((resolve) => (done = resolve)));
  const close = () => {
    if (!backdrop.isConnected) return;
    document.removeEventListener('keydown', onKey, true);
    unmount();
    previous?.focus?.();
    done();
  };
  const onKey = (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  const body = h('div', { class: 'dialog-body' });
  const box = h(
    'div',
    { class: `dialog${opts.wide ? ' dialog-wide' : ''}${opts.full ? ' dialog-full' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title },
    h('div', { class: 'dialog-head' }, h('h2', { class: 'dialog-title', text: opts.title }), h('button', { class: 'btn btn-plain dialog-x', type: 'button', text: 'Close', onClick: close })),
    body,
  );
  const backdrop = h('div', { class: 'backdrop', onClick: (/** @type {MouseEvent} */ e) => e.target === backdrop && close() }, box);
  const unmount = mountDialog(backdrop);
  document.addEventListener('keydown', onKey, true);
  opts.build(body, close);
  // Keep keyboard focus on a visible control at the top of long panels.
  box.querySelector('button')?.focus({ preventScroll: true });
  return { close, closed };
}

/** Replace the contents of the main screen area. @param {string} name @param {...Node} nodes */
export function setScreen(name, ...nodes) {
  const screen = /** @type {HTMLElement} */ (document.getElementById('screen'));
  screen.replaceChildren(...nodes);
  screen.dataset.screen = name;
  window.scrollTo(0, 0);
}

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
