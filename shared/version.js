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
export const UI_VERSION = 'ui-6';

/** What changed, newest first. Part of the record, not shown to players. */
export const UI_HISTORY = [
  {
    version: 'ui-6',
    date: '2026-12-13',
    changes: [
      'Original music and short sound effects, separate local volume controls and mute',
      'Only a focused keyboard selection draws white corners. Clicks and taps clear the selection.',
    ],
  },
  {
    version: 'ui-5',
    date: '2026-12-13',
    changes: [
      'Compact score panel, Reward label and shorter move feedback',
      'Help shows scored rows and a reversible spacer example using the board renderer and scoring engine',
      'One action per prompt on the same tutorial boards (tutorial-v5)',
    ],
  },
  {
    version: 'ui-4',
    date: '2026-12-12',
    changes: [
      'New title scene, controls, help, round offers, postcards and summary',
      'Shorter instructions alongside the examples, with the same boards and required moves (tutorial-v4)',
      'Responsive score panel, keyboard hints and move feedback around the unchanged ui-3 tiles',
    ],
  },
  {
    version: 'ui-3',
    date: '2026-12-10',
    changes: [
      'Tiles redrawn so a brick keeps one look for its identity: the symbol has the same shape and colour in every state, with a dark outline',
      'Scoring is shown by a pale face in the type\'s tint and a dark inset frame, no longer by swapping the colours of symbol and face',
      'Row guides are chips on the neutral dark face with clipped corners; their symbols are sized like the bricks\' wherever the strip allows',
      'Selection is white corner brackets outside the tile; the tutorial cue is an arrow beside the cell; full rows show gold along the row and at both ends',
      'Overview strip follows the same code (pale square scores); tile legend added to the examples and to Help (tutorial-v3)',
      'Symbol masks, type mapping and symbol scale on the board are unchanged from ui-2',
    ],
  },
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
