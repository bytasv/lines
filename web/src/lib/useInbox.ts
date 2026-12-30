import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { isLinesSession, type PermissionRequestData, type SessionMeta, type SessionTabRef } from '@lines/shared';
import { inboxOf, linesOnScreen, sessionOnScreen, useStore } from '../store';
import { send } from '../ws';
import { isTyping } from './askKeys';
import { sessionActivityAt } from './format';
import {
  answerTo,
  answerWords,
  fitsFilter,
  hiddenSessions,
  inboxCount,
  inboxRows,
  isQuiet,
  keepRows,
  type InboxCount,
  type InboxEntry,
  type InboxFilter,
} from './inbox';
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

// --- folded sections -----------------------------------------------------------

export type InboxSection = 'open' | 'rest';
const FOLDED_KEY = 'lines.inboxFolded';

function loadFolded(): InboxSection[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((s): s is InboxSection => s === 'open' || s === 'rest') : [];
  } catch {
    return [];
  }
}

const useFolded = create<{ folded: InboxSection[] }>(() => ({ folded: loadFolded() }));

/** Whether a section shows only its title. Remembered on this device. */
export function useInboxFold(section: InboxSection): [boolean, () => void] {
  const folded = useFolded((s) => s.folded.includes(section));
  const toggle = useCallback(() => {
    const { folded: now } = useFolded.getState();
    const next = now.includes(section) ? now.filter((s) => s !== section) : [...now, section];
    useFolded.setState({ folded: next });
    localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
  }, [section]);
  return [folded, toggle];
}

// --- an inbox while it is open -------------------------------------------------

/** How long a row that was dealt with is still the one in hand: an agent's next request finds it open. */
const PAUSE_MS = 700;
/** How often letting go of it is tried again, while somebody writes in it. */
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
  /** The row that is open: only ever one the user opened, now or the last time the inbox was up. */
  current: string | null;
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
  /** Which sessions are listed. Back to the visible ones each time the inbox opens. */
  filter: InboxFilter;
  setFilter: (filter: InboxFilter) => void;
  /** On a machine somebody shared with the user: theirs to answer and to keep in order. */
  isTheirs: (id: string) => boolean;
  /** How many are hidden from the inbox. */
  hiddenCount: number;
  isHidden: (id: string) => boolean;
  /** Whether a row can be taken out of the inbox, or put back. */
  canHide: (id: string) => boolean;
  /** Takes the session out of the inbox and its count, on every device, until it is put back. */
  hide: (id: string, hidden: boolean) => void;
}

/** Where the user left the inbox, for the next time it opens. */
const left: { current: string | null; scroll: number } = { current: null, scroll: 0 };

/** Keeps where a list of the inbox is scrolled to, from one opening to the next. `shown`: it is on screen, unfiltered. */
export function useKeptScroll(list: React.RefObject<HTMLElement | null>, shown: boolean): void {
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !shown) return;
    el.scrollTop = left.scroll;
    const keep = () => {
      // Out of sight it says 0, which is not where it was left.
      if (el.clientHeight) left.scroll = el.scrollTop;
    };
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
  }, [list, shown]);
}

/** The section a row is in, and whether it waits on the user: a change of either is news about it. */
const sameNews = (a: InboxEntry, b: InboxEntry) => a.open === b.open && a.needsYou === b.needsYou;

/** The rows of an inbox for as long as it is open, and what is done in it. `root` is the element it is drawn in. */
export function useInbox(root: React.RefObject<HTMLElement | null>): OpenInbox {
  const wanting = useInboxEntries();
  const sessions = useStore((s) => s.sessions);
  const tabs = useStore((s) => s.sessionTabs);
  const [filter, setFilter] = useState<InboxFilter>('visible');
  const all = useMemo(() => inboxRows({ entries: wanting, sessions, tabs, filter }), [wanting, sessions, tabs, filter]);
  const [current, setCurrent] = useState(() => (all.some((row) => row.id === left.current) ? left.current : null));
  const [toldAll, setToldAll] = useState<Record<string, Told>>({});
  /** Completed here, with the tab it had and where, to take it back. `sure` once the session says so too. */
  const [ended, setEnded] = useState<Record<string, { tab?: SessionTabRef; at: number; sure?: boolean }>>({});

  // Kept while rendering, not in an effect after it: a row must not go and come back.
  const [{ rows: kept, by }, setKept] = useState({ rows: all, by: filter });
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
  // Another filter is another list, in an order of its own.
  const next =
    by !== filter
      ? all
      : keepRows(
          kept.filter((row) => fitsFilter(sessions[row.id], filter)),
          entries,
          {
            quiet: (id) => !!sessions[id] && (!!sessions[id].inboxHidden || isQuiet(sessions[id])),
            pinned: (id) => !!ended[id] || (busy && id === current),
          },
        );
  if (by !== filter || next.length !== kept.length || next.some((row, i) => row !== kept[i])) setKept({ rows: next, by: filter });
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
  const done = current !== null && (dealt(current) || !rows.some((row) => row.id === current));
  useEffect(() => {
    left.current = done ? null : current;
  }, [done, current]);
  // Let go of, so that it does not open again by itself. No other opens in its place.
  useEffect(() => {
    if (!done) return;
    const go = () => {
      const row = current === null ? null : (root.current?.querySelector(`[data-session="${CSS.escape(current)}"]`) ?? null);
      if (dictatingIn(row) || writingIn(row)) timer = setTimeout(go, HELD_MS);
      else setCurrent(null);
    };
    let timer = setTimeout(go, PAUSE_MS);
    return () => clearTimeout(timer);
  }, [done, current, root]);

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
  /** Put aside, a row does not stay open. */
  const fold = (id: string) => setCurrent((now) => (now === id ? null : now));
  const canMarkSeen = (id: string) => wants.has(id) && !dealt(id) && !!sessions[id];
  const markSeen = (id: string) => {
    if (!canMarkSeen(id)) return;
    if (!send({ type: 'markSeen', sessionId: id, at: sessionActivityAt(sessions[id]) })) return;
    put(id, { words: null, seen: true });
    fold(id);
  };
  const isTheirs = (id: string) => {
    const { machines, sessionMachine, primaryDeviceId } = useStore.getState();
    return !!machines[sessionMachine[id] ?? primaryDeviceId ?? '']?.view.access;
  };
  // Lines is no session to put away.
  const canHide = (id: string) => {
    const session = sessions[id];
    return !!session && !isLinesSession(session) && !isTheirs(id);
  };
  const pick = (id: string | null) => {
    // Dealt with, it said what came of it: opened again, it is what its session is now.
    if (id && dealt(id)) {
      setKept((now) => ({ ...now, rows: now.rows.map((row) => all.find((e) => e.id === row.id && row.id === id) ?? row) }));
      setToldAll(({ [id]: _said, ...rest }) => rest);
    }
    setCurrent(id);
  };
  const markable = rows.filter((row) => canMarkSeen(row.id) && !isLinesSession(sessions[row.id]));

  useTranscripts([...(current ? [current] : []), ...rows.filter((row) => row.kind).map((row) => row.id)]);

  return {
    rows,
    dealt,
    told: (id) => toldAll[id]?.words ?? null,
    tell,
    current,
    setCurrent: pick,
    held: done && busy,
    filter,
    setFilter,
    hiddenCount: useMemo(() => hiddenSessions(sessions).length, [sessions]),
    isHidden: (id) => !!sessions[id]?.inboxHidden,
    canHide,
    isTheirs,
    hide: (id, hidden) => {
      if (send({ type: 'setInboxHidden', sessionId: id, hidden })) fold(id);
    },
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
