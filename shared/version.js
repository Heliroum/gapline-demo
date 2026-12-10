// @ts-check
/**
 * Interface version. Bump it whenever anything a player sees or can do on the
 * board changes (layout, feedback, Undo, input help, wording of the rules):
 * such changes alter how hard a puzzle is in practice, so calibration data and
 * study cohorts must be tied to the interface they were collected with.
 *
 * A configuration can pin the version it was calibrated for (`ui.requiredVersion`);
 * the server refuses to run a data-collecting phase on a different one.
 */
export const UI_VERSION = 'ui-2';

/** What changed, newest first. Part of the record, not shown to players. */
export const UI_HISTORY = [
  {
    version: 'ui-2',
    date: '2026-12-10',
    changes: [
      'Tap/click acts on release (so a pan is never a move); Undo and recoverable Reset added',
      'Wide boards on narrow screens: cells kept at 30-36px, horizontal pan, fixed row guides, overview strip',
      'Score area: remaining points, start-to-target bar, matches + full-row bonus breakdown, per-move change',
      'Finish button names the coin amount; reward wording says payment happens on Finish',
      'Selected-cell description, moving-stack highlight, inline reasons for refused moves, visible key help',
      'Tutorial replaced by three short interactive examples plus an unaided practice puzzle (tutorial-v2)',
    ],
  },
  { version: 'ui-1', date: '2026-11-27', changes: ['First playable interface (showcase build 4622f6c010e2)'] },
];
