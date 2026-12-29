import type { ClientMessage, FileRequestKind, FileRequestParams, SessionMeta, WorkflowDef } from '@lines/shared';
import { useStore } from '../../web/src/store';
import { fileRequest as bridgeRequest } from '../../web/src/ws';

export * from '../../web/src/ws';

// No bridge behind Kubi's canvas. The real `send` parks prompts in the offline
// queue for a reconnect that never comes; here every message is accepted and
// dropped, so Send, Stop and the permission buttons are clickable and inert.
//
// Exceptions: `setPendingWorkflow` is answered the way the bridge would, by
// attaching (or clearing) the workflow on the session's meta, so the new-session
// picker's cards select when clicked, and `setWorkflowStepOverrides` by keeping
// the steps' changes there.
export function send(msg: ClientMessage): boolean {
  if (msg.type === 'setPendingWorkflow') attachPending(msg as unknown as PendingMsg);
  if (msg.type === 'setWorkflowStepOverrides') {
    const workflow = useStore.getState().sessions[msg.sessionId]?.workflow;
    const stepOverrides = msg.stepOverrides.some(Boolean) ? msg.stepOverrides : undefined;
    if (workflow) patchSession(msg.sessionId, { workflow: { ...workflow, stepOverrides } });
  }
  // The composer's pickers, answered as the bridge answers them: the session's
  // meta changes, so the choice shows (Composer.kubi.tsx reads it from the store).
  const m = msg as unknown as { type: string; sessionId: string; model?: string; effort?: string | null; mode?: string };
  if (m.type === 'setModel' && m.model) patchSession(m.sessionId, { model: m.model });
  if (m.type === 'setReasoningEffort') patchSession(m.sessionId, { reasoningEffort: m.effort ?? undefined });
  if (m.type === 'setPermissionMode' && m.mode) patchSession(m.sessionId, { permissionMode: m.mode });
  // An interactive prototype plays the other side of the chat: it hears what was sent here.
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

// A few files for the previews in replies (FileChip, FileStrip), under a folder of their own.
// The clip is none a browser can draw, so it shows as a plain one. Any other path has no bridge.
const DRAWING = (from: string, to: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><linearGradient id="g" x2="0" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><rect width="320" height="180" fill="url(#g)"/><circle cx="230" cy="70" r="26" fill="#fff" opacity=".8"/><path d="M0 150 Q80 90 170 140 T320 120 V180 H0Z" fill="#000" opacity=".35"/></svg>`;
const FILES: Record<string, [mediaType: string, content: string]> = {
  'sunset.png': ['image/svg+xml', DRAWING('#e8a15c', '#7b4a6e')],
  'morning.png': ['image/svg+xml', DRAWING('#9cc7d8', '#e9dcc0')],
  'cut.mp4': ['video/mp4', 'not a clip'],
  'voice.wav': ['audio/wav', 'not a sound'],
  'mix.sh': ['text/plain', 'set -e\n# id  peak_dB  start  length\ncues="81c9e774 -26 0 21.8\n81c9e774 -26 31.2 6.6\n2f3513f5 -17 13.0 0"\n'],
};

export async function fileRequest(kind: FileRequestKind, params: FileRequestParams, deviceId?: string): Promise<{ status: number; body?: unknown }> {
  const name = params.paths?.[0]?.match(/^\/kubi-files(?:\/(.*))?$/);
  if (!name || (kind !== 'media' && kind !== 'file')) return bridgeRequest(kind, params, deviceId);
  if (!name[1] && kind === 'file') return { status: 200, body: { content: '', entries: Object.keys(FILES).map((file) => ({ name: file, type: 'file' })) } };
  const file = FILES[name[1] ?? ''];
  if (!file) return { status: 404 };
  const [mediaType, content] = file;
  if (kind === 'file') return { status: 200, body: { content, mtimeMs: 0 } };
  const offset = params.offset ?? 0;
  return { status: 200, body: { data: btoa(content.slice(offset, offset + (params.length ?? content.length))), mediaType, size: content.length } };
}
