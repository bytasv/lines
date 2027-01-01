import type { ModelProvider, SessionMeta } from '@lines/shared';
import { providerForModel } from '@lines/shared';

/** Why a running turn is being re-sent without the user (see SessionMeta.recovering). */
export type RecoveryReason = NonNullable<SessionMeta['recovering']>;

/**
 * The words for a turn that is recovering, shared by the transcript's status line
 * and the usage popover so the two cannot disagree.
 */
export function recoveryText(reason: RecoveryReason, provider: ModelProvider = 'anthropic'): string {
  switch (reason) {
    case 'auth':
      return 'Renewing Claude login…';
    case 'overloaded':
      return `${provider === 'openai' ? 'OpenAI' : provider === 'antigravity' ? 'Antigravity' : 'Claude'} is overloaded, retrying…`;
    case 'offline':
      return 'Offline, waiting to reconnect…';
  }
}

type RecoverySession = Pick<SessionMeta, 'status' | 'model' | 'recovering'>;

/** What the session's status line says while its turn recovers; null when it does not. */
export function sessionRecoveryText(session: RecoverySession | undefined): string | null {
  if (session?.status !== 'running' || !session.recovering) return null;
  return recoveryText(session.recovering, providerForModel(session.model));
}

/** The state of the Claude connection, while there is something to say about it. */
export interface ClaudeConnection {
  state: 'signed-out' | RecoveryReason;
  text: string;
  /** What the user can do about it, or that there is nothing to do. */
  hint: string;
}

const HINTS: Record<ClaudeConnection['state'], string> = {
  'signed-out': 'Retry the stopped sessions.',
  offline: 'Check your connection. Work continues once you are back online.',
  auth: 'Nothing to do, work continues by itself.',
  overloaded: 'Nothing to do, Lines retries by itself.',
};

/** Which state to name when sessions disagree: what needs the user comes first. */
const PRIORITY: ClaudeConnection['state'][] = ['signed-out', 'offline', 'auth', 'overloaded'];

/**
 * The Claude connection as the sessions running on it report it, or null when all
 * is well. Only sessions of the primary machine count, as its login is the one
 * the usage chip is about. A guest never sees the host's login state.
 */
export function claudeConnection(input: {
  sessions: Record<string, SessionMeta>;
  sessionMachine: Record<string, string>;
  primaryDeviceId: string | null;
  isGuest: boolean;
  /** This user is signed out of Claude (useClaudeLoginNeeded). */
  loginNeeded: boolean;
}): ClaudeConnection | null {
  if (input.isGuest) return null;
  const counts = new Map<ClaudeConnection['state'], number>();
  for (const session of Object.values(input.sessions)) {
    const machine = input.sessionMachine[session.id];
    if (machine !== undefined && machine !== input.primaryDeviceId) continue;
    if (session.archived || providerForModel(session.model) !== 'anthropic') continue;
    const state =
      session.status === 'running'
        ? session.recovering
        : session.status === 'error' && session.errorKind === 'auth' && input.loginNeeded
          ? 'signed-out'
          : undefined;
    if (state) counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const state = PRIORITY.find((s) => counts.has(s));
  if (!state) return null;
  const count = counts.get(state)!;
  const text = state === 'signed-out' ? 'Signed out of Claude' : recoveryText(state);
  return { state, text: count > 1 ? `${text} · ${count} sessions` : text, hint: HINTS[state] };
}
