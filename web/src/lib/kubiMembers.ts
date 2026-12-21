/**
 * Who should be a member of a session's Kubi document besides its owner: the
 * people the owner gave Full access to the session or its machine.
 *
 * The owner's Design pane keeps the document's members in step (`members` in
 * kubiEmbed.ts), so a Full-access guest opens the owner's document in their own
 * pane. Only the owner's pane sends it: a guest cannot add themselves. Kubi has
 * no per-project grant, so membership is the whole of the access.
 *
 * DOM-free: the server workspace runs this module's spec. The localStorage work
 * is behind `MemberStore`, which the pane supplies.
 */
import type { SharePreset } from '@lines/shared';
import { MAX_MEMBER_EMAILS } from './kubiEmbed.ts';

/** What this reads of a share grant (lib/shares.ts › ShareGrant, which is browser-only). */
export interface MemberGrant {
  kind: 'machine' | 'session';
  deviceId: string;
  sessionId?: string;
  preset: SharePreset | null;
  profile: { email: string | null } | null;
}

/** Emails, trimmed and lowercased, sorted and without repeats. */
function normalise(emails: Iterable<string>): string[] {
  return [...new Set([...emails].map((e) => e.trim().toLowerCase()).filter(Boolean))].sort();
}

/**
 * The emails of the active Full grants that reach this session: on its machine,
 * or on the session itself. A grant without a known email is skipped (nothing to
 * add in Kubi). The list holds active grants only, so a revoked or narrowed one
 * is simply absent.
 */
export function fullGuestEmails(grants: readonly MemberGrant[], deviceId: string, sessionId: string): string[] {
  return normalise(
    grants
      .filter(
        (g) =>
          g.preset === 'full' &&
          g.deviceId === deviceId &&
          (g.kind === 'machine' || (g.kind === 'session' && g.sessionId === sessionId)),
      )
      .map((g) => g.profile?.email ?? '')
      .filter(Boolean),
  );
}

/**
 * What to send: who to add (wanted, not yet sent) and who to remove (sent
 * before, no longer wanted), each capped at Kubi's limit. Null when nothing
 * changed. An email that failed to add was never recorded as sent, so it comes
 * back here on the next sync.
 */
export function membersDiff(wanted: readonly string[], sent: readonly string[]): { add: string[]; remove: string[] } | null {
  const want = new Set(normalise(wanted));
  const had = new Set(normalise(sent));
  const add = [...want].filter((e) => !had.has(e)).slice(0, MAX_MEMBER_EMAILS);
  const remove = [...had].filter((e) => !want.has(e)).slice(0, MAX_MEMBER_EMAILS);
  return add.length || remove.length ? { add, remove } : null;
}

/**
 * The members recorded as sent after Kubi answered: the adds that went through
 * join, the removes that went through leave. A failed add stays out (retried
 * next time), a failed remove stays in (retried next time).
 */
export function membersAfter(
  sent: readonly string[],
  diff: { add: readonly string[]; remove: readonly string[] },
  failed: readonly { email: string }[],
): string[] {
  const bad = new Set(normalise(failed.map((f) => f.email)));
  const out = new Set(normalise(sent));
  for (const e of normalise(diff.add)) if (!bad.has(e)) out.add(e);
  for (const e of normalise(diff.remove)) if (!bad.has(e)) out.delete(e);
  return [...out].sort();
}

/** Where the pane keeps what it last sent per document. */
export interface MemberStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const membersKey = (projectId: string) => `lines.kubiMembers.${projectId}`;

/** The emails last sent as members of this document from this browser. */
export function readSentMembers(store: MemberStore, projectId: string): string[] {
  try {
    const raw = JSON.parse(store.getItem(membersKey(projectId)) ?? '[]') as unknown;
    return Array.isArray(raw) ? normalise(raw.filter((e): e is string => typeof e === 'string')) : [];
  } catch {
    return [];
  }
}

export function writeSentMembers(store: MemberStore, projectId: string, emails: readonly string[]): void {
  try {
    store.setItem(membersKey(projectId), JSON.stringify(normalise(emails)));
  } catch {
    /* not kept: the next sync sends the adds again, which Kubi ignores for members */
  }
}
