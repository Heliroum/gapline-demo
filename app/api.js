// @ts-check
/**
 * API glue for the browser-only showcase build. It has the same shape as
 * api.js but talks to local-backend.js in this page instead of a server.
 * tools/build_showcase.mjs installs this file as app/api.js.
 *
 * Nothing leaves the browser: there are no network calls here, and the
 * event log that the server build records is simply dropped.
 */
import { createLocalBackend, LocalError } from './local-backend.js';
import { SHOWCASE } from './showcase-data.js';
import { PLAYTEST } from './playtest-data.js';

const playtest = new URLSearchParams(location.search).get('preview') === 'calibration' ? PLAYTEST : null;
const SESSION_STORE = playtest ? 'gapline.playtest.session' : 'gapline.showcase.session';
if (playtest) document.title = 'Gapline · 5-round playtest';

export class ApiError extends Error {
  /** @param {string} code @param {number} status @param {any} [detail] */
  constructor(code, status, detail) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/** @param {'local' | 'session'} which */
function store(which) {
  try {
    return which === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null; // storage can be blocked; the showcase still works for this page load
  }
}

const backend = createLocalBackend({ data: SHOWCASE, storage: store('local'), playtest });

/** @param {string} method @param {string} path @param {any} [body] */
function run(method, path, body) {
  try {
    // Copy the result so screens can never alter the backend's own objects.
    return JSON.parse(JSON.stringify(backend.handle(method, path, body || {})));
  } catch (err) {
    if (err instanceof LocalError) throw new ApiError(err.code, err.status, err.detail);
    throw err;
  }
}

export const api = {
  pageId: 'showcase',

  async init() {
    const res = run('POST', '/api/session', { sessionId: store('session')?.getItem(SESSION_STORE) || null });
    store('session')?.setItem(SESSION_STORE, res.sessionId);
    return res;
  },

  async newSession() {
    store('session')?.removeItem(SESSION_STORE);
    return api.init();
  },

  /** @param {string} method @param {string} path @param {any} [body] */
  async call(method, path, body) {
    if (playtest && navigator.locks) return navigator.locks.request('gapline.playtest', () => run(method, path, body));
    return run(method, path, body);
  },

  /** The showcase records nothing. */
  log() {},
  async flush() {},
  flushOnHide() {},

  /** A card's share page is a static page with the card's picture and title. @param {{ id: string }} card */
  shareUrl(card) {
    // A link copied from the single-file preview must never include a local file path.
    const base = location.protocol === 'file:' ? 'https://heliroum.github.io/gapline-demo/' : document.baseURI;
    return new URL(`c/${encodeURIComponent(card.id)}.html`, base).href;
  },
};
