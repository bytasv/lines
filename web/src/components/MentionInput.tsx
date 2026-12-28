import { useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Box, Group, Paper, Popover, Text, Textarea } from '@mantine/core';
import {
  diffEdit,
  findMentionToken,
  mentionKindMeta,
  remapRanges,
  snapCaretOut,
  type MentionCandidate,
  type MentionRange,
  type MentionValue,
} from '../lib/mentions';
import { MentionDropdown, useMentionSearch, type NamedCandidate } from './MentionAutocomplete';
import { useShimmerDelay } from './ShimmerText';

/**
 * Text metrics the mirror must match for pill boxes to land under their glyphs.
 * Copied from the live textarea (theme/zoom/font changes included) rather than
 * hardcoded.
 */
const MIRROR_STYLES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'letter-spacing',
  'line-height',
  'word-spacing',
  'text-indent',
  'tab-size',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
];

/** Low-alpha kind color; used as both fill and spread shadow (fake padding, zero layout cost). */
function pillColor(kind: string): string {
  return mentionKindMeta[kind]?.tint ?? `var(--mantine-color-${mentionKindMeta[kind]?.color ?? 'gray'}-light)`;
}

/**
 * Splice `inserted` into the prompt over `[at, at + removed)`, shifting every pill
 * after the edit (and dissolving one it cuts through, as typing would). `added`
 * are pills the insertion itself creates. Returns where the caret belongs.
 */
export function insertAtCaret(
  value: MentionValue,
  at: number,
  removed: number,
  inserted: string,
  added: MentionRange[] = [],
): { value: MentionValue; caret: number } {
  const shifted = remapRanges(value.ranges, at, removed, inserted.length);
  return {
    value: {
      text: value.text.slice(0, at) + inserted + value.text.slice(at + removed),
      ranges: added.length ? [...shifted, ...added].sort((a, b) => a.start - b.start) : shifted,
    },
    caret: at + inserted.length,
  };
}

/**
 * A dictated transcript spliced over `[start, end)`, padded with a space on
 * either side where it would otherwise run into a word. Null when there are no
 * words to insert.
 */
export function spliceTranscript(
  value: MentionValue,
  start: number,
  end: number,
  raw: string,
): { value: MentionValue; caret: number } | null {
  const words = raw.trim();
  if (!words) return null;
  const { lead, trail } = transcriptPadding(value.text, start, end);
  return insertAtCaret(value, start, end - start, lead + words + trail);
}

/** The spaces a transcript spliced over `[start, end)` needs so it does not run
 *  into the words either side. */
function transcriptPadding(text: string, start: number, end: number): { lead: string; trail: string } {
  return {
    lead: start > 0 && !/\s/.test(text.charAt(start - 1)) ? ' ' : '',
    trail: end < text.length && !/\s/.test(text.charAt(end)) ? ' ' : '',
  };
}

/** What a placeholder word is made of in the prompt: blank in the textarea,
 *  painted as waves by the mirror, and never a line break inside a word. */
const PLACEHOLDER_CHAR = '\u00a0';
/** Placeholder characters per bar of a placeholder word (the mask stretches,
 *  so a word's character count need not be a whole multiple of its bars). */
const PLACEHOLDER_CHARS_PER_BAR = 1.5;

/**
 * One placeholder word's waves: a rounded line per height (0..1 of the line's
 * full height), as a mask stretched over the word's box. The fill underneath is
 * the app's loading shimmer (`.lines-shimmer-fill`, on {@link WaveWord}), so the
 * waves read as being converted rather than stuck. A line takes 40% of its
 * slot; `rx`/`ry` differ because the mask is stretched more across than down,
 * which keeps the caps round.
 *
 * The box is the font's content area, which sits higher than the text looks:
 * centred on it, the waves rode about 2px above the letters. Nudged down by
 * 0.13em they centre on the capitals, the tallest reaching as far above the cap
 * height as below the baseline. Relative positioning moves only the paint.
 */
function waveStyle(heights: number[]): CSSProperties {
  const bars = heights
    .map((height, i) => {
      const h = Math.min(1, Math.max(0, height)) * 10;
      return `<rect x='${i * 2 + 0.6}' y='${(10 - h) / 2}' width='0.8' height='${h}' rx='0.4' ry='0.7'/>`;
    })
    .join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${heights.length * 2} 10' preserveAspectRatio='none'>${bars}</svg>`;
  const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / 100% 100% no-repeat`;
  return { position: 'relative', top: '0.13em', mask, WebkitMask: mask };
}

/** A placeholder word in the mirror: its waves, shimmering in step with every
 *  other shimmer on screen. A component so the phase is taken once, at mount. */
function WaveWord({ heights, text }: { heights: number[]; text: string }) {
  const delay = useShimmerDelay();
  return (
    <span className="lines-shimmer-fill" style={{ ...waveStyle(heights), animationDelay: delay }}>
      {text}
    </span>
  );
}

const NO_RESULTS: NamedCandidate[] = [];

/** What a parent may do to the prompt from outside — voice input, for one. */
export interface MentionInputHandle {
  /** Insert plain text at the caret (over the selection, if any), spaced from its neighbours.
   *  Returns the prompt after the insertion, or null when there was nothing to insert. */
  insertText: (text: string) => MentionValue | null;
  /**
   * Live dictation: remember the prompt as it is and where text will go (the
   * caret, over any selection). No-op while one is already active.
   */
  beginLive: () => void;
  /** Show `text` at the remembered place, in place of the last live text,
   *  followed by one placeholder word per entry of `pending` (the bar heights,
   *  0..1, of a burst of speech not yet transcribed), drawn as waves, spaces
   *  between. */
  showLive: (text: string, pending?: number[][]) => void;
  /**
   * End live dictation. With text, splice it in at the remembered place and
   * return the prompt; with null, put the prompt back as it was. Without an
   * active one, `text` is inserted as {@link insertText} would.
   */
  endLive: (text: string | null) => MentionValue | null;
  /** The prompt and place `beginLive` captured, or null when none is active. */
  liveAnchor: () => LiveAnchor | null;
}

/** What `@` offers in place of features and files, or `beside` them, for a prompt that names things of its own. */
export interface MentionSource {
  find: (query: string) => NamedCandidate[];
  /** One was picked, and is about to be in the text. */
  onPick?: (candidate: MentionCandidate) => void;
  /** Its picture: small in the menu, `large` over its pill. */
  picture?: (candidate: MentionCandidate, large?: boolean) => ReactNode;
  /** Beside features and files: what is attached before them, the rest after. */
  beside?: boolean;
  /** Opens all there is to choose from. `done` puts what was chosen in the @'s place. */
  browse?: (done: (candidates: MentionCandidate[]) => void) => void;
}
const NO_ROOTS: string[] = [];

/** Where live dictation writes: the prompt before it started and the span it replaces. */
export interface LiveAnchor {
  value: MentionValue;
  start: number;
  end: number;
}

/**
 * Prompt textarea with inline `@mention` pills.
 *
 * The pills are painted by a mirror `<div>` behind a plain transparent-background
 * textarea: the mirror re-renders the same text with mention substrings wrapped in
 * tinted spans, all glyphs transparent, so text pixels come from the textarea and
 * pill pixels from the mirror. No contenteditable, no rich-text dependency —
 * selection, autosize, IME and undo stay native.
 */
export function MentionInput({
  value,
  onChange,
  onSubmit,
  cwd = '',
  roots = NO_ROOTS,
  source,
  placeholder,
  ariaLabel,
  textareaRef,
  minRows = 2,
  maxRows = 10,
  onFocusChange,
  onPasteFiles,
  handleRef,
  readOnly = false,
}: {
  value: MentionValue;
  onChange: (next: MentionValue) => void;
  /** `queue`: Alt/Opt+Enter, "hold until the running turn settles" instead of steering into it. Without it Enter is a new line. */
  onSubmit?: (opts?: { queue?: boolean }) => void;
  cwd?: string;
  /** Every root the session's project spans, primary first — what `@` searches. */
  roots?: string[];
  source?: MentionSource;
  placeholder: string;
  ariaLabel?: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Empty height, in lines. One on a phone, where the composer competes with
   *  the transcript for a screen that is mostly keyboard once focused. */
  minRows?: number;
  maxRows?: number;
  /**
   * Composer focus, for presence — a focused peer is probably typing, which is
   * the one presence signal worth showing beyond "who is here". Optional so
   * callers that do not care are unchanged.
   */
  onFocusChange?: (focused: boolean) => void;
  onPasteFiles: (files: File[]) => void;
  handleRef?: RefObject<MentionInputHandle | null>;
  /** Shown but not editable — while dictation writes into the prompt. */
  readOnly?: boolean;
}) {
  const { text, ranges } = value;
  // The token the caret sits in, the highlighted row, and a "dismissed" token
  // start so Escape keeps the popover shut until the caret leaves that token.
  const [token, setToken] = useState<{ start: number; query: string } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  // The pill the pointer is over, with its box offsets inside the wrapper.
  const [hovered, setHovered] = useState<{ index: number; left: number; bottom: number } | null>(
    null,
  );
  const mirrorRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  /** Caret before the current key/click — gives {@link snapCaretOut} its direction. */
  const prevCaretRef = useRef(0);
  /** The active live dictation's anchor, see {@link MentionInputHandle.beginLive}. */
  const liveRef = useRef<LiveAnchor | null>(null);
  /** The placeholder words `showLive` put in the prompt, for the mirror. */
  const [liveWords, setLiveWords] = useState<{ start: number; end: number; heights: number[] }[]>([]);

  const searched = useMentionSearch(source && !source.beside ? null : (token?.query ?? null), cwd, roots);
  const results = useMemo(() => {
    if (!source) return searched;
    const own = token ? source.find(token.query) : NO_RESULTS;
    return source.beside ? [...own.filter((c) => c.kind === 'attached'), ...(token ? searched : NO_RESULTS), ...own.filter((c) => c.kind !== 'attached')] : own;
  }, [source, searched, token]);
  /** Rows the arrow keys go through: "Browse" is the last. */
  const rows = results.length + (source?.browse && results.length ? 1 : 0);
  const onBrowse = !!source?.browse && results.length > 0 && activeIndex === results.length;
  const activeCandidate = results[Math.min(activeIndex, results.length - 1)];

  // Keep the mirror's text metrics in sync with the textarea.
  useEffect(() => {
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) return;
    const apply = () => {
      const cs = getComputedStyle(ta);
      for (const prop of MIRROR_STYLES) mirror.style.setProperty(prop, cs.getPropertyValue(prop));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(ta);
    return () => observer.disconnect();
  }, [textareaRef]);

  // Close the popover when the text no longer holds the token — covers external
  // resets (submit clears the prompt) as well as undo.
  useEffect(() => {
    if (token && text[token.start] !== '@') setToken(null);
  }, [text, token]);

  const focusCaret = (caret: number) => {
    prevCaretRef.current = caret;
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      ta?.focus();
      ta?.setSelectionRange(caret, caret);
    });
  };

  /**
   * Settle the caret after a move: bounce it out of any pill it landed inside
   * (pills are atomic — no editing between their glyphs), then resync the token.
   */
  const syncCaret = (ta: HTMLTextAreaElement) => {
    if (ta.selectionStart !== ta.selectionEnd) return; // a real selection — leave it alone
    const caret = snapCaretOut(ta.selectionStart, ranges, prevCaretRef.current);
    if (caret !== ta.selectionStart) ta.setSelectionRange(caret, caret);
    prevCaretRef.current = caret;
    syncToken(text, caret, ranges);
  };

  /** Recompute the active token after any text or caret change. */
  const syncToken = (nextText: string, caret: number, nextRanges: MentionRange[]) => {
    const found = findMentionToken(nextText, caret, nextRanges);
    if (found && found.start === dismissedStart) {
      setToken(null);
      return;
    }
    if (!found || found.start !== dismissedStart) setDismissedStart(null);
    setToken(found);
    setActiveIndex(0);
  };

  /** Commit a candidate: drill into a directory, or drop an inline pill token. */
  const applyCandidate = (c: MentionCandidate) => {
    if (!token) return;
    const tokenLength = 1 + token.query.length;
    // A directory rewrites the token and keeps the popover open one level deeper.
    const isDir = c.kind === 'file' && c.label.endsWith('/');
    const inserted = isDir ? `@${c.id}/` : `@${c.label} `;
    const next = insertAtCaret(
      value,
      token.start,
      tokenLength,
      inserted,
      isDir ? [] : [{ ...c, start: token.start, end: token.start + 1 + c.label.length }],
    );

    source?.onPick?.(c);
    onChange(next.value);
    if (isDir) {
      setToken({ start: token.start, query: `${c.id}/` });
      setActiveIndex(0);
    } else {
      setToken(null);
    }
    focusCaret(next.caret);
  };

  /** What was chosen while all of it was open, where the @ still is; else at the end. */
  const insertChosen = (at: { start: number; query: string }, chosen: MentionCandidate[]) => {
    const there = text.startsWith(`@${at.query}`, at.start);
    if (!chosen.length) return focusCaret(there ? at.start + 1 + at.query.length : text.length);
    const start = there ? at.start : text.length;
    const lead = !there && text && !/\s$/.test(text) ? ' ' : '';
    let inserted = lead;
    const added = chosen.map((c): MentionRange => {
      const from = start + inserted.length;
      inserted += `@${c.label} `;
      return { ...c, start: from, end: from + 1 + c.label.length };
    });
    const next = insertAtCaret(value, start, there ? 1 + at.query.length : 0, inserted, added);
    onChange(next.value);
    focusCaret(next.caret);
  };
  const insertRef = useRef(insertChosen);
  insertRef.current = insertChosen;
  const browse = () => {
    if (!token || !source?.browse) return;
    const at = token;
    setDismissedStart(at.start);
    setToken(null);
    source.browse((chosen) => insertRef.current(at, chosen));
  };

  // Re-bound every render, so an insertion that lands after an async wait (a
  // transcription) splices into the prompt as it is now, not as it was.
  /** The caret (over any selection), bounced out of pills — where dictation lands. */
  const caretSpan = () => {
    const ta = textareaRef.current;
    const start = ta ? snapCaretOut(ta.selectionStart, ranges, prevCaretRef.current) : text.length;
    const end = ta && ta.selectionEnd > start ? ta.selectionEnd : start;
    return { start, end };
  };

  /** Splice `raw` over `[start, end)` of `base`, then settle the caret after it. */
  const commitSplice = (base: MentionValue, start: number, end: number, raw: string) => {
    const next = spliceTranscript(base, start, end, raw);
    if (!next) return null;
    onChange(next.value);
    setToken(null);
    focusCaret(next.caret);
    return next.value;
  };

  useImperativeHandle(handleRef, () => ({
    insertText: (raw: string) => {
      const { start, end } = caretSpan();
      return commitSplice(value, start, end, raw);
    },
    beginLive: () => {
      if (liveRef.current) return;
      liveRef.current = { value, ...caretSpan() };
      setLiveWords([]);
      setToken(null);
    },
    showLive: (raw: string, pending: number[][] = []) => {
      const live = liveRef.current;
      if (!live) return;
      const words = raw.trim();
      const bursts = pending.filter((heights) => heights.length > 0);
      const placeholders = bursts.map((heights) =>
        PLACEHOLDER_CHAR.repeat(Math.max(1, Math.round(heights.length * PLACEHOLDER_CHARS_PER_BAR))),
      );
      const body = [words, ...placeholders].filter(Boolean).join(' ');
      if (!body) {
        onChange(live.value);
        setLiveWords([]);
        return;
      }
      const { lead, trail } = transcriptPadding(live.value.text, live.start, live.end);
      onChange(insertAtCaret(live.value, live.start, live.end - live.start, lead + body + trail).value);
      // Each placeholder's span, walking the body after the transcribed words.
      const spans: { start: number; end: number; heights: number[] }[] = [];
      let at = live.start + lead.length + (words ? words.length + 1 : 0);
      placeholders.forEach((p, i) => {
        spans.push({ start: at, end: at + p.length, heights: bursts[i] });
        at += p.length + 1;
      });
      setLiveWords(spans);
    },
    endLive: (raw: string | null) => {
      const live = liveRef.current;
      liveRef.current = null;
      setLiveWords([]);
      if (!live) {
        if (raw === null) return null;
        const { start, end } = caretSpan();
        return commitSplice(value, start, end, raw);
      }
      const next = raw === null ? null : commitSplice(live.value, live.start, live.end, raw);
      if (!next) onChange(live.value);
      return next;
    },
    liveAnchor: () => liveRef.current,
  }));

  /** Atomic token removal (Backspace/Delete at a pill edge or inside it). */
  const removeRange = (r: MentionRange) => {
    onChange({
      text: text.slice(0, r.start) + text.slice(r.end),
      ranges: remapRanges(ranges, r.start, r.end - r.start, 0),
    });
    setToken(null);
    focusCaret(r.start);
  };

  // Split the text into plain and mention segments for the mirror. Pill segments
  // carry their index in `ranges` so pointer hit-testing can name the mention.
  // Live-dictation placeholder words are marked segments too, painted as waves.
  const segments = useMemo(() => {
    type Mark = { start: number; end: number; kind?: string; rangeIndex?: number; wave?: number[] };
    const marks: Mark[] = ranges.map((r, rangeIndex) => ({ start: r.start, end: r.end, kind: r.kind, rangeIndex }));
    // Only while the prompt still holds them: the parent applies the text a render later.
    const held = liveWords.filter(
      (w) => text.slice(w.start, w.end) === PLACEHOLDER_CHAR.repeat(w.end - w.start),
    );
    if (held.length) {
      marks.push(...held.map(({ start, end, heights }) => ({ start, end, wave: heights })));
      marks.sort((a, b) => a.start - b.start);
    }
    const out: { text: string; kind?: string; rangeIndex?: number; wave?: number[] }[] = [];
    let pos = 0;
    for (const { start, end, ...mark } of marks) {
      if (start < pos) continue;
      if (start > pos) out.push({ text: text.slice(pos, start) });
      out.push({ text: text.slice(start, end), ...mark });
      pos = end;
    }
    out.push({ text: text.slice(pos) });
    return out;
  }, [text, ranges, liveWords]);

  /**
   * Hit-test the pointer against the mirror's pill spans. The mirror is
   * `pointer-events: none` (the textarea owns all interaction), so hovering is
   * resolved geometrically off its client rects — one rect per wrapped line.
   */
  const trackPillHover = (clientX: number, clientY: number) => {
    const mirror = mirrorRef.current;
    const wrap = wrapRef.current;
    if (!mirror || !wrap) return;
    const wrapRect = wrap.getBoundingClientRect();
    for (const el of mirror.querySelectorAll<HTMLElement>('[data-pill]')) {
      for (const rect of el.getClientRects()) {
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const index = Number(el.dataset.pill);
          const left = rect.left - wrapRect.left;
          const bottom = wrapRect.bottom - rect.top + 4;
          setHovered((h) =>
            h && h.index === index && h.left === left && h.bottom === bottom
              ? h
              : { index, left, bottom },
          );
          return;
        }
      }
    }
    setHovered((h) => (h === null ? h : null));
  };

  const hoveredRange = hovered ? ranges[hovered.index] : undefined;
  const hoveredMeta = hoveredRange ? mentionKindMeta[hoveredRange.kind] : undefined;
  const HoveredIcon = hoveredMeta?.icon;

  return (
    <Popover
      // Its own things run out: then an @ is a word like any other.
      opened={token !== null && (!source || results.length > 0)}
      position="top-start"
      width={source ? 300 : 'target'}
      trapFocus={false}
      shadow="md"
      withinPortal
    >
      <Popover.Target>
        <Box
          ref={wrapRef}
          style={{ position: 'relative' }}
          onMouseMove={(e) => trackPillHover(e.clientX, e.clientY)}
          onMouseLeave={() => setHovered(null)}
        >
          <Box
            ref={mirrorRef}
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              boxSizing: 'border-box',
              overflow: 'hidden',
              color: 'transparent',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'break-word',
              pointerEvents: 'none',
            }}
          >
            {segments.map((s, i) =>
              s.kind ? (
                <span
                  key={i}
                  data-pill={s.rangeIndex}
                  style={{
                    background: pillColor(s.kind),
                    borderRadius: 3,
                    boxShadow: `0 0 0 2px ${pillColor(s.kind)}`,
                  }}
                >
                  {s.text}
                </span>
              ) : s.wave ? (
                <WaveWord key={i} heights={s.wave} text={s.text} />
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )}
          </Box>
          {hoveredRange && hovered && (
            <Paper
              withBorder
              shadow="md"
              radius="sm"
              p={6}
              style={{
                position: 'absolute',
                left: hovered.left,
                bottom: hovered.bottom,
                zIndex: 4,
                maxWidth: 340,
                pointerEvents: 'none', // never steals the click that places the caret
              }}
            >
              <Group gap={6} wrap="nowrap">
                {HoveredIcon && (
                  <HoveredIcon
                    size={13}
                    color={`var(--mantine-color-${hoveredMeta?.color}-6)`}
                    style={{ flexShrink: 0 }}
                  />
                )}
                <Text size="xs" fw={600}>
                  {hoveredRange.label}
                </Text>
                {(!source || source.beside) && (
                  <Text size="10px" c="dimmed" tt="uppercase" fw={600}>
                    {hoveredMeta?.label ?? hoveredRange.kind}
                  </Text>
                )}
              </Group>
              {hoveredRange.detail && (
                <Text size="xs" c="dimmed" mt={2}>
                  {hoveredRange.detail}
                </Text>
              )}
              {source?.picture?.(hoveredRange, true)}
              {hoveredRange.expansion && (
                <Text size="10px" c="dimmed" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                  {hoveredRange.expansion}
                </Text>
              )}
            </Paper>
          )}
          <Textarea
            ref={textareaRef}
            onFocus={() => onFocusChange?.(true)}
            onBlur={() => onFocusChange?.(false)}
            placeholder={placeholder}
            aria-label={ariaLabel}
            readOnly={readOnly}
            autosize
            minRows={minRows}
            maxRows={maxRows}
            variant="unstyled"
            value={text}
            // Padding lives on the input (not the root) so the mirror can copy it
            // verbatim and land its pills on the same glyph positions.
            styles={{
              input: { background: 'transparent', position: 'relative', paddingInline: 6 },
            }}
            onChange={(e) => {
              const next = e.currentTarget.value;
              const caret = e.currentTarget.selectionStart;
              const edit = diffEdit(text, next);
              const nextRanges = remapRanges(ranges, edit.start, edit.removed, edit.inserted);
              onChange({ text: next, ranges: nextRanges });
              // Mid-composition text is provisional — don't pop the menu open.
              if ((e.nativeEvent as InputEvent).isComposing) setToken(null);
              else {
                prevCaretRef.current = caret;
                syncToken(next, caret, nextRanges);
              }
            }}
            onClick={(e) => syncCaret(e.currentTarget)}
            onScroll={(e) => {
              if (mirrorRef.current) mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
            onKeyUp={(e) => {
              // Arrow keys steer the open menu, not the caret — resyncing here would
              // reset the highlighted row to the top on every press.
              if (token && results.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                return;
              }
              // Caret moves not already covered by onChange/onClick.
              if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
                syncCaret(e.currentTarget);
              }
            }}
            onKeyDown={(e) => {
              // Mention navigation takes precedence over Enter-to-send.
              if (token && results.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIndex((i) => (i + 1) % rows);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIndex((i) => (i - 1 + rows) % rows);
                  return;
                }
                if ((e.key === 'Enter' || e.key === 'Tab') && onBrowse) {
                  e.preventDefault();
                  browse();
                  return;
                }
                if ((e.key === 'Enter' || e.key === 'Tab') && activeCandidate) {
                  e.preventDefault();
                  applyCandidate(activeCandidate);
                  return;
                }
              }
              if (token && e.key === 'Escape') {
                e.preventDefault();
                setDismissedStart(token.start);
                setToken(null);
                return;
              }
              const ta = e.currentTarget;
              const caret = ta.selectionStart;
              const collapsed = caret === ta.selectionEnd;
              prevCaretRef.current = caret;
              // Horizontal motion clears a pill in a single press, so the caret never
              // comes to rest inside one.
              if (collapsed && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                const hit = ranges.find((r) =>
                  e.key === 'ArrowLeft' ? caret === r.end : caret === r.start,
                );
                if (hit) {
                  e.preventDefault();
                  const to = e.key === 'ArrowLeft' ? hit.start : hit.end;
                  ta.setSelectionRange(to, to);
                  prevCaretRef.current = to;
                  syncToken(text, to, ranges);
                  return;
                }
              }
              if ((e.key === 'Backspace' || e.key === 'Delete') && collapsed) {
                const hit = ranges.find((r) =>
                  e.key === 'Backspace'
                    ? caret > r.start && caret <= r.end
                    : caret >= r.start && caret < r.end,
                );
                if (hit) {
                  e.preventDefault();
                  removeRange(hit);
                  return;
                }
              }
              if (!onSubmit) return;
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                onSubmit();
              } else if (
                e.key === 'Enter' &&
                e.altKey &&
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                onSubmit({ queue: true });
              }
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                onPasteFiles(files);
              }
            }}
          />
        </Box>
      </Popover.Target>
      <Popover.Dropdown p={4}>
        <MentionDropdown results={results} activeIndex={activeIndex} onSelect={applyCandidate} picture={source?.picture} onBrowse={source?.browse && browse} />
      </Popover.Dropdown>
    </Popover>
  );
}
