import { DEFAULT_MODELS, type SessionMeta, type TranscriptEvent, type WorkflowDef } from '@lines/shared';
import type { useStore } from '../../web/src/store';
import { CREWMEN, JOBS, doing, type Crewman, type Step } from '../../web/src/components/landing/crew';
import { DEVICE_ID, DEVICE_MINI, MACHINE_SLICE, SESSION_IDLE } from '../fixtures';

/*
 * What the landing page's pictures of the app show (scenes.tsx): the story's own sessions on Juno, a
 * made-up team calendar, in the words they have on the page (web/src/components/landing/crew.ts), and what
 * the session in front has said. Names, paths and figures are invented; what the app itself says around
 * them is the app's own.
 */

type State = ReturnType<typeof useStore.getState>;

export const NOW = Date.now();
const MINUTE = 60_000;
const WEB = '/Users/sam/code/juno-web';
const API = '/Users/sam/code/juno-api';
const PROJECTS = [{ path: WEB }, { path: API }];

const OPUS = 'claude-opus-5-6';
const SOL = 'gpt-6.2-sol';

function session(
  id: string,
  name: string,
  model: string,
  status: SessionMeta['status'],
  extra: Partial<SessionMeta> = {},
): SessionMeta {
  return {
    ...SESSION_IDLE,
    id: `landing-${id}`,
    name,
    cwd: WEB,
    model,
    status,
    createdAt: NOW - 40 * MINUTE,
    updatedAt: NOW - MINUTE,
    turnStartedAt: status === 'running' ? NOW - 9_000 : undefined,
    // A session on Codex has a thread of its own in place of Claude's conversation and context figures.
    ...(model.startsWith('claude') ? {} : { claudeSessionId: undefined, codexThreadId: `landing-${id}`, contextSummary: undefined }),
    ...extra,
  };
}

// --- what was said -------------------------------------------------------------------

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown) =>
  ({ seq: ++seq, ts: NOW - 30 * MINUTE + seq * 5_000, kind, data }) as TranscriptEvent;
const init = (model: string) => ev('sdk', { type: 'system', subtype: 'init', model });
const asks = (text: string) => ev('user', { text });
const says = (...content: unknown[]) => ev('sdk', { type: 'assistant', message: { content } });
const text = (value: string) => ({ type: 'text', text: value });
const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: `toolu_landing_${id}`, name, input });
const gives = (...pairs: [id: string, content: string][]) =>
  ev('sdk', {
    type: 'user',
    message: { content: pairs.map(([id, content]) => ({ type: 'tool_result', tool_use_id: `toolu_landing_${id}`, content })) },
  });
const ends = (usd: number, seconds: number) =>
  ev('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: seconds * 1000, total_cost_usd: usd });
/** Codex says nothing about a command but the command. */
const runs = (id: string, command: string) => call(id, 'Bash', { command });
const draws = (id: string, ...names: string[]) => call(id, 'mcp__lines__render_design', { frames: names.map((name) => ({ name })) });

/** The redesign, from what Lines told it to a design that can be clicked through. */
const DRAWING: TranscriptEvent[] = [
  init(SOL),
  ev('user', { text: 'Redesign our onboarding. People drop off at the second step. Design it on the canvas first.', via: 'lines' }),
  says(text('Finding out where people leave.'), runs('flow', 'cat src/onboarding/Flow.tsx'), runs('left', 'rg onboarding_step src')),
  gives(['flow', 'export function Flow() { … }'], ['left', 'src/analytics.ts:41']),
  says(text('Looking through your components.'), call('parts', 'mcp__lines__list_components', {})),
  gives(['parts', '38 live components']),
  says(text('Drawing three directions.'), draws('three', 'One question', 'Checklist', 'Templates')),
];
const DRAWN = [
  ...DRAWING,
  gives(['three', 'Drawn in Kubi: 3 frames.']),
  says(text('Step two asks for six things at once. Here are three ways out. I would pick the checklist: people see their week right away.')),
  ends(0.31, 74),
];
const LINKING = [
  ...DRAWN,
  asks('The checklist. Link it, I want to click it.'),
  says(text('Linking the invite to it.'), draws('linked', 'Invite')),
];
const LINKED = [...LINKING, gives(['linked', 'Drawn in Kubi: 1 frame.']), says(text('Done. Press Preview and click through it.')), ends(0.39, 19)];

/** Its window on the page: a picture for each of these steps of the story (pictures.tsx, WINDOWS). */
export const WINDOWS = { drawing: 'busy', drawn: 'drawn', linking: 'linking', linked: 'linked' } as const satisfies Record<string, Step>;
export type WindowName = keyof typeof WINDOWS;
export const CHATS: Record<WindowName, TranscriptEvent[]> = { drawing: DRAWING, drawn: DRAWN, linking: LINKING, linked: LINKED };

// --- the store ---------------------------------------------------------------------------

const nothing = () => {};

/** One of the three, as far as it is at a step. */
export function crewman(who: Crewman, step: Step): SessionMeta {
  const { name, agent } = JOBS[who];
  return session(who, name, agent === 'openai' ? SOL : OPUS, doing(who, step).status, who === 'postgres' ? { cwd: API } : {});
}

/** The store a picture reads: the three of them at a step, the redesign in front with what it has said. */
export function crewStore(step: Step, chat: TranscriptEvent[] = [], more: SessionMeta[] = []): Partial<State> {
  const sessions = [...CREWMEN.map((who) => crewman(who, step)), ...more];
  const front = crewman('onboarding', step);
  const byId = <T,>(value: (s: SessionMeta) => T) => Object.fromEntries(sessions.map((s) => [s.id, value(s)]));
  const view = { ...MACHINE_SLICE.view, projects: PROJECTS, models: DEFAULT_MODELS };
  return {
    models: DEFAULT_MODELS,
    sessions: byId((s) => s),
    transcripts: { [front.id]: chat },
    transcriptLoaded: byId(() => true),
    sessionMachine: byId(() => DEVICE_ID),
    primaryDeviceId: DEVICE_ID,
    machines: {
      [DEVICE_ID]: { ...MACHINE_SLICE, view },
      [DEVICE_MINI]: { ...MACHINE_SLICE, deviceId: DEVICE_MINI, local: false, view },
    },
    projects: PROJECTS,
    projectKeys: {},
    recentDirs: [],
    activeProject: WEB,
    activeFileTab: null,
    selectedSessionId: front.id,
    sessionTabs: CREWMEN.map((who) => ({ id: crewman(who, step).id })),
    presence: {},
    queuedPrompts: [],
    inboxOpen: false,
    linesTalk: null,
    // What the parts do by themselves as they come up: a picture leaves the store alone.
    selectSession: nothing,
    openSessionTab: nothing,
    setActiveProject: nothing,
    setPhoneView: nothing,
    noteSessionTabLabels: nothing,
    setInboxOpen: nothing,
    setLinesTalk: nothing,
    showSession: nothing,
  } as unknown as Partial<State>;
}

// --- the small things -----------------------------------------------------------------------

export const DIGEST = session('digest', 'Weekly digest', OPUS, 'idle');
export const FAVICON = session('favicon', 'Sharpen the favicon', OPUS, 'running');
export const FRESHLY = session('plate', 'New session', OPUS, 'idle');

export const ASIDE: TranscriptEvent[] = [
  init(OPUS),
  asks('Oh, and the favicon is blurry in Safari.'),
  says(text(`That one is separate, so it has a session of its own: [${FAVICON.name}](/session/${FAVICON.id}). Back to the digest.`)),
];

const flow = (id: string, name: string, ...steps: string[]) =>
  ({
    id: `landing-${id}`,
    name,
    steps: steps.map((step) => ({ name: step, promptTemplate: step, model: OPUS, permissionMode: 'default', autoAdvance: true, freshStart: false })),
  }) as unknown as WorkflowDef;
export const KEPT = flow('fix', 'Fix a bug', 'Find', 'Fix', 'Test');
export const FLOWS = [KEPT, flow('ship', 'Ship it', 'Review', 'Test', 'Ship')];
export const SAVES: TranscriptEvent[] = [
  init(OPUS),
  asks('That went well. Save how we did it.'),
  says(text('Saved as “Fix a bug”. It is there the next time you start something.')),
];

export const OFFERS: TranscriptEvent[] = [
  init(SOL),
  asks('Three ways to fix onboarding, please.'),
  says(text('Here they are. I would pick the checklist.')),
];

/** Their ids give them their colours in the chat (web/src/lib/identityRule.ts); on the canvas Kubi picks others. */
export const INES = { userId: 'user_landing_ines3', name: 'Ines Duarte', imageUrl: null };
export const LEA = { userId: 'user_landing_lea7', name: 'Lea Kim', imageUrl: null };
export const here = (who: typeof INES, typing = false) => ({
  userId: who.userId,
  connId: who.userId,
  profile: { ...who, email: null },
  viewing: true,
  focused: typing,
  lastSeenAt: NOW,
});
export const TEAM: TranscriptEvent[] = [
  init(SOL),
  ev('user', { text: 'Can it say why it’s worth it?', actor: INES }),
  ev('user', { text: 'And start with today in view.', actor: LEA }),
  asks('Both, please.'),
  says(text('On it. Watch the canvas.')),
];
/** What there is room for on a phone: the two of them, and the answer. */
export const PAIR = TEAM.filter((_, i) => i !== 3);
