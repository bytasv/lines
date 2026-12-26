import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { PermissionRequestData, SessionMeta, SessionTabRef } from '@lines/shared';
import { inboxOf, linesOnScreen, sessionOnScreen, useStore } from '../store';
import { send } from '../ws';
import { isTyping } from './askKeys';
import { answerTo, answerWords, inboxCount, keepRows, nextWaiting, type InboxCount, type InboxEntry } from './inbox';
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
  /** The row goes at once, rather than staying to say what came of it. */
  hidden?: boolean;
  /** The session no longer wants what it wanted: if it wants something now, that is new. */
  landed?: boolean;
}

export interface OpenInbox {
  /** In the order they came: nothing moves while the inbox is open. */
  rows: InboxEntry[];
  /** The row whose session was dealt with, here or on another device. */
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
  /** Takes what has finished off the list, unread or not. */
  markSeen: () => void;
}

/** The rows of an inbox for as long as it is open, and what is done in it. `root` is the element it is drawn in. */
export function useInbox(root: React.RefObject<HTMLElement | null>): OpenInbox {
  const all = useInboxEntries();
  const sessions = useStore((s) => s.sessions);
  const [{ current, moved }, setHand] = useState<{ current: string | null; moved: number }>(() => ({
    current: nextWaiting(all, () => true, null) ?? all[0]?.id ?? null,
    moved: 0,
  }));
  const [toldAll, setToldAll] = useState<Record<string, Told>>({});

  // Kept while rendering, not in an effect after it: a row must not go and come back.
  const [kept, setKept] = useState(all);
  // Nor may the one being written in go to the other section: that would mount it anew, without the recording.
  // Its own field only: the one for Lines stands in the same panel on a phone.
  const inHand = current === null ? null : (root.current?.querySelector(`[data-session="${CSS.escape(current)}"]`) ?? null);
  const busy = dictatingIn(inHand) || writingIn(inHand);
  const entries = useMemo(() => {
    const row = busy ? kept.find((r) => r.id === current) : undefined;
    return row ? all.filter((e) => e.id !== row.id || e.needsYou === row.needsYou) : all;
  }, [all, busy, kept, current]);
  const live = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const next = keepRows(kept, entries);
  if (next.length !== kept.length || next.some((row, i) => row !== kept[i])) setKept(next);
  const rows = useMemo(
    () => kept.filter((row) => sessions[row.id] && !toldAll[row.id]?.hidden),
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
  const dealt = (id: string) => !live.has(id) || (!!toldAll[id] && !toldAll[id].landed);

  // --- the row in hand ---
  const latest = useRef({ rows, dealt });
  latest.current = { rows, dealt };
  const over = current !== null && dealt(current);
  useEffect(() => {
    if (!over) return;
    const go = () => {
      // Written anywhere in the panel, a word must not lose the keyboard to the next row.
      const panel = root.current?.closest('[data-lines-panel]') ?? root.current;
      if (dictatingIn(panel) || writingIn(panel) || document.activeElement?.closest('[data-lines-field]')) {
        timer = setTimeout(go, HELD_MS);
        return;
      }
      const { rows: now, dealt: done } = latest.current;
      setHand((hand) => {
        const to = nextWaiting(now, (id) => !done(id), hand.current);
        return { current: to, moved: to ? hand.moved + 1 : hand.moved };
      });
    };
    let timer = setTimeout(go, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [over, root]);

  // --- cleaning up ---
  /** Completed here, with the tab it had and where, to take it back. `sure` once the session says so too. */
  const [ended, setEnded] = useState<Record<string, { tab?: SessionTabRef; at: number; sure?: boolean }>>({});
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
  const markSeen = () => {
    for (const row of rows) {
      if (row.needsYou || dealt(row.id)) continue;
      if (send({ type: 'ackSession', sessionId: row.id })) put(row.id, { words: null, hidden: true });
    }
  };

  const setCurrent = useCallback((id: string | null) => setHand((hand) => ({ ...hand, current: id })), []);

  useTranscripts([...(current ? [current] : []), ...rows.map((row) => row.id)]);

  return {
    rows,
    dealt,
    told: (id) => toldAll[id]?.words ?? null,
    tell,
    current,
    moved,
    setCurrent,
    held: over && busy,
    complete,
    completed: (id) => !!ended[id],
    undo,
    markSeen,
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
