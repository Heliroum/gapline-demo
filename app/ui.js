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
      backdrop.remove();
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
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey, true);
    // Focus the main action without scrolling to it: a long panel (Help) opens at its top.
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
    backdrop.remove();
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
  document.body.append(backdrop);
  document.addEventListener('keydown', onKey, true);
  opts.build(body, close);
  // Focus the main action without scrolling to it: a long panel (Help) opens at its top.
  /** @type {HTMLElement | null} */ (box.querySelector('.btn-primary') || box.querySelector('button'))?.focus({ preventScroll: true });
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
