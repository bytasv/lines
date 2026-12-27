import { useEffect, useId, useRef, useState } from 'react';
import { ActionIcon, Box, Button, Group, Paper, Stack, Text, Textarea, Tooltip } from '@mantine/core';
import { IconMessagePlus, IconMessageQuestion, IconPencil, IconTrash } from '@tabler/icons-react';
import { normalizePlanComments, type PlanComment } from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import { readPlanComments, writePlanComments } from '../store';
import { DictateButton, DictationError, dictateSectionWidth } from './DictateButton';
import { Markdown } from './Markdown';

// ---------------------------------------------------------------------------
// Painting commented passages back onto the plan
//
// Registered with the CSS Custom Highlight API (styled in index.css), never by
// mutating the DOM: the plan body is React-rendered markdown that re-renders on
// mount and again on every live re-read of the plan file, so injected <mark>
// wrappers would be reconciled away — and mutating it from an observer would
// re-trigger the observer. A Highlight is a set of Ranges held outside the DOM,
// so a re-render costs a recomputation and nothing else.
// ---------------------------------------------------------------------------

/** The room the buttons over a selection take. */
const PICK_WIDTH_PX = 56;

const HIGHLIGHT_ALL = 'lines-plan-comment';
const HIGHLIGHT_ACTIVE = 'lines-plan-comment-active';

/**
 * Ranges by plan-body instance. The registry is global, so every plan on screen
 * contributes to one Highlight instead of overwriting another's.
 */
const planHighlights = new Map<string, { all: Range[]; active: Range[] }>();

function republishPlanHighlights() {
  // Firefox <140, Safari <17.2 and any non-browser test environment.
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const sets = [...planHighlights.values()];
  const all = sets.flatMap((s) => s.all);
  const active = sets.flatMap((s) => s.active);
  if (all.length) CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...all));
  else CSS.highlights.delete(HIGHLIGHT_ALL);
  if (active.length) CSS.highlights.set(HIGHLIGHT_ACTIVE, new Highlight(...active));
  else CSS.highlights.delete(HIGHLIGHT_ACTIVE);
}

/** Block-level ancestor of a text node, for deciding where a line break belongs. */
function blockOf(node: Text): Element | null {
  return node.parentElement?.closest('p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,td,th,figcaption') ?? null;
}

/**
 * The rendered text of `root`, whitespace-collapsed, alongside the (node, offset)
 * every surviving character came from — enough to turn a string match back into a
 * DOM Range.
 *
 * Collapsing is what makes a stored quote findable at all. `selection.toString()`
 * reports a line break between two block elements; the concatenated text nodes
 * have nothing between them. Normalizing both sides to single spaces (and
 * inserting one wherever a block boundary is crossed) puts them in the same shape.
 */
function flattenText(root: HTMLElement): { text: string; at: { node: Text; offset: number }[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  const at: { node: Text; offset: number }[] = [];
  // Leading whitespace has nothing to separate, so it starts suppressed.
  let pendingSpace = false;
  let started = false;
  let prevBlock: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    // The floating comment icon and its overlay are inside the wrapper too; their
    // text is chrome, not plan.
    if (node.parentElement?.closest('[data-plan-chrome]')) continue;
    const block = blockOf(node);
    if (started && block !== prevBlock) pendingSpace = true;
    prevBlock = block;
    const raw = node.nodeValue ?? '';
    for (let i = 0; i < raw.length; i++) {
      if (/\s/.test(raw[i])) {
        if (started) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        // Anchored to the character it precedes, so a Range never starts on a
        // separator that has no node of its own.
        text += ' ';
        at.push({ node, offset: i });
        pendingSpace = false;
      }
      text += raw[i];
      at.push({ node, offset: i });
      started = true;
    }
  }
  return { text, at };
}

/** The same collapse `flattenText` applies, for the stored quote. */
function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Locate each comment's quote in the rendered plan.
 *
 * Best-effort by design: the plan file is re-read from disk while the card is
 * open, so a passage the agent has since rewritten is simply not found and not
 * painted. The comment still rides in the list below and still reaches the model
 * — losing the highlight is the whole of the degradation.
 *
 * Occurrences are claimed left to right, so two comments on the same repeated
 * phrase land on different instances of it rather than stacking on the first.
 */
function locateQuotes(
  root: HTMLElement,
  comments: PlanComment[],
): Map<string, Range> {
  const found = new Map<string, Range>();
  if (comments.length === 0) return found;
  const { text, at } = flattenText(root);
  if (!text) return found;
  let claimedTo = 0;
  for (const c of comments) {
    const needle = collapseWhitespace(c.quote);
    if (!needle) continue;
    // Retry from the top: comments are stored in the order they were written,
    // which need not be the order the passages appear in.
    let start = text.indexOf(needle, claimedTo);
    if (start === -1) start = text.indexOf(needle);
    if (start === -1) continue;
    const end = start + needle.length - 1;
    const from = at[start];
    const to = at[end];
    if (!from || !to) continue;
    const range = document.createRange();
    try {
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset + 1);
    } catch {
      // A node detached between the walk and here (a re-render mid-loop). The
      // observer that scheduled this run will schedule another.
      continue;
    }
    found.set(c.id, range);
    claimedTo = end + 1;
  }
  return found;
}

/**
 * The plan body, with a select-to-comment affordance over it.
 *
 * All coordinates are wrapper-relative, never viewport: the plan sits inside a
 * scroller, so a viewport offset would slide off the passage it points at the
 * moment the user scrolls.
 */
export function CommentablePlan({
  sessionId,
  text,
  readOnly,
  onAdd,
  comments,
  activeId,
  onHover,
  onEditComment,
  onDeleteComment,
  scrollRequest,
  fz,
  onAsk,
}: {
  /** Whose machine transcribes a dictated note. */
  sessionId: string;
  text: string;
  /** A resolved card is a record, not a review — no affordance on it. */
  readOnly?: boolean;
  onAdd: (quote: string, note: string) => void;
  /** Painted onto the plan body wherever their quotes can still be found. */
  comments: PlanComment[];
  /** The comment to emphasize, whether its row or its passage is under the pointer. */
  activeId?: string | null;
  /** Reports the passage the pointer is over, so the matching row lights up too. */
  onHover?: (id: string | null) => void;
  /** Rewrite a note from the hover bubble; same handler the list row uses. */
  onEditComment?: (id: string, note: string) => void;
  onDeleteComment?: (id: string) => void;
  /**
   * Scroll this comment's passage into view. Sent only by a click on a comment
   * row, and only to the copy the user is looking at; the nonce lets a second
   * click on the same row scroll again.
   */
  scrollRequest?: { id: string; nonce: number } | null;
  fz?: string;
  /**
   * Ask the agent about the selected passage. Absent where asking is not
   * available (a guest without the right), which hides the action entirely.
   */
  onAsk?: (quote: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ quote: string; left: number; top: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  // Identifies this copy's contribution to the shared highlight registry.
  const instanceId = useId();
  /** Where each comment's quote currently sits, refreshed on every paint. */
  const locatedRef = useRef<Map<string, Range>>(new Map());
  /** The comment whose passage the pointer is over, with its anchor. */
  const [peek, setPeek] = useState<{ comment: PlanComment; left: number; top: number } | null>(null);
  /** The bubble has been switched from reading the note to rewriting it. */
  const [peekEditing, setPeekEditing] = useState(false);
  const [peekDraft, setPeekDraft] = useState('');
  /** Grace period before the bubble closes, so it can be moved onto. */
  const hideTimer = useRef<number | null>(null);
  // Read by the close timer, which captured `peekEditing` when it was scheduled —
  // an edit started *after* that would otherwise be closed out from under itself.
  const peekEditingRef = useRef(false);
  peekEditingRef.current = peekEditing;
  useEffect(() => () => cancelHide(), []);

  // One mic for whichever note is open — the new one or the bubble's rewrite;
  // the bubble never opens while a new note is being written. The transcript
  // only appends: saving stays the user's call.
  const canDictate = useCanOnSession(sessionId, 'prompt') && !readOnly;
  const dictation = useVoiceDictation(sessionId, (text) => {
    if (editing) setNote((prev) => appendTranscript(prev, text));
    else if (peekEditing) setPeekDraft((prev) => appendTranscript(prev, text));
  });
  // Closing the note (Save, Cancel, Esc) ends any recording for it.
  useEffect(() => {
    if (!editing && !peekEditing) dictation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, peekEditing]);
  const dictateSection = canDictate
    ? {
        rightSection: <DictateButton dictation={dictation} iconSize={14} size="sm" showTimer keepFocus />,
        rightSectionWidth: dictateSectionWidth(dictation, true),
        rightSectionPointerEvents: 'all' as const,
      }
    : {};

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const paint = () => {
      const found = locateQuotes(wrap, comments);
      const active = activeId ? found.get(activeId) : undefined;
      planHighlights.set(instanceId, {
        // The active one is painted by its own rule; leaving it in both would
        // stack two translucent fills on the same text.
        all: [...found.entries()].filter(([id]) => id !== activeId).map(([, r]) => r),
        active: active ? [active] : [],
      });
      republishPlanHighlights();
      // Kept for the pointer hit-test below. A Range is live, so the rects it
      // reports stay correct as the card scrolls or reflows.
      locatedRef.current = found;
    };
    paint();
    // The markdown re-renders after mount (lite -> full plugins) and again on
    // every live re-read of the plan file, replacing the nodes the Ranges point
    // at. Painting mutates no DOM, so watching for that cannot loop.
    const observer = new MutationObserver(paint);
    observer.observe(wrap, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      planHighlights.delete(instanceId);
      republishPlanHighlights();
    };
  }, [text, comments, activeId, instanceId]);

  // Declared after the paint effect so `locatedRef` is already fresh when both
  // run in the same commit. Hover never gets here — only a deliberate click on
  // a comment row does, so a passage near the bottom no longer drags the view.
  useEffect(() => {
    if (!scrollRequest) return;
    const range = locatedRef.current.get(scrollRequest.id);
    // 'nearest' is a no-op when the passage is already on screen, so clicking a
    // comment whose text is visible never jolts the view.
    range?.startContainer.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [scrollRequest]);

  // Deleting a comment from its list row never runs clearHover, so a bubble
  // left open on it (and, worse, `peekEditing`) would outlive the comment and
  // block every later selection.
  useEffect(() => {
    if (peek && !comments.some((c) => c.id === peek.comment.id)) clearHover();
  }, [comments]);

  const close = () => {
    setEditing(false);
    setPending(null);
    setNote('');
  };

  const captureSelection = () => {
    // While the overlay is open the selection is stale by definition — clicking
    // into the textarea collapses it — so nothing may clear the anchor it is
    // positioned against.
    // peekEditing included: dragging a selection while a note is open would
    // otherwise throw the half-written note away to make room for a new one.
    if (readOnly || editing || peekEditing) return;
    const wrap = wrapRef.current;
    const sel = window.getSelection();
    if (!wrap || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPending(null);
      return;
    }
    const range = sel.getRangeAt(0);
    // Another copy of the plan, or something else on the page entirely.
    if (!wrap.contains(range.commonAncestorContainer)) {
      setPending(null);
      return;
    }
    const quote = sel.toString().trim();
    if (!quote) {
      setPending(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    // A selection that started on an existing highlight would otherwise leave its
    // bubble sitting under the comment icon.
    clearHover();
    setPending({
      quote,
      // Kept clear of the right edge, where a phone has no margin for the buttons.
      left: Math.max(0, Math.min(rect.right - wrapRect.left, wrapRect.width - PICK_WIDTH_PX)),
      top: rect.bottom - wrapRect.top,
    });
  };
  // The document listener below is registered once; it reads the latest
  // closure (readOnly, editing, peekEditing) through this ref.
  const captureRef = useRef(captureSelection);
  captureRef.current = captureSelection;

  // Listened for on the document, not the wrapper: a drag that overshoots the
  // text and is released in the card's padding, below the last line or off the
  // card entirely never reaches a wrapper handler, leaving a selection with no
  // icon. The read waits a frame because a click inside an existing selection
  // collapses it only after mouseup handlers run. Selections outside this copy
  // are filtered by the `contains` check in captureSelection.
  useEffect(() => {
    let frame: number | null = null;
    const onUp = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        captureRef.current();
      });
    };
    document.addEventListener('mouseup', onUp);
    // Keyboard selection (shift+arrows) never fires a mouseup.
    document.addEventListener('keyup', onUp);
    // A finger selects with the system's handles, and neither event comes of that. Read
    // once the handles rest: a tap on a button here may collapse the selection first.
    const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const onSelection = () => {
      clearTimeout(rest);
      rest = setTimeout(() => captureRef.current(), 300);
    };
    if (coarse) document.addEventListener('selectionchange', onSelection);
    return () => {
      clearTimeout(rest);
      document.removeEventListener('selectionchange', onSelection);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keyup', onUp);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);

  /**
   * Which commented passage is under the pointer, resolved geometrically.
   *
   * A CSS Highlight is not an element — it has no box and receives no events — so
   * hovering it has to be hit-tested against the Ranges' client rects. Same
   * approach MentionInput uses for its pill mirror, and one rect per wrapped line
   * for the same reason.
   */
  const trackHover = (e: React.MouseEvent) => {
    const wrap = wrapRef.current;
    // Mid-selection or mid-write, a bubble under the cursor is in the way. And
    // while a note is being rewritten, drifting over a *different* passage must
    // not swap the bubble out and discard it.
    if (!wrap || editing || pending || peekEditing) return;
    // The pointer is on the bubble itself, which sits over the very passage that
    // opened it. Hit-testing here would miss and close the thing being reached for.
    if ((e.target as Element | null)?.closest?.('[data-plan-peek]')) return;
    const { clientX, clientY } = e;
    const wrapRect = wrap.getBoundingClientRect();
    for (const [id, range] of locatedRef.current) {
      for (const rect of range.getClientRects()) {
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const comment = comments.find((c) => c.id === id);
          if (!comment) continue;
          cancelHide();
          const left = rect.left - wrapRect.left;
          const top = rect.bottom - wrapRect.top;
          setPeek((p) =>
            p && p.comment.id === id && p.left === left && p.top === top
              ? p
              : { comment, left, top },
          );
          onHover?.(id);
          return;
        }
      }
    }
    scheduleHide();
  };

  const cancelHide = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  /**
   * Close the bubble, but not instantly.
   *
   * Reaching the bubble means crossing the few pixels of uncommented text between
   * the passage and it — a hit-test miss that, closed eagerly, would snatch the
   * bubble away every time somebody tried to press one of its buttons.
   */
  const scheduleHide = () => {
    // An open editor is dismissed by Save, Cancel or Esc, never by the pointer
    // wandering off the half-written note.
    if (peekEditing) return;
    if (hideTimer.current !== null) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      if (peekEditingRef.current) return;
      setPeek(null);
      onHover?.(null);
    }, 220);
  };

  const clearHover = () => {
    cancelHide();
    setPeek(null);
    setPeekEditing(false);
    onHover?.(null);
  };

  const savePeek = () => {
    const body = peekDraft.trim();
    if (!peek || !body) return;
    onEditComment?.(peek.comment.id, body);
    setPeekEditing(false);
    // The note in `peek` is a snapshot taken when the bubble opened; the next
    // paint re-reads it from the updated list.
    setPeek((p) => (p ? { ...p, comment: { ...p.comment, note: body } } : p));
  };

  const save = () => {
    const body = note.trim();
    if (!pending || !body) return;
    onAdd(pending.quote, body);
    // The passage has been captured — leaving it highlighted would suggest a
    // second comment is being written against it.
    window.getSelection()?.removeAllRanges();
    close();
  };

  return (
    <Box
      ref={wrapRef}
      style={{ position: 'relative' }}
      fz={fz}
      onMouseMove={trackHover}
      onMouseLeave={scheduleHide}
    >
      <Markdown text={text} />
      {peek && (
        <Paper
          withBorder
          shadow="md"
          radius="sm"
          p={8}
          data-plan-chrome
          data-plan-peek
          onMouseEnter={cancelHide}
          onMouseLeave={scheduleHide}
          style={{
            position: 'absolute',
            left: peek.left,
            // Butted right up against the passage: every pixel of gap is a place
            // the pointer can land and start the close timer.
            top: peek.top + 2,
            zIndex: 5,
            width: peekEditing ? 300 : undefined,
            maxWidth: 320,
          }}
        >
          <Group gap={6} wrap="nowrap" mb={2} justify="space-between">
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <IconMessagePlus size={12} color="var(--mantine-color-orange-6)" />
              <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                Your comment
              </Text>
            </Group>
            {!peekEditing && (
              <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Edit comment"
                  onClick={() => {
                    cancelHide();
                    setPeekDraft(peek.comment.note);
                    setPeekEditing(true);
                  }}
                >
                  <IconPencil size={12} />
                </ActionIcon>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Delete comment"
                  onClick={() => {
                    onDeleteComment?.(peek.comment.id);
                    // Its passage is about to stop being highlighted, so the
                    // bubble anchored to it has nothing left to point at.
                    clearHover();
                  }}
                >
                  <IconTrash size={12} />
                </ActionIcon>
              </Group>
            )}
          </Group>
          {peekEditing ? (
            <>
              <Textarea
                autosize
                minRows={2}
                maxRows={6}
                size="xs"
                autoFocus
                value={peekDraft}
                onChange={(e) => setPeekDraft(e.currentTarget.value)}
                {...dictateSection}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setPeekEditing(false);
                  }
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    savePeek();
                  }
                }}
              />
              <DictationError dictation={dictation} />
              <Group gap="xs" justify="flex-end" mt={6}>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => setPeekEditing(false)}
                >
                  Cancel
                </Button>
                <Button size="compact-xs" disabled={!peekDraft.trim()} onClick={savePeek}>
                  Save
                </Button>
              </Group>
            </>
          ) : (
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {peek.comment.note}
            </Text>
          )}
        </Paper>
      )}
      {pending && !editing && (
        <Group
          gap={4}
          wrap="nowrap"
          data-plan-chrome
          style={{ position: 'absolute', left: pending.left, top: pending.top + 4, zIndex: 3 }}
        >
          <Tooltip label="Comment on this passage">
            <ActionIcon
              size="sm"
              variant="filled"
              // The click must not collapse the selection before we have read it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setEditing(true)}
              aria-label="Comment on this passage"
            >
              <IconMessagePlus size={14} />
            </ActionIcon>
          </Tooltip>
          {onAsk && (
            <Tooltip label="Ask about this">
              <ActionIcon
                size="sm"
                variant="filled"
                color="violet"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onAsk(pending.quote);
                  window.getSelection()?.removeAllRanges();
                  close();
                }}
                aria-label="Ask about this passage"
              >
                <IconMessageQuestion size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}
      {pending && editing && (
        <Paper
          withBorder
          shadow="md"
          radius="sm"
          p={8}
          data-plan-chrome
          style={{
            position: 'absolute',
            // Pulled back from the anchor so a selection ending at the right
            // edge does not push the overlay outside the card.
            left: Math.max(0, pending.left - 240),
            top: pending.top + 4,
            zIndex: 4,
            width: 280,
          }}
        >
          <Text size="10px" c="dimmed" lineClamp={2}>
            “{pending.quote}”
          </Text>
          <Textarea
            autosize
            minRows={2}
            maxRows={6}
            size="xs"
            mt={4}
            data-autofocus
            autoFocus
            placeholder="What should change here?"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            {...dictateSection}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                save();
              }
            }}
          />
          <DictationError dictation={dictation} />
          <Group gap="xs" justify="flex-end" mt={6}>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={close}>
              Cancel
            </Button>
            <Button size="compact-xs" disabled={!note.trim()} onClick={save}>
              Save
            </Button>
          </Group>
        </Paper>
      )}
    </Box>
  );
}

/** The comments being written on one plan, kept in this browser until they are sent. */
export function usePlanComments(sessionId: string, requestId: string, live: boolean) {
  const [comments, setComments] = useState<PlanComment[]>(() => (live ? readPlanComments(sessionId, requestId) : []));
  useEffect(() => {
    // An answered plan's draft goes, rather than keeping comments no button can send any more.
    writePlanComments(sessionId, requestId, live ? comments : []);
  }, [comments, live, sessionId, requestId]);
  return {
    comments,
    clear: () => setComments([]),
    add: (quote: string, note: string) =>
      // The same gate the server runs, so the cap and the truncation the model
      // will see are the ones the user sees here.
      setComments((prev) => normalizePlanComments([...prev, { id: crypto.randomUUID(), quote, note }])),
    remove: (id: string) => setComments((prev) => prev.filter((c) => c.id !== id)),
    /**
     * Rewrite one comment's note in place.
     *
     * The quote is deliberately not editable: it is the anchor the highlight is
     * located by, and it is the record of what the user actually selected. To
     * comment on different text, select that text.
     */
    update: (id: string, note: string) =>
      setComments((prev) => normalizePlanComments(prev.map((c) => (c.id === id ? { ...c, note } : c)))),
  };
}

/** The comments under the plan they are on. Pointing at one shows its passage; a click scrolls there. */
export function PlanCommentList({
  sessionId,
  comments,
  activeId,
  onActive,
  onEditing,
  onUpdate,
  onRemove,
  onReveal,
}: {
  sessionId: string;
  comments: PlanComment[];
  /** The comment whose passage is emphasized in the plan. */
  activeId: string | null;
  onActive: (id: string | null) => void;
  /** The comment being rewritten: with the caret in its box the pointer is elsewhere, and its passage stays emphasized. */
  onEditing: (id: string | null) => void;
  onUpdate: (id: string, note: string) => void;
  onRemove: (id: string) => void;
  /** Scroll this comment's passage into view. */
  onReveal: (id: string) => void;
}) {
  // The comment row currently open for rewriting, and the text in its box.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  // The list's own mic: it appends to the row being rewritten.
  const canDictate = useCanOnSession(sessionId, 'prompt');
  const editDictation = useVoiceDictation(sessionId, (text) => setEditDraft((prev) => appendTranscript(prev, text)));
  // Save, Cancel, Esc or opening another row ends the recording for this one.
  useEffect(() => {
    editDictation.cancel();
    onEditing(editingId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  const startEdit = (c: PlanComment) => {
    setEditingId(c.id);
    setEditDraft(c.note);
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft('');
  };
  const saveEdit = (id: string) => {
    const body = editDraft.trim();
    // Matches the create overlay: an empty note is not a comment, so Save is
    // disabled rather than silently deleting the row out from under the user.
    if (!body) return;
    onUpdate(id, body);
    cancelEdit();
  };

  if (!comments.length) return null;
  return (
    <Box mt="sm">
      <Text size="xs" fw={600} c="dimmed" mb={4}>
        {comments.length} comment{comments.length === 1 ? '' : 's'}
      </Text>
      <Stack gap={6}>
        {comments.map((c) => (
          <Group
            key={c.id}
            gap="xs"
            wrap="nowrap"
            align="flex-start"
            // Touch has no hover precursor, so the comment↔passage pairing was
            // unreachable with a finger: a pointer press (and a keyboard focus)
            // does what a mouse-over does.
            onMouseEnter={() => onActive(c.id)}
            onPointerDown={() => onActive(c.id)}
            onFocusCapture={() => onActive(c.id)}
            onMouseLeave={() => onActive(null)}
            onClick={(e) => {
              // Placing the caret while rewriting the note must not re-scroll.
              // Nor may dictating into it.
              if ((e.target as Element | null)?.closest?.('textarea, [data-dictate]')) return;
              onReveal(c.id);
            }}
          >
            <Box
              style={{
                minWidth: 0,
                flex: 1,
                paddingLeft: 8,
                // Matches ::highlight(lines-plan-comment-active) in index.css, so
                // the row and the passage it points at read as one thing.
                borderLeft: `2px solid ${
                  activeId === c.id
                    ? 'var(--mantine-color-orange-5)'
                    : 'var(--mantine-color-default-border)'
                }`,
              }}
            >
              {c.quote && (
                <Text size="10px" c="dimmed" lineClamp={1}>
                  “{c.quote}”
                </Text>
              )}
              {editingId === c.id ? (
                <>
                  <Textarea
                    autosize
                    minRows={2}
                    maxRows={6}
                    size="xs"
                    mt={2}
                    autoFocus
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.currentTarget.value)}
                    {...(canDictate
                      ? {
                          rightSection: (
                            <DictateButton dictation={editDictation} iconSize={14} size="sm" showTimer keepFocus />
                          ),
                          rightSectionWidth: dictateSectionWidth(editDictation, true),
                          rightSectionPointerEvents: 'all' as const,
                        }
                      : {})}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEdit();
                      }
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        saveEdit(c.id);
                      }
                    }}
                  />
                  <DictationError dictation={editDictation} />
                  <Group gap="xs" justify="flex-end" mt={4}>
                    <Button size="compact-xs" variant="subtle" color="gray" onClick={cancelEdit}>
                      Cancel
                    </Button>
                    <Button
                      size="compact-xs"
                      disabled={!editDraft.trim()}
                      onClick={() => saveEdit(c.id)}
                    >
                      Save
                    </Button>
                  </Group>
                </>
              ) : (
                <Text
                  size="xs"
                  style={{ whiteSpace: 'pre-wrap', cursor: 'text' }}
                  // The text itself is the target most people reach for; the
                  // pencil is there for the ones who look for a control.
                  onClick={() => startEdit(c)}
                >
                  {c.note}
                </Text>
              )}
            </Box>
            {editingId !== c.id && (
              <>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => startEdit(c)}
                  aria-label="Edit comment"
                >
                  <IconPencil size={12} />
                </ActionIcon>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => onRemove(c.id)}
                  aria-label="Delete comment"
                >
                  <IconTrash size={12} />
                </ActionIcon>
              </>
            )}
          </Group>
        ))}
      </Stack>
    </Box>
  );
}
