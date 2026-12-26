/**
 * The coordinator ("Lines") in the web app: which session it is, when its conversation
 * is what the panel opens on, what its logo shows, and the words around its messages.
 *
 * Pure on purpose, like `inbox.ts`: the server's node:test runner exercises it.
 */
import { isLinesSession, type MessageVia, type SessionMeta } from '@lines/shared';
import type { ConversationPhase } from './conversationMachine.ts';

/**
 * The coordinator of one machine, or null: an older bridge has none, and on a machine
 * somebody shared the bridge keeps its own to itself.
 */
export function linesOn(
  sessions: Record<string, SessionMeta>,
  sessionMachine: Record<string, string>,
  deviceId: string,
): SessionMeta | null {
  return (
    Object.values(sessions).find((s) => isLinesSession(s) && (sessionMachine[s.id] ?? deviceId) === deviceId) ?? null
  );
}

/** At work, waiting for an answer, or with something nobody has read: the panel opens on the conversation. */
export function opensOnTalk(lines: SessionMeta | null | undefined): boolean {
  if (!lines) return false;
  return lines.status === 'running' || lines.status === 'waiting-permission' || lines.status === 'done' || lines.status === 'error' || !!lines.interruptedAt;
}

/**
 * What the logo shows. rest and lit: nothing going on, and with the keyboard in the field.
 * working: it is on something. you and lines: whose voice it is.
 */
export type LinesActivity = 'rest' | 'lit' | 'working' | 'you' | 'lines';

export function linesActivity({
  status,
  dictating = false,
  phase = null,
  muted = false,
}: {
  status: SessionMeta['status'] | undefined;
  dictating?: boolean;
  /** Of a conversation with it, while there is one. */
  phase?: ConversationPhase | null;
  muted?: boolean;
}): LinesActivity {
  if (dictating) return 'you';
  if (phase === 'speaking') return 'lines';
  if (phase && phase !== 'thinking') return muted ? 'rest' : 'you';
  return status === 'running' ? 'working' : 'rest';
}

/** Whose words a message is, over it: never the user's own look. */
export function viaLabel(via: MessageVia): string {
  return via === 'relay' ? 'You, through Lines' : 'Lines';
}

const link = ({ id, name }: Pick<SessionMeta, 'id' | 'name'>) =>
  `[${name.replace(/[[\]\s]+/g, ' ').trim() || 'Untitled session'}](/session/${encodeURIComponent(id)})`;

/** What "Let Lines sort it out" asks, as the user's own message. */
export function sortItOut(files: readonly string[], a: Pick<SessionMeta, 'id' | 'name'>, b: Pick<SessionMeta, 'id' | 'name'>): string {
  const names = files.map((f) => `\`${f}\``).join(', ');
  return `${link(a)} and ${link(b)} are both editing ${names}. Sort out who finishes ${files.length === 1 ? 'it' : 'which'}, and check the result when both are done.`;
}
