import type { QuickReply } from '@lines/shared';

// Short versions as agents write them, one of each kind (shared/quickReply.ts), and a plan's.

export const SHORT = {
  done: {
    title: 'The project list is fixed',
    text: 'It now refreshes every time you open it. Before, it waited to be told, so new projects went missing.',
    facts: [
      { title: 'Limit', text: 'With no Kubi tab open, you see the last list.' },
      { title: 'Not checked', text: 'Your real Chrome. The new tests pass.', state: 'unchecked' },
      { title: 'For you', text: 'Reload the extension and keep one Kubi tab open.', state: 'you' },
    ],
  },
  why: {
    title: 'Your app is still the old version',
    text: 'You have 0.2.78 and the fix is in 0.2.79. The app looks for updates every 6 hours and just missed this one.',
    facts: [{ title: 'For you', text: 'Update and restart. This stops running agents.', state: 'you' }],
    ask: 'Should the app look for updates more often?',
  },
  checked: {
    title: 'Yes, the fix is live everywhere',
    text: 'I looked at the web app, the desktop releases and the app on your computer.',
    facts: [
      { title: 'Web', text: 'Live, the deploy went through.', state: 'checked' },
      { title: 'Desktop app', text: 'Out in 0.2.78 and 0.2.79.', state: 'checked' },
      { title: 'Your app', text: 'It runs 0.2.79, so it has the fix.', state: 'checked' },
    ],
  },
  longList: {
    title: 'Seven things to fix, start with three',
    text: 'The panel mixes settings, search and previews, so it is hard to see what belongs together.',
    facts: [
      { title: 'Mixed settings', text: 'Settings for one component and for all are in one list.' },
      { title: 'Misplaced search', text: 'It filters the list next door.' },
      { title: 'Triple previews', text: 'The same thing shows three times, which is slow.' },
    ],
    more: 4,
  },
  names: {
    title: '10 plant types in the northern meadow',
    text: '189 plants in layers, from low groundcover to tall grasses and shrubs.',
    list: [
      'Creeping thyme, 32',
      'Sedum, 28',
      'Lavender, 24',
      'Wild strawberry, 21',
      'Yarrow, 18',
      'Coneflower, 16',
      'Salvia, 15',
      'Feather reed grass, 14',
      'Switchgrass, 12',
      'Panicle hydrangea, 9',
    ],
  },
  options: {
    title: 'Small job behind the app, medium for every panel',
    text: 'The main background and sidebar are quick. Panels, cards and phone screens each paint their own colour, so each one needs its own change.',
    options: [
      { title: 'Backdrop only', text: 'A soft grey gradient on the main background and sidebar. About 15 to 30 minutes.', pick: true },
      { title: 'Every surface', text: 'Panels, cards, headers and phone screens get it too. About 1 to 2 hours.' },
      { title: 'Coloured gradients', text: 'Breaks the app’s black, white and grey rule, so it needs your go-ahead for a new look first.' },
    ],
  },
  numbers: {
    title: 'The import is now almost exact',
    text: 'Measured on the Lines landing page, before and after the change.',
    numbers: [
      { title: 'Boxes in place', now: '99%', was: '60%' },
      { title: 'Elements that match', now: '95%', was: '27%' },
      { title: 'Memory in use', now: '38%', was: '61%' },
    ],
  },
  steps: {
    title: 'One command starts everything',
    text: 'Only the menu bar app is not part of it. You start that one yourself.',
    steps: [
      { do: 'Open Terminal in the project folder' },
      { do: 'Run', run: 'tilt up' },
      { do: 'Wait for green, then click web', sub: 'it opens the app' },
    ],
  },
  words: {
    title: 'Tell it as a story, without the feature list',
    text: 'Same news in half the words. The link goes in the first comment.',
    copy: 'Your post',
  },
  wait: {
    title: 'Version 0.2.12 is building',
    text: 'It takes about 20 minutes. I will check back when it is done.',
    wait: true,
  },
} satisfies Record<string, QuickReply>;

/** What `SHORT.words` is the title of. */
export const POST = [
  'Side projects used to cost me evenings and weekends. One feature, one weekend.',
  'Now a feature often gets done while I’m drinking my morning coffee, and another one before bed.',
  'Once the agents got good, the slow part was me.',
].join('\n\n');

export const SHORT_PLAN: QuickReply = {
  title: 'Soft grey gradients across the whole app',
  text: 'You asked for gradients, and the first plan covered only the edge around the chat. This one covers every main surface, in light and dark.',
  facts: [
    {
      title: 'What changes',
      text: 'The window, the side bar, the chat and the phone app each get a soft grey gradient. You notice more depth, not a pattern.',
      state: 'change',
    },
    { title: 'What stays the same', text: 'Menus, dialogs, buttons, Settings and the website.', state: 'same' },
    {
      title: 'Decided for you',
      text: 'Grey only, because colour is kept for status. The chat gets lighter towards the bottom, so it still stands out.',
      state: 'decided',
    },
    {
      title: 'Risk',
      text: 'Flat patches may show in the chat. If they do, the chat stays as it is today and the rest keeps its gradient.',
      state: 'risk',
    },
    {
      title: 'How I check it',
      text: 'Screenshots of the desktop app, the browser and the phone, in light and dark, with short and long chats.',
      state: 'check',
    },
  ],
};

/** The plan it is the short version of, cut down. */
export const LONG_PLAN = `# Grey gradients across the app’s main surfaces

## Context

The earlier plan covered only the area around the session card. This one covers all main surfaces: window, rail, session card and phone.

## Steps

1. **Tokens.** Add four gradient tokens to both scheme blocks in \`web/src/index.css\`.
2. **Window.** \`.lines-shell-main\` draws the window gradient at window size.
3. **Card.** \`.lines-shell-card\` takes the card gradient. Panes that paint their own background stay flat.`;
