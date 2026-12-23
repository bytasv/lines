import type { ComponentType } from 'react';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import {
  ASK_ANSWERED_EVENTS,
  ASK_ANSWERED_SESSION,
  ASK_PENDING_EVENTS,
  ASK_PENDING_SESSION,
  PLAN_LEAD_EVENTS,
  PLAN_SESSION,
  RELEASE_LEAD_EVENTS,
  RELEASE_PERMISSION,
  RELEASE_SESSION,
  askStore,
} from './asks';
import { PLAN_CASES } from './askCases';
import { SESSION_IDLE, SESSION_RUNNING, SESSION_WAITING } from './fixtures';
import { StoreOverrides } from './mocks/store';

/**
 * The speech-install session (asks.ts) waiting on its two questions, answered,
 * or later stopped on the release permission; or the Q&A design session waiting
 * on its plan.
 */
export type AskState =
  | 'pending'
  | 'answered'
  | 'release'
  | 'plan'
  /** The card itself in place, waiting and then answered. */
  | 'permission'
  | 'permissionDone'
  | 'planCard'
  | 'planDone';

/** More events after a lead-up, six seconds apart as its own are. */
function after(lead: TranscriptEvent[], ...more: [TranscriptEvent['kind'], unknown][]): TranscriptEvent[] {
  const last = lead.at(-1)!;
  return [
    ...lead,
    ...more.map(([kind, data], i) => ({ seq: last.seq + 10_000 + i, ts: last.ts + (i + 1) * 6_000, kind, data }) as TranscriptEvent),
  ];
}
const says = (...content: unknown[]): [TranscriptEvent['kind'], unknown] => ['sdk', { type: 'assistant', message: { content } }];
const result = (id: string, content: string): [TranscriptEvent['kind'], unknown] => [
  'sdk',
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } },
];
const done: [TranscriptEvent['kind'], unknown] = [
  'sdk',
  { type: 'result', subtype: 'success', is_error: false, duration_ms: 277_000, total_cost_usd: 1.9 },
];

const SHIP = { command: RELEASE_PERMISSION.command, description: RELEASE_PERMISSION.description };
const SHIP_ASK = { requestId: 'perm_fx_ship', toolName: 'Bash', input: SHIP, guardReason: RELEASE_PERMISSION.guardReason, alwaysAllowEntry: null };
const PERMISSION_EVENTS = after(
  RELEASE_LEAD_EVENTS,
  says({ type: 'tool_use', id: 'toolu_fx_rel_ship', name: 'Bash', input: SHIP }),
  ['permission', SHIP_ASK],
);
const PERMISSION_DONE_EVENTS = after(
  PERMISSION_EVENTS,
  ['permission', { ...SHIP_ASK, resolution: 'allow', resolvedBy: 'user' }],
  result('toolu_fx_rel_ship', 'ship exit=0'),
  says({ type: 'text', text: 'Desktop 0.2.81 is live. Update the app to get it.' }),
  done,
);

const PLAN_ASK = { ...PLAN_CASES.plan.data, requestId: 'perm_fx_plan_card' };
/** The Q&A design session's plan, waiting (App.kubi.tsx shows it on a phone too). */
export const PLAN_CARD_EVENTS = after(
  PLAN_LEAD_EVENTS,
  says({ type: 'tool_use', id: 'toolu_fx_plan_exit', name: 'ExitPlanMode', input: PLAN_ASK.input }),
  ['permission', PLAN_ASK],
);
const PLAN_DONE_EVENTS = after(
  PLAN_CARD_EVENTS,
  ['permission', { ...PLAN_ASK, resolution: 'allow', resolvedBy: 'user' }],
  result('toolu_fx_plan_exit', 'User has approved your plan. You can now start coding.'),
  says({ type: 'text', text: 'Starting with the cap in backoff.ts, then the jitter.' }),
);

const SESSIONS: Record<AskState, [SessionMeta, TranscriptEvent[]]> = {
  pending: [ASK_PENDING_SESSION, ASK_PENDING_EVENTS],
  answered: [ASK_ANSWERED_SESSION, ASK_ANSWERED_EVENTS],
  release: [RELEASE_SESSION, RELEASE_LEAD_EVENTS],
  plan: [PLAN_SESSION, PLAN_LEAD_EVENTS],
  permission: [RELEASE_SESSION, PERMISSION_EVENTS],
  permissionDone: [{ ...RELEASE_SESSION, status: 'idle', pendingPermissionTool: undefined }, PERMISSION_DONE_EVENTS],
  planCard: [PLAN_SESSION, PLAN_CARD_EVENTS],
  planDone: [
    { ...PLAN_SESSION, status: 'running', permissionMode: 'acceptEdits', pendingPermissionTool: undefined },
    PLAN_DONE_EVENTS,
  ],
};

const built: Partial<Record<AskState, Record<string, unknown>>> = {};

/**
 * The store as the app holds it with that session open: it is in the session
 * maps, selected, and the first of four open tabs. Built on first use (after the
 * decorators' import has seeded the store) and kept, so an override's identity
 * never changes under a rendered island.
 */
function storeFor(state: AskState) {
  return (built[state] ??= (() => {
    const [session, events] = SESSIONS[state];
    return {
      ...askStore(session, events),
      activeFileTab: null,
      sessionTabs: [{ id: session.id }, { id: SESSION_IDLE.id }, { id: SESSION_WAITING.id }, { id: SESSION_RUNNING.id }],
    };
  })());
}

/**
 * A canvas instance gets the definition's meta setup and its own props, never a
 * story's parameters (Kubi's `IslandInput.instance`), so `parameters.store` is no
 * way to put one in a state. This rides an arg instead — a story's args are what
 * `story="…"` copies onto the instance — and patches the store for that instance
 * only: one of {@link AskState}. Use it as a meta decorator.
 */
export const withAskState = (Story: ComponentType, context?: { args?: { askState?: AskState } }) => {
  const state = context?.args?.askState;
  return state ? (
    <StoreOverrides value={storeFor(state)}>
      <Story />
    </StoreOverrides>
  ) : (
    <Story />
  );
};
