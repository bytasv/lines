import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { UnstyledButton } from '@mantine/core';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { useIsPhone } from '../lib/layout';
import { currentSuggestions, firstSaidAfter } from '../lib/suggestedReplies';
import { useStore } from '../store';
import { send } from '../ws';
import { Reveal } from './Reveal';
import composer from './Composer.module.css';
import styles from './SuggestedReplies.module.css';

/** A tap meant for what was there before the replies came is not one on them. */
const GUARD_MS = 300;
/** Past this the picked reply is not coming back as a message. */
const LOST_MS = 4_000;
const FILL_MS = 260;
const CLOSE_MS = 200;
/** The message bubble's padding (Transcript's UserBubble). */
const PAD_X = 12;
const PAD_Y = 6;

/** Arrives a touch past its place and settles back. */
const GLIDE = 'cubic-bezier(0.3, 1.3, 0.45, 1)';
const SMOOTH = 'cubic-bezier(0.3, 0.7, 0.2, 1)';

interface Pick {
  resultSeq: number;
  replies: string[];
  about?: string;
  reply: string;
  /** Where in the pill it was tapped; its middle from the keyboard. */
  at: { x: number; y: number };
  tappedAt: number;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A picked reply on its way to the message `seq`. */
interface Flight {
  pick: Pick;
  seq: number;
  /** The pill, `top` counted from its row's: by now the message has pushed the row down. */
  pill: Rect;
  wordsFrom: { left: number; top: number };
  /** Height of the row that made room for the message. */
  rowHeight: number;
}

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const px = (value: string) => parseFloat(value) || 0;

/** Where `el` is inside `room`, in the room's own pixels (the Kubi canvas scales what is on it). */
function placeIn(room: HTMLElement, el: Element): Rect {
  const within = room.getBoundingClientRect();
  const ratio = within.width / room.offsetWidth;
  // `offsetWidth` is whole pixels, so an unscaled room is only nearly 1.
  const scale = Math.abs(ratio - 1) < 0.01 ? 1 : ratio;
  const r = el.getBoundingClientRect();
  return {
    left: (r.left - within.left) / scale,
    top: (r.top - within.top) / scale,
    width: r.width / scale,
    height: r.height / scale,
  };
}

/** The pill filling from under the finger and its dashes closing, `since` ms into it. */
function fillIn(el: HTMLElement, at: Pick['at'], since: number): Animation[] {
  const ink = el.querySelector(`.${styles.ink}`);
  const edge = el.querySelector(`.${styles.edge} rect`);
  if (!ink || !edge) return [];
  const spot = `${at.x}px ${at.y}px`;
  const reach = Math.hypot(el.offsetWidth, el.offsetHeight) + 8;
  const all = [
    ink.animate([{ clipPath: `circle(0px at ${spot})` }, { clipPath: `circle(${reach}px at ${spot})` }], {
      duration: FILL_MS,
      easing: 'cubic-bezier(0.35, 0, 0.3, 1)',
    }),
    edge.animate([{ strokeDasharray: '3px 3px' }, { strokeDasharray: '3px 0px' }], {
      duration: CLOSE_MS,
      easing: 'ease-out',
    }),
  ];
  for (const a of all) a.currentTime = since;
  return all;
}

const Edge = () => (
  <svg className={styles.edge} aria-hidden>
    <rect />
  </svg>
);

/**
 * Short replies under the agent's last message, sent as they read when tapped.
 * The picked one fills, and once the message it became is in the chat, glides to
 * that message's place. The message itself is never held back from the list: it is
 * only transparent while the copy is over it, so a flight that goes wrong shows it.
 */
export function SuggestedReplies({
  session,
  events,
  available,
}: {
  session: SessionMeta;
  events: readonly TranscriptEvent[];
  /** Whether a reply could be sent now: the session waits, and nothing is being written. */
  available: boolean;
}) {
  const isPhone = useIsPhone();
  const quickReplies = useStore((s) => s.quickReplies);
  const row = useRef<HTMLDivElement>(null);
  const flyer = useRef<HTMLDivElement>(null);
  const shownAt = useRef(0);
  /** Set at the tap itself, before React has drawn it: a second tap must not send again. */
  const taken = useRef(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);

  const offered = useMemo(() => currentSuggestions(events), [events]);
  const shown = pick ?? (available && !flight ? offered : null);
  const shownSeq = shown?.resultSeq;
  useLayoutEffect(() => {
    if (shownSeq !== undefined) shownAt.current = performance.now();
  }, [shownSeq]);

  const forget = () => {
    taken.current = false;
    setPick(null);
  };

  const tap = (reply: string) => (e: MouseEvent<HTMLButtonElement>) => {
    if (!shown || taken.current || performance.now() - shownAt.current < GUARD_MS) return;
    taken.current = true;
    const el = e.currentTarget;
    const box = el.getBoundingClientRect();
    const scale = box.width / el.offsetWidth;
    const at =
      e.detail === 0
        ? { x: el.offsetWidth / 2, y: el.offsetHeight / 2 }
        : { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale };
    setPick({ resultSeq: shown.resultSeq, replies: shown.replies, about: shown.about, reply, at, tappedAt: performance.now() });
    // Sending in a preview tab keeps it.
    useStore.getState().pinSessionTab(session.id);
    send({ type: 'prompt', sessionId: session.id, text: reply });
  };

  useLayoutEffect(() => {
    const el = row.current?.querySelector<HTMLElement>(`.${styles.pill}[data-picked]`);
    if (!pick || !el || still()) return;
    const all = fillIn(el, pick.at, performance.now() - pick.tappedAt);
    return () => all.forEach((a) => a.cancel());
  }, [pick]);

  useEffect(() => {
    if (!pick) return;
    const timer = setTimeout(forget, Math.max(0, pick.tappedAt + LOST_MS - performance.now()));
    return () => clearTimeout(timer);
  }, [pick]);

  // Held by the bridge for later instead of said now: it shows in its own row there.
  const held =
    !!pick &&
    (!!session.queued?.some((q) => q.text.trim() === pick.reply) ||
      !!session.steering?.some((s) => s.text.trim() === pick.reply));
  useEffect(() => {
    if (held) forget();
  }, [held]);

  // The first thing said after the tap: the picked reply's message, or somebody else's.
  const said = useMemo(() => (pick ? firstSaidAfter(events, pick.resultSeq) : null), [events, pick]);
  useLayoutEffect(() => {
    if (!pick || !said) return;
    const box = row.current;
    const el = box?.querySelector<HTMLElement>(`.${styles.pill}[data-picked]`);
    const words = el?.querySelector(`.${styles.words}`);
    const room = box?.offsetParent as HTMLElement | null | undefined;
    if (box && el && words && room && said.text.trim() === pick.reply && !still()) {
      const pill = placeIn(room, el);
      const text = placeIn(room, words);
      const line = placeIn(room, box);
      setFlight({
        pick,
        seq: said.seq,
        pill: { ...pill, top: pill.top - line.top },
        wordsFrom: { left: text.left - pill.left, top: text.top - pill.top },
        rowHeight: line.height,
      });
    }
    forget();
  }, [pick, said]);

  // The row is gone and the message laid out: fly the copy to it.
  useLayoutEffect(() => {
    if (!flight) return;
    const ship = flyer.current;
    const room = ship?.offsetParent as HTMLElement | null | undefined;
    const bubble = room?.querySelector<HTMLElement>(
      `[data-item-key="u${flight.seq}"] [data-testid="user-message"]`,
    );
    const message = bubble?.closest('[data-item-key]')?.firstElementChild as HTMLElement | null | undefined;
    const lift = ship?.querySelector<HTMLElement>(`.${styles.lift}`);
    const base = ship?.querySelector<HTMLElement>(`.${styles.base}`);
    const words = ship?.querySelector<HTMLElement>(`.${styles.words}`);
    const edge = ship?.querySelector(`.${styles.edge} rect`);
    if (!ship || !room || !bubble || !message || !lift || !base || !words || !edge) {
      setFlight(null);
      return;
    }

    const { pill, wordsFrom, pick: picked } = flight;
    const to = placeIn(room, bubble);
    // Read before anything is animated: the message's own place, height and margin.
    const slot = placeIn(room, message);
    const space = px(getComputedStyle(message).marginTop);
    // The message stands where the row stood, so that is where the pill was on screen.
    const from = { ...pill, top: slot.top - space + pill.top };
    const far = Math.hypot(to.left - from.left, to.top - from.top);
    const T = Math.min(560, Math.max(360, 370 + far * 0.5));
    const rise = Math.min(9, 3 + far * 0.03);
    const run = (el: Element, frames: Keyframe[], ms = T, easing = SMOOTH, delay = 0) =>
      el.animate(frames, { duration: ms, delay, easing, fill: 'both' });

    // As wide as in the bubble, so words that wrap there wrap here.
    words.style.width = `${Math.ceil(to.width - 2 * PAD_X)}px`;
    /** How much taller the row was than the message is. */
    const extra = flight.rowHeight - slot.height - space;
    // Growing, it is cut to its height: what stuck out would count as more to scroll
    // to, and a chat held at the bottom would jump by it.
    if (extra < 0) message.style.overflow = 'clip';
    const flat = '0 0 0 rgba(0, 0, 0, 0)';
    const face = bubble.nextElementSibling;
    const all = [
      run(ship, [{ left: `${from.left}px`, top: `${from.top}px` }, { left: `${to.left}px`, top: `${to.top}px` }], T, GLIDE),
      run(ship, [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${to.width}px`, height: `${to.height}px` },
      ]),
      run(words, [
        { left: `${wordsFrom.left}px`, top: `${wordsFrom.top}px` },
        { left: `${PAD_X}px`, top: `${PAD_Y}px` },
      ]),
      run(
        lift,
        [
          { transform: 'none', boxShadow: flat },
          { transform: `translateY(${-rise}px) scale(1.035)`, boxShadow: '0 8px 20px rgba(0, 0, 0, 0.32)', offset: 0.36 },
          { transform: 'none', boxShadow: flat },
        ],
        T,
        'ease-in-out',
      ),
      run(base, [{ opacity: 1 }, { opacity: 0 }], T * 0.45, 'ease-out', T * 0.4),
      run(edge, [{ opacity: 1 }, { opacity: 0 }], T * 0.35, 'ease-out', T * 0.55),
      // The real one is under the copy until it lands.
      run(bubble, [{ opacity: 0 }, { opacity: 0 }]),
      // From the height the row had to the message's, so the chat does not step.
      run(
        message,
        extra > 0
          ? [{ marginBottom: `${extra}px` }, { marginBottom: '0px' }]
          : [{ height: `${slot.height + extra}px` }, { height: `${slot.height}px` }],
      ),
    ];
    if (face) {
      all.push(run(face, [{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'none' }], T * 0.6, GLIDE, T * 0.4));
    }
    // Still filling when the message was quick.
    const filling = fillIn(ship, picked.at, performance.now() - picked.tappedAt);

    // Rows above may come and go meanwhile (the list's window): stay with the bubble.
    let frame = requestAnimationFrame(function follow() {
      ship.style.translate = `0 ${placeIn(room, bubble).top - to.top}px`;
      frame = requestAnimationFrame(follow);
    });

    let left = false;
    void Promise.all(all.map((a) => a.finished)).then(
      () => !left && setFlight(null),
      () => {},
    );
    return () => {
      left = true;
      cancelAnimationFrame(frame);
      message.style.overflow = '';
      [...all, ...filling].forEach((a) => a.cancel());
    };
  }, [flight]);

  if (flight) {
    return (
      <div
        ref={flyer}
        className={`${composer.palette} ${styles.flyer}`}
        style={{ width: flight.pill.width, height: flight.pill.height }}
        aria-hidden
        data-testid="flying-reply"
      >
        <div className={styles.lift}>
          <span className={styles.base} />
          <span className={styles.ink} />
          <Edge />
          <span className={styles.words}>{flight.pick.reply}</span>
        </div>
      </div>
    );
  }
  if (!shown) return null;
  return (
    <Reveal key={shown.resultSeq} on>
      <div
        ref={row}
        className={`${composer.palette} ${styles.row}`}
        data-phone={isPhone || undefined}
        data-picked={pick ? '' : undefined}
        data-testid="suggested-replies"
        role="group"
        aria-label="Suggested replies"
      >
        {/* In the row, so its height and the pills' places in it stay what the flight measures. */}
        {quickReplies && shown.about && <div className={styles.about}>{shown.about}</div>}
        {shown.replies.map((reply) => {
          const picked = pick?.reply === reply;
          return (
            <UnstyledButton
              key={reply}
              className={styles.pill}
              data-picked={picked ? '' : undefined}
              onClick={tap(reply)}
            >
              {picked && <span className={styles.ink} />}
              <Edge />
              <span className={styles.words}>{reply}</span>
            </UnstyledButton>
          );
        })}
      </div>
    </Reveal>
  );
}
