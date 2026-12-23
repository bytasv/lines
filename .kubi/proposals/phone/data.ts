import type { SessionMeta } from '@lines/shared';
import { useStore } from '../../../web/src/store';
import {
  CONVERSATION_EVENTS,
  DEVICE_ID,
  DEVICE_MINI,
  FIXTURE_DEVICES,
  FIXTURE_PROJECTS,
  RUNNING_EVENTS,
  SESSION_CODEX,
  SESSION_FAILED,
  SESSION_IDLE,
  SESSION_OTHER_PROJECT,
  SESSION_RUNNING,
  SESSION_WAITING,
  SESSION_WORKFLOW,
} from '../../fixtures';

/*
 * What the phone proposals show: the fixture machines, projects and sessions,
 * arranged as a phone lists them. Times and last lines are made up here, since
 * the fixtures' clock stands still.
 */

const GRACE_ID = FIXTURE_DEVICES[2].id;
const TOKENS: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-tokens',
  name: 'Rename colour tokens',
  cwd: '/Users/grace/design-system',
};
const DOCS: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-tokens-docs',
  name: 'Document spacing scale',
  cwd: '/Users/grace/design-system',
};

export interface PhoneProject {
  path: string;
  name: string;
  icon?: 'terminal' | 'brush' | 'world' | 'package';
  color?: 'blue' | 'violet' | 'teal' | 'orange';
  sessions: SessionMeta[];
}

export interface PhoneMachine {
  id: string;
  name: string;
  color?: 'blue' | 'teal' | 'violet';
  online: boolean;
  /** Under the name: what is going on there. */
  status: string;
  needsYou: number;
  owner?: string;
  projects: PhoneProject[];
}

export const MACHINES: PhoneMachine[] = [
  {
    id: DEVICE_ID,
    name: FIXTURE_DEVICES[0].name,
    color: 'blue',
    online: true,
    status: '2 running',
    needsYou: 2,
    projects: [
      {
        path: FIXTURE_PROJECTS[0].path,
        name: 'lines',
        icon: 'terminal',
        color: 'blue',
        sessions: [SESSION_WAITING, SESSION_RUNNING, SESSION_WORKFLOW, SESSION_IDLE, SESSION_CODEX, SESSION_FAILED],
      },
      {
        path: FIXTURE_PROJECTS[1].path,
        name: 'kubi',
        icon: 'brush',
        color: 'violet',
        sessions: [SESSION_OTHER_PROJECT],
      },
      { path: FIXTURE_PROJECTS[2].path, name: 'marketing-site', icon: 'world', color: 'teal', sessions: [] },
    ],
  },
  {
    id: DEVICE_MINI,
    name: FIXTURE_DEVICES[1].name,
    online: false,
    status: 'Offline, seen 3h ago',
    needsYou: 0,
    projects: [],
  },
  {
    id: GRACE_ID,
    name: FIXTURE_DEVICES[2].name,
    color: 'teal',
    online: true,
    status: '1 running',
    needsYou: 0,
    owner: 'Grace Hopper',
    projects: [
      {
        path: '/Users/grace/design-system',
        name: 'design-system',
        icon: 'package',
        color: 'orange',
        sessions: [TOKENS, DOCS],
      },
    ],
  },
];

/** The sessions kept open: the desktop's tab strip, in its order. */
export const OPEN_IDS = [SESSION_RUNNING.id, SESSION_WAITING.id, SESSION_OTHER_PROJECT.id, SESSION_WORKFLOW.id, SESSION_IDLE.id];

export const ALL: Record<string, { session: SessionMeta; project: PhoneProject; machine: PhoneMachine }> =
  Object.fromEntries(
    MACHINES.flatMap((machine) =>
      machine.projects.flatMap((project) =>
        project.sessions.map((session) => [session.id, { session, project, machine }] as const),
      ),
    ),
  );

export const AGO: Record<string, string> = {
  [SESSION_RUNNING.id]: 'now',
  [SESSION_WAITING.id]: '2m',
  [SESSION_OTHER_PROJECT.id]: '6m',
  [SESSION_WORKFLOW.id]: 'now',
  [SESSION_IDLE.id]: '14m',
  [SESSION_CODEX.id]: '3h',
  [SESSION_FAILED.id]: '1d',
  [TOKENS.id]: 'now',
  [DOCS.id]: '2h',
};

/** The last thing said in each session, for the deck's cards. */
export const LAST_LINE: Record<string, string> = {
  [SESSION_RUNNING.id]: 'Looking at the existing socket tests. The close handler has no case for 1008 yet, so I am adding one next to the 1006 test.',
  [SESSION_WAITING.id]: 'I will run the Prisma migration against your local database.',
  [SESSION_OTHER_PROJECT.id]: 'The track handle needs one more change in the grid engine before resizing feels right.',
  [SESSION_WORKFLOW.id]: 'Build: prompts typed while the link is down are held in the queue and sent in order on reconnect.',
  [SESSION_IDLE.id]: 'Done. The reconnect delay now caps at 30 s and uses equal jitter. Both backoff tests pass.',
};

let built: Record<string, unknown> | null = null;

/** The store with the two extra sessions in it. Built once, so its identity never changes under an island. */
export function phoneStore(): Record<string, unknown> {
  if (built) return built;
  const s = useStore.getState();
  // The fixtures' clock stands in October: a running turn started a moment ago here.
  const started = Date.now() - 42_000;
  const sessions = Object.fromEntries(
    Object.entries({ ...s.sessions, [TOKENS.id]: TOKENS, [DOCS.id]: DOCS }).map(([id, session]) => [
      id,
      session.status === 'running' ? { ...session, turnStartedAt: started } : session,
    ]),
  );
  built = {
    sessions,
    transcripts: { ...s.transcripts, [TOKENS.id]: RUNNING_EVENTS, [DOCS.id]: CONVERSATION_EVENTS },
    transcriptLoaded: { ...s.transcriptLoaded, [TOKENS.id]: true, [DOCS.id]: true },
    sessionMachine: { ...s.sessionMachine, [TOKENS.id]: DEVICE_ID, [DOCS.id]: DEVICE_ID },
  };
  return built;
}
