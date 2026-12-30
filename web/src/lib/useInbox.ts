import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { isLinesSession, type PermissionRequestData, type SessionMeta, type SessionTabRef } from '@lines/shared';
import { inboxOf, linesOnScreen, sessionOnScreen, useStore } from '../store';
import { send } from '../ws';
import { isTyping } from './askKeys';
import { sessionActivityAt } from './format';
import { answerTo, answerWords, inboxCount, inboxRows, isQuiet, keepRows, nextWaiting, type InboxCount, type InboxEntry } from './inbox';
import { isPhoneNow, useIsPhone } from './layout';
import { usePageFocused } from './pageFocus';

/** What has something for the user right now, on any machine this browser is connected to. */
function useInboxEntries(): InboxEntry[] {
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const machines = useStore((s) => s.machines);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const sessionGroups = useStore((s) => s.sessionGroups);
  const guestLayouts = useStore((s) => s.guestLayouts);
  return useMemo(
    () => inboxOf({ sessions, sessionMachine, machines, primaryDeviceId, sessionGroups, guestLayouts }),
    [sessions, sessionMachine, machines, primaryDeviceId, sessionGroups, guestLayouts],
  );
}

/** The marks on the logo. The session on screen is left out for as long as somebody looks at it. */
export function useInboxCount(): InboxCount {
  // Both are asked again as they change: `sessionOnScreen` asks the window itself.
  useIsPhone();
  usePageFocused();
  const onScreen = useStore(sessionOnScreen);
  const lines = useStore(linesOnScreen);
  const entries = useInboxEntries();
  return useMemo(() => inboxCount(entries, onScreen, lines), [entries, onScreen, lines]);
}

// --- what is being written ----------------------------------------------------

const useDrafts = create<{ drafts: Record<string, string> }>(() => ({ drafts: {} }));

/** The unsent reply to a session. Kept outside the row, which comes and goes with its fold, and with the inbox. */
export function useInboxDraft(sessionId: string): [string, (next: string | ((draft: string) => string)) => void] {
  const draft = useDrafts((s) => s.drafts[sessionId] ?? '');
  const setDraft = useCallback(
    (next: string | ((draft: string) => string)) =>
      useDrafts.setState(({ drafts }) => ({
        drafts: { ...drafts, [sessionId]: typeof next === 'string' ? next : next(drafts[sessionId] ?? '') },
      })),
    [sessionId],
  );
  return [draft, setDraft];
}

/** A recording, or its transcript on the way, in any field of `root`: closing or moving on would lose it. */
export function dictatingIn(root: Element | null): boolean {
  return !!root?.querySelector('[data-dictate="recording"], [data-dictate="transcribing"]');
}

/** Words half typed in a field of `root`. */
function writingIn(root: Element | null): boolean {
  const field = document.activeElement as HTMLInputElement | null;
  return !!root?.contains(field) && isTyping(field) && !!field?.value?.trim();
}

// --- an inbox while it is open -------------------------------------------------

/** How long a row shows what came of it before the next one opens. */
const PAUSE_MS = 700;
/** How often a move that is held back is tried again. */
const HELD_MS = 300;
/** An answer the session has shown no sign of after this long did not arrive: its row asks again. */
const SETTLE_MS = 4_000;
/** A transcript asked for and still not here after this long holds up no other. */
const LOAD_PATIENCE_MS = 8_000;

/** What was done to a session here. */
interface Told {
  /** In words, for its row. Null leaves them to the answer the transcript records. */
  words: string | null;
  /** Marked seen: quiet at once, with nothing to say about it. */
  seen?: boolean;
  /** The session no longer wants what it wanted: if it wants something now, that is new. */
  landed?: boolean;
}

export interface OpenInbox {
  /** The open tabs, then the rest, each in the order they came: nothing moves while the inbox is open. */
  rows: InboxEntry[];
  /** The row wanted something and its session was dealt with, here or on another device, or it was completed here. */
  dealt: (id: string) => boolean;
  /** What was done here, when no answer in the transcript says it. */
  told: (id: string) => string | null;
  tell: (id: string, words?: string) => void;
  /** The row that is open. `moved` counts the ones that opened by themselves: those take the focus. */
  current: string | null;
  moved: number;
  setCurrent: (id: string | null) => void;
  /** It was dealt with, but words for it are still on their way: it stays open until they are sent, or left. */
  held: boolean;
  /** Marks a session completed and closes its tab; `undo` takes that back, for as long as the inbox is open. */
  complete: (id: string) => void;
  completed: (id: string) => boolean;
  undo: (id: string) => void;
  /** Whether a row has something to mark seen. */
  canMarkSeen: (id: string) => boolean;
  /** Takes the session out of the count, on every device, until something happens in it. What it asks stays open. */
  markSeen: (id: string) => void;
  /** All of them but Lines' own, whose conversation is a click away. Null when there is none. */
  markAllSeen: (() => void) | null;
}

/** The section a row is in, and whether it waits on the user: a change of either is news about it. */
const sameNews = (a: InboxEntry, b: InboxEntry) => a.open === b.open && a.needsYou === b.needsYou;

/** The rows of an inbox for as long as it is open, and what is done in it. `root` is the element it is drawn in. */
export function useInbox(root: React.RefObject<HTMLElement | null>): OpenInbox {
  const wanting = useInboxEntries();
  const sessions = useStore((s) => s.sessions);
  const tabs = useStore((s) => s.sessionTabs);
  const all = useMemo(() => inboxRows({ entries: wanting, sessions, tabs }), [wanting, sessions, tabs]);
  const [{ current, moved }, setHand] = useState<{ current: string | null; moved: number }>(() => ({
    current: nextWaiting(all, () => true, null) ?? all.find((row) => row.kind)?.id ?? null,
    moved: 0,
  }));
  const [toldAll, setToldAll] = useState<Record<string, Told>>({});
  /** Completed here, with the tab it had and where, to take it back. `sure` once the session says so too. */
  const [ended, setEnded] = useState<Record<string, { tab?: SessionTabRef; at: number; sure?: boolean }>>({});

  // Kept while rendering, not in an effect after it: a row must not go and come back.
  const [kept, setKept] = useState(all);
  // Nor may the one being written in go to the other section: that would mount it anew, without the recording.
  // Its own field only: the one for Lines stands in the same panel on a phone.
  const inHand = current === null ? null : (root.current?.querySelector(`[data-session="${CSS.escape(current)}"]`) ?? null);
  const busy = dictatingIn(inHand) || writingIn(inHand);
  const entries = useMemo(() => {
    const row = busy ? kept.find((r) => r.id === current) : undefined;
    return row ? all.filter((e) => e.id !== row.id || sameNews(e, row)) : all;
  }, [all, busy, kept, current]);
  /** What wants something now. */
  const live = useMemo(() => new Set(entries.filter((e) => e.kind).map((e) => e.id)), [entries]);
  const next = keepRows(kept, entries, {
    quiet: (id) => !!sessions[id] && isQuiet(sessions[id]),
    pinned: (id) => !!ended[id] || (busy && id === current),
  });
  if (next.length !== kept.length || next.some((row, i) => row !== kept[i])) setKept(next);
  const rows = useMemo(
    () =>
      kept.flatMap((row): InboxEntry[] => {
        if (!row.open) return sessions[row.id] && !toldAll[row.id]?.seen ? [row] : [];
        return [row.kind && toldAll[row.id]?.seen ? { ...row, kind: null, needsYou: false } : row];
      }),
    [kept, sessions, toldAll],
  );

  useEffect(() => {
    setToldAll((all) => {
      let after = all;
      for (const [id, told] of Object.entries(all)) {
        if (!live.has(id)) {
          if (!told.landed) after = { ...after, [id]: { ...told, landed: true } };
        } else if (told.landed) {
          after = { ...after };
          delete after[id];
        }
      }
      return after;
    });
  }, [live]);

  const put = useCallback((id: string, told: Told) => {
    setToldAll((all) => ({ ...all, [id]: told }));
    setTimeout(() => {
      setToldAll((all) => {
        if (!all[id] || all[id].landed) return all;
        const { [id]: _lost, ...rest } = all;
        return rest;
      });
    }, SETTLE_MS);
  }, []);
  const tell = useCallback((id: string, words?: string) => put(id, { words: words ?? null }), [put]);
  const wants = useMemo(() => new Set(rows.filter((row) => row.kind).map((row) => row.id)), [rows]);
  const over = (id: string) => !live.has(id) || (!!toldAll[id] && !toldAll[id].landed);
  const dealt = (id: string) => !!ended[id] || (wants.has(id) && over(id));

  // --- the row in hand ---
  const latest = useRef({ rows, dealt });
  latest.current = { rows, dealt };
  // Marked seen, it is over as well, and says nothing about it.
  const done = current !== null && (dealt(current) || !wants.has(current));
  useEffect(() => {
    if (!done) return;
    const go = () => {
      // Written anywhere in the panel, a word must not lose the keyboard to the next row.
      const panel = root.current?.closest('[data-lines-panel]') ?? root.current;
      if (dictatingIn(panel) || writingIn(panel) || document.activeElement?.closest('[data-lines-field]')) {
        timer = setTimeout(go, HELD_MS);
        return;
      }
      const { rows: now, dealt: isDealt } = latest.current;
      setHand((hand) => {
        const to = nextWaiting(now, (id) => !isDealt(id), hand.current);
        return { current: to, moved: to ? hand.moved + 1 : hand.moved };
      });
    };
    let timer = setTimeout(go, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [done, root]);

  // --- cleaning up ---
  useEffect(() => {
    setEnded((all) => {
      let after = all;
      for (const [id, end] of Object.entries(all)) {
        const archived = sessions[id]?.archived === true;
        if (archived && !end.sure) after = { ...after, [id]: { ...end, sure: true } };
        else if (!archived && end.sure) {
          // Taken back on another device.
          after = { ...after };
          delete after[id];
        }
      }
      return after;
    });
  }, [sessions]);
  const complete = useCallback(
    (id: string) => {
      const state = useStore.getState();
      const at = state.sessionTabs.findIndex((t) => t.id === id);
      if (!send({ type: 'completeSession', sessionId: id })) return;
      setEnded((all) => ({ ...all, [id]: { tab: state.sessionTabs[at], at } }));
      put(id, { words: 'Completed' });
      if (at >= 0) state.closeSessionTab(id, { alone: isPhoneNow() });
    },
    [put],
  );
  const undo = useCallback(
    (id: string) => {
      if (!send({ type: 'unarchiveSession', sessionId: id })) return;
      const { tab, at } = ended[id] ?? {};
      if (tab) useStore.getState().reopenSessionTab(tab, at!);
      setEnded(({ [id]: _back, ...rest }) => rest);
    },
    [ended],
  );
  // One the installed app runs is that app's to change.
  const canMarkSeen = (id: string) => wants.has(id) && !dealt(id) && !!sessions[id] && !sessions[id].readOnly;
  const markSeen = (id: string) => {
    if (!canMarkSeen(id)) return;
    if (send({ type: 'markSeen', sessionId: id, at: sessionActivityAt(sessions[id]) })) put(id, { words: null, seen: true });
  };
  const markable = rows.filter((row) => canMarkSeen(row.id) && !isLinesSession(sessions[row.id]));

  const setCurrent = useCallback((id: string | null) => setHand((hand) => ({ ...hand, current: id })), []);

  useTranscripts([...(current ? [current] : []), ...rows.filter((row) => row.kind).map((row) => row.id)]);

  return {
    rows,
    dealt,
    told: (id) => toldAll[id]?.words ?? null,
    tell,
    current,
    moved,
    setCurrent,
    held: done && busy,
    complete,
    completed: (id) => !!ended[id],
    undo,
    canMarkSeen,
    markSeen,
    markAllSeen: markable.length ? () => markable.forEach((row) => markSeen(row.id)) : null,
  };
}

/**
 * Loads the end of each session's transcript, in the order given and one at a time: it
 * holds what is asked and what was last said, and many at once would hold up the turns
 * that are running on the same link.
 */
function useTranscripts(ids: readonly string[]): void {
  const loaded = useStore((s) => s.transcriptLoaded);
  const [late, setLate] = useState<ReadonlySet<string>>(() => new Set());
  const next = ids.find((id) => !loaded[id] && !late.has(id)) ?? null;
  const linked = useStore((s) => {
    const slice = next === null ? undefined : s.machines[s.sessionMachine[next] ?? s.primaryDeviceId ?? ''];
    return slice?.connectionStatus === 'connected';
  });
  useEffect(() => {
    if (!next || !linked || !send({ type: 'loadTranscript', sessionId: next, page: {} })) return;
    const timer = setTimeout(() => setLate((all) => new Set(all).add(next)), LOAD_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [next, linked]);
}

/** What came of a row whose session was dealt with, in words. `asked` is the request it was showing. */
export function verdictOf(
  session: SessionMeta,
  told: string | null,
  asked: PermissionRequestData | null,
  events: Parameters<typeof answerTo>[0],
): string {
  if (told) return told;
  if (session.archived) return session.completed ? 'Completed' : 'Archived';
  const answer = asked && answerTo(events, asked.requestId);
  if (answer) return answerWords(asked, answer);
  if (session.status === 'running') return 'Working again';
  return session.status === 'idle' || session.status === 'waiting-approval' ? 'Seen' : 'Dealt with';
}
