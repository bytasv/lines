import type { ClientMessage, SessionMeta, WorkflowDef } from '@lines/shared';
import { useStore } from '../../web/src/store';

export * from '../../web/src/ws';

// No bridge behind Kubi's canvas. The real `send` parks prompts in the offline
// queue for a reconnect that never comes; here every message is accepted and
// dropped, so Send, Stop and the permission buttons are clickable and inert.
//
// Exceptions: `setPendingWorkflow` is answered the way the bridge would, by
// attaching (or clearing) the workflow on the session's meta, so the new-session
// picker's cards select when clicked.
export function send(msg: ClientMessage): boolean {
  if (msg.type === 'setPendingWorkflow') attachPending(msg as unknown as PendingMsg);
  // The composer's pickers, answered as the bridge answers them: the session's
  // meta changes, so the choice shows (Composer.kubi.tsx reads it from the store).
  const m = msg as unknown as { type: string; sessionId: string; model?: string; effort?: string | null; mode?: string };
  if (m.type === 'setModel' && m.model) patchSession(m.sessionId, { model: m.model });
  if (m.type === 'setReasoningEffort') patchSession(m.sessionId, { reasoningEffort: m.effort ?? undefined });
  if (m.type === 'setPermissionMode' && m.mode) patchSession(m.sessionId, { permissionMode: m.mode });
  // An interactive prototype (proposals/gen) plays the other side of the chat: it hears what was sent here.
  window.dispatchEvent(new CustomEvent('kubi:sent', { detail: msg }));
  return true;
}

/** Nor a relay: a machine picked on the canvas stays on its way up. */
export async function connectMachine(): Promise<void> {}

// Into the real store, under the session's id: a scenario's sessions are an
// override layered over it (mocks/store), so the session may only be there as
// what this patch says. Composer.kubi.tsx lays it over its own session.
function patchSession(sessionId: string, patch: Record<string, unknown>) {
  const state = useStore.getState();
  const current = (state.sessions[sessionId] ?? {}) as SessionMeta;
  useStore.setState({ sessions: { ...state.sessions, [sessionId]: { ...current, ...patch } as SessionMeta } });
}

type PendingMsg = {
  sessionId: string;
  workflowId: string | null;
  workflowDef?: WorkflowDef;
  stepOverrides?: unknown[];
};

function attachPending({ sessionId, workflowId, workflowDef, stepOverrides }: PendingMsg) {
  const state = useStore.getState();
  const session = state.sessions[sessionId];
  if (!session) return;
  let workflow: SessionMeta['workflow'] = undefined;
  if (workflowId) {
    const def =
      workflowDef ??
      state.workflows.find((w) => w.id === workflowId) ??
      state.sharedWorkflows.find((w) => w.id === workflowId);
    workflow = {
      workflowId,
      stepIndex: 0,
      stepStatuses: (def?.steps ?? []).map(() => 'pending'),
      started: false,
      ...(def ? { def } : {}),
      ...(stepOverrides ? { stepOverrides } : {}),
    } as SessionMeta['workflow'];
  }
  useStore.setState({ sessions: { ...state.sessions, [sessionId]: { ...session, workflow } } });
}
