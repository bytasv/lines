import type { ModelProvider, SessionStatus } from '@lines/shared';

/*
 * The landing page's story: three jobs on Juno, a made-up product, run by Lines. What each of
 * the three is doing at every step of it, and what was said in the one conversation there is.
 *
 * Lines does here what it does in the app (server/src/linesTools.ts), and nothing else: it
 * starts sessions, on the agent it was asked for, reads them, writes to them, waits for them,
 * and shows the card one of them is stopped on. It allows nothing itself.
 */

/** In the order they were asked for. */
export const CREWMEN = ['invites', 'onboarding', 'postgres'] as const;
export type Crewman = (typeof CREWMEN)[number];

export const JOBS: Record<Crewman, { name: string; kind: string; agent: ModelProvider }> = {
  invites: { name: 'Team invites', kind: 'New feature', agent: 'anthropic' },
  /** GPT's from its first frame to the code, as asked. */
  onboarding: { name: 'Redesign onboarding', kind: 'Design', agent: 'openai' },
  postgres: { name: 'Move to Postgres', kind: 'Infrastructure', agent: 'anthropic' },
};

export const PROMPT =
  'Hey Lines, start three things: team invites, a better onboarding and the move to Postgres. Design the onboarding first, with GPT.';

/** What a card says of a session, which is all there is to see of it. */
export interface Doing {
  status: Extract<SessionStatus, 'running' | 'done' | 'waiting-permission'>;
  words: string;
}
const at = (words: string): Doing => ({ status: 'running', words });
const done = (words: string): Doing => ({ status: 'done', words });

const BEGUN: Record<Crewman, Doing> = { invites: at('Starting'), onboarding: at('Starting'), postgres: at('Starting') };

/** Each step says only who has moved since the one before. */
const MOVES = {
  quiet: {},
  asked: {},
  started: {
    invites: at('Reading how people join'),
    onboarding: at('Finding out where people leave'),
    postgres: at('Finding every session query'),
  },
  going: {
    invites: at('Adding the invite form'),
    onboarding: at('Looking through your components'),
    postgres: at('Adding two tables'),
  },
  busy: {
    invites: at('Sending the emails'),
    onboarding: at('Drawing three directions'),
    postgres: at('Moving the queries over'),
  },
  drawn: { onboarding: done('Three directions to look at'), postgres: done('Done. 31 tests pass') },
  linking: { onboarding: at('Linking the frames') },
  linked: { onboarding: done('Ready to click through') },
  clash: { invites: at('In InviteForm.tsx'), onboarding: at('In InviteForm.tsx') },
  sorting: {},
  sorted: { invites: at('Finishing the form'), onboarding: at('Leaving the form alone') },
  ready: { invites: done('Done. 9 tests pass'), onboarding: done('Done. 14 tests pass') },
  ordering: {},
  ordered: { invites: done('Waits for the tables'), onboarding: done('Waits for the form') },
  stopped: { postgres: { status: 'waiting-permission', words: 'Wants to migrate staging' } },
  called: {},
  answered: {},
  allowed: { postgres: at('Migrating staging') },
  first: { postgres: done('Shipped. 31 tests pass'), invites: at('Testing once more, then shipping') },
  second: { invites: done('Shipped. 9 tests pass'), onboarding: at('Testing once more, then shipping') },
  home: { onboarding: done('Shipped. 14 tests pass') },
} satisfies Record<string, Partial<Record<Crewman, Doing>>>;

export type Step = keyof typeof MOVES;
const STEPS = Object.keys(MOVES) as Step[];

const CREW = {} as Record<Step, Record<Crewman, Doing>>;
STEPS.reduce((before, step) => (CREW[step] = { ...before, ...MOVES[step] }), BEGUN);

export const doing = (who: Crewman, step: Step): Doing => CREW[step][who];

// --- the conversation ------------------------------------------------------------------

/** A sentence. A session in it is named by its key, and code is on its own. */
export type Words = (string | { who: Crewman } | { code: string })[];

/** One row of it, there from a step on. */
export type Row = { from: Step } & (
  | { you: Words }
  /** What a turn did, folded to a line: at it until `by`, and what it took. */
  | { did: string; by: Step; took: string }
  | { says: Words[]; list?: Words[]; /** Read out loud, which leaves room for its mark. */ aloud?: true }
  /** While it has nothing to say yet. */
  | { thinks: true; by: Step }
  /** The card another session is stopped on, shown here to be answered. */
  | { card: Crewman; by: Step }
  /** The price line under a spoken turn. */
  | { took: string }
  /** Woken: a session it waited for is done. */
  | { woken: Crewman }
);

const invites = { who: 'invites' } as const;
const onboarding = { who: 'onboarding' } as const;
const postgres = { who: 'postgres' } as const;

export const TALK: Row[] = [
  { from: 'asked', you: [PROMPT] },
  { from: 'asked', did: 'Starting a session for each', by: 'started', took: '$0.05 · 14s' },
  {
    from: 'started',
    says: [['All three are running. ', invites, ' builds the form and the email, ', onboarding, ' starts on a canvas, and ', postgres, ' adds the tables.']],
  },
  {
    from: 'sorting',
    // As the app words it for "Let Lines sort it out" (lib/lines.ts, sortItOut).
    you: [invites, ' and ', onboarding, ' are both editing ', { code: 'InviteForm.tsx' }, '. Sort out who finishes it, and check the result when both are done.'],
  },
  { from: 'sorting', did: 'Reading what both are doing', by: 'sorted', took: '$0.07 · 22s' },
  {
    from: 'sorted',
    says: [[invites, ' finishes it: the form is its job. I told ', onboarding, ' to open it as it is and leave the file alone. I’ll check it when both are done.']],
  },
  { from: 'ordering', you: ['Good. Ship all three in the safest order.'] },
  { from: 'ordering', did: 'Checking what each one builds on', by: 'ordered', took: '$0.06 · 18s' },
  {
    from: 'ordered',
    list: [
      [postgres, ' goes first. Invites are stored in its tables.'],
      [invites, ' is next. The checklist opens its form.'],
      [onboarding, ' ships last.'],
    ],
    says: [['I start each one when the one before it is in.']],
  },
  { from: 'called', you: ['What needs me?'] },
  { from: 'called', thinks: true, by: 'answered' },
  { from: 'answered', aloud: true, says: [['Only Move to Postgres. It wants to migrate staging, and that is yours to allow.']] },
  { from: 'answered', card: 'postgres', by: 'allowed' },
  { from: 'answered', took: '$0.03 · 6s' },
  { from: 'first', woken: 'postgres' },
  { from: 'first', says: [['Postgres is in. ', invites, ' is shipping now.']] },
  { from: 'second', woken: 'invites' },
  { from: 'second', says: [['Invites are live. ', onboarding, ' is the last one.']] },
  { from: 'home', woken: 'onboarding' },
  { from: 'home', says: [['All three are in. The checklist opens the finished invite form, and every test passes. Nothing needs you.']] },
];

/** Whether `step` is `from` or after it. */
export const since = (step: Step, from: Step) => STEPS.indexOf(step) >= STEPS.indexOf(from);

/** Lines is at work on what it was asked. */
export const linesWorks = (step: Step) => step === 'asked' || step === 'sorting' || step === 'ordering' || step === 'called';

/** What the conversation shows at a step, which is all that decides whether it is drawn again. */
export const talkKey = (step: Step) =>
  [TALK.filter((row) => since(step, row.from)).length, since(step, 'allowed'), linesWorks(step), ...CREWMEN.map((who) => doing(who, step).status)].join();
