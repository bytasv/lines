import { useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { IconArrowDown, IconDeviceLaptop } from '@tabler/icons-react';
import { AgentRow } from './agents';
import { MadeBadge } from './Badge';
import { GetStarted, GetTheApp } from './buttons';
import { DAY, HERO, LINKS, SCROLL_HINT } from './content';
import { CREWMEN, PROMPT, type Crewman, type Step } from './crew';
import { FRESH, JUNO, JunoPage, usePrototype, type Play } from './Juno';
import {
  AppWindow,
  BROWSER,
  Browser,
  CARD,
  FILE,
  FRAME,
  Mark,
  PHONE,
  Phone,
  Pointer,
  PreviewBar,
  SessionCard,
  SharedFile,
  Touch,
  WINDOW,
} from './pictures';
import { Layer, bend, during, glide, mix, ramp, reached, useCalm, useSize, useStoryScroll } from './scroll';
import { Field, PANEL, Talk, type Voice } from './Talk';
import css from './Day.module.css';

/*
 * The landing page's story on a computer. A day by the clock with Lines in front of it: you ask
 * once and it starts three sessions, a feature, a design and the infrastructure under both. There
 * is one conversation to read; each session is a card with a line to it. The design is drawn, then
 * clicked through before anyone builds it. When two sessions need one file Lines settles it, it
 * puts all three in order, and it comes along when you leave.
 *
 * All of it stands on one stage of 1440 by 900, held in place while the page scrolls and drawn
 * smaller in a window that has less room.
 */

export const STAGE = { w: 1440, h: 900 };
/** The least height it is drawn for. In a lower window its foot is cut off, not made unreadable. */
const LEAST = 620;
/** Where the words over its pictures start, and the least that is under the top of the window: the header is there. */
const STRIP = { y: 84, least: 80 };
/** Their column on a page of 1440, and how wide the longest of them is on one line, which is all there is room for. */
const SAID_IN = { column: 1076, longest: 900 };
/** The header itself (Head.module.css), and what the page opens with under it: the room over each part, and how tall it is. */
const HEAD = 56;
const OPENS = { title: [54, 305], field: [133, 86], agents: [88, 22], hint: [108, 18] } as const;
/** And the room under the last. */
const FOOT = 30;
/** How far the page scrolls in one beat of the story. */
const TRAVEL = 740;

/**
 * Where there is something to look at, the page scrolls further than the story goes: from one place
 * in it to another takes this many beats of scroll.
 */
const LINGER: [from: number, to: number, scrolls: number][] = [
  // The whole request, before it is sent.
  [0.76, 0.78, 0.64],
  // Clicking through the design.
  [4.06, 4.86, 1.3],
];

/** Where the story is once the page has scrolled this far. */
function storyAt(scrolled: number) {
  let p = scrolled;
  for (const [from, to, scrolls] of LINGER) {
    if (p <= from) break;
    if (p < from + scrolls) return mix(from, to, (p - from) / scrolls);
    p -= scrolls - (to - from);
  }
  return p;
}

/** And how far the page has scrolled at a place in the story. */
const scrolledTo = (p: number) =>
  LINGER.reduce((far, [from, to, scrolls]) => far + ramp(p, from, to) * (scrolls - (to - from)), p);

/** Where the page's header draws its segments: a beat is as long as it has things to show. */
export const ENDS = [1.45, 2.45, 3.6, 5, 6, 7, 8.22, 8.72].map(scrolledTo);
const BEATS = ENDS[ENDS.length - 1];
/** Where its first words are, which is where "How it works" leads. */
const FIRST_WORDS = scrolledTo(0.72);

/** When the words of each beat come, and when they have gone. */
const SAID: [from: number, to: number][] = [
  [0.54, 1.5],
  [1.52, 2.5],
  [2.54, 3.6],
  [3.64, 4.98],
  [5.02, 6],
  [6.04, 7],
  [7.04, 8.22],
  [8.24, 99],
];

const PROGRESS: [from: number, step: Step][] = [
  [0, 'quiet'],
  [0.78, 'asked'],
  [1.18, 'started'],
  [1.6, 'going'],
  [1.95, 'busy'],
  [3.3, 'drawn'],
  [3.42, 'linking'],
  [3.7, 'linked'],
  [5.08, 'clash'],
  [5.4, 'sorting'],
  [5.6, 'sorted'],
  [5.86, 'ready'],
  [6.08, 'ordering'],
  [6.34, 'ordered'],
  [6.74, 'stopped'],
  [7.4, 'called'],
  [7.48, 'answered'],
  [7.7, 'allowed'],
  [7.86, 'first'],
  [8.0, 'second'],
  [8.16, 'home'],
];

/** With less motion, only these moments of it: the page goes from one to the next without moving anything. */
const MOMENTS = [0, 0.75, 1.2, 2.2, 3.35, 3.82, 4.12, 4.42, 4.66, 5.3, 5.82, 6.3, 6.82, 7.34, 7.58, 8.04, 8.72];
const momentAt = (p: number) => MOMENTS.reduce((best, at) => (Math.abs(at - p) < Math.abs(best - p) ? at : best));

// --- where things stand on the stage ------------------------------------------------------

/** The strip of words is above this. */
const TOP = 196;
/** What you talk to, and the three it runs beside it, one under the other. */
const TALK = { y: 222 };
const CARDS = { apart: 148 };
const MIDDLE = TALK.y + PANEL.h / 2;
/** How far apart the lines are where they leave it. */
const LINES_APART = 10;
/** All of it moves over while the file two of them are in stands on their right. */
const ASIDE = 170;
const SHARED = { y: MIDDLE - CARDS.apart / 2 };
/** As they end: in a row, in the order they shipped, over what came of it. */
const ROW = { w: (BROWSER.w - 40) / 3, apart: (BROWSER.w + 20) / 3 };
const LIVE = { y: TOP + CARD.h + 20 };

/** The page's columns are this wide at most. */
const WIDE = 1312;
const WIN = { y: TOP, s: WIDE / WINDOW.w };
/** In the window's own pixels: the logo in its rail and its tabs. */
const LOGO = { x: 34, y: 27 };
const TABS: Partial<Record<Crewman, number>> = { invites: 80, postgres: 500 };
/** And the picked frame on the canvas, and the button that plays it. */
const PICKED = { x: 516, y: 474.5 };
const PREVIEW = { x: 1520, y: 77 };

/** A design being played, across the page. */
const PAGE = { y: TOP, s: WIDE / JUNO.w };

/** The phone comes to where the panel was. */
const HELD = { y: 190, s: 0.8, w: PHONE.w * 0.8 };
/** "Run command" on it, in the phone's own pixels. */
const ALLOW = { x: 316, y: 687 };

/** The request as it leaves the field, and as it stands in the panel. */
const ASKED = {
  from: { y: 372, s: 1.848, w: 478 },
  to: { y: 283, w: 320 },
};

/**
 * What the page opens with, in a window `w` by `h`: words as large as they are meant to be, whatever size
 * the stage under them is drawn at. In a low window only the room between them gets less.
 */
function opening(w: number, h: number) {
  const s = Math.min(1, (w - 64) / 1040);
  const sum = (i: 0 | 1) => Object.values(OPENS).reduce((all, part) => all + part[i], 0);
  const [parts, room] = [sum(1) * s, sum(0) + FOOT];
  const tight = Math.min(1, (h - HEAD - parts) / room);
  let y = HEAD + (h - HEAD - parts - room * tight) / 2;
  const next = ([over, tall]: readonly [number, number]) => {
    const at = y + over * tight;
    y = at + tall * s;
    return at;
  };
  return { s, title: next(OPENS.title), field: next(OPENS.field), agents: next(OPENS.agents), hint: next(OPENS.hint) };
}

/**
 * How the stage stands in a window `w` by `h`: as large as it fits, clear of the header, and in the
 * middle where there is more room than that. Its two columns are the ones the page goes on with
 * (SectionsWide.module.css), at whatever size it is drawn; what is as wide as the page keeps to the
 * middle.
 */
function layOut(w: number, h: number) {
  /** How wide the page is, of 1440, and how large the stage is drawn. */
  const page = Math.min(1, w / STAGE.w);
  const fit = Math.min(page, (h - STRIP.least) / (STAGE.h - STRIP.y));
  const spare = h - STAGE.h * fit;
  const top = Math.max(spare / 2, STRIP.least - STRIP.y * fit);
  const on = (x: number) => (x * page) / fit;
  const middle = on(STAGE.w) / 2;
  /** The clock's column, and the other one: its words, and what you talk to under them. */
  const [left, talk] = [on(64), on(300)];
  const cards = talk + 570;
  const wide = middle - WIDE / 2;
  const { s, ...opens } = opening(w, h);
  /** From the window to the stage. */
  const down = (y: number) => (y - top) / fit;
  return {
    fit,
    opens: { s: s / fit, title: down(opens.title), field: down(opens.field), agents: down(opens.agents), hint: down(opens.hint) },
    /** How much larger than the stage the clock and the words beside it are: their own size, as far as there is room for it. */
    clock: Math.min(1 / fit, 1.09),
    said: Math.min(1 / fit, 1.4, on(SAID_IN.column) / SAID_IN.longest),
    column: on(SAID_IN.column),
    /** Where its corner is in the window. */
    corner: { left: (w - STAGE.w * page) / 2, top },
    /** How far the window goes on above and below it. */
    above: top / fit,
    below: (spare - top) / fit,
    middle,
    left,
    talk,
    cards,
    wide,
    shared: cards - ASIDE + CARD.w + 46,
    phone: talk + (PANEL.w - HELD.w) / 2,
  };
}
type Layout = ReturnType<typeof layOut>;

const onPage = ({ wide }: Layout, x: number, y: number) => ({ x: wide + x * PAGE.s, y: PAGE.y + y * PAGE.s });
const inWindow = ({ wide }: Layout, x: number, y: number) => ({ x: wide + x * WIN.s, y: WIN.y + y * WIN.s });

/** Words on their way: from Lines to a session, or back from one that is done. */
const WORDS: [at: number, who: Crewman, back?: boolean][] = [
  [5.53, 'invites'],
  [5.53, 'onboarding'],
  [6.66, 'postgres'],
  [7.71, 'postgres'],
  [7.79, 'postgres', true],
  [7.87, 'invites'],
  [7.94, 'invites', true],
  [8.02, 'onboarding'],
  [8.09, 'onboarding', true],
];
/** How long one takes, and how much of a line it lights, of a hundred. */
const TAKES = 0.07;
const LIT = 22;

// --- clicking through it --------------------------------------------------------------------

const CLICKS = { play: 3.84, invite: 4.18, lea: 4.29, omar: 4.36, send: 4.47, hours: 4.61, open: 4.75, sort: 5.38 };
/** What is clicked on the page being played, in its own pixels: low on a button, so that its words stay in sight. */
const SPOTS = {
  invite: [1058, 256],
  lea: [748, 252],
  omar: [748, 302],
  send: [738, 421],
  hours: [1066, 300],
  open: [992, 353],
} as const;
type Spot = { x: number; y: number };

/** The pointer's way: when it comes to a place, and when it leaves it. */
function wayOf(at: Layout): [when: number, spot: Spot][] {
  const stay = (from: number, to: number, spot: Spot): [number, Spot][] => [
    [from, spot],
    [to, spot],
  ];
  const on = (spot: keyof typeof SPOTS) => {
    const [x, y] = SPOTS[spot];
    return onPage(at, x, y);
  };
  return [
    [3.6, onPage(at, 960, 446)],
    ...stay(3.79, 3.88, inWindow(at, PREVIEW.x + 20, PREVIEW.y + 10)),
    [4.02, onPage(at, 808, 352)],
    ...stay(4.14, 4.2, on('invite')),
    ...stay(4.27, 4.305, on('lea')),
    ...stay(4.345, 4.375, on('omar')),
    ...stay(4.44, 4.49, on('send')),
    ...stay(4.58, 4.63, on('hours')),
    ...stay(4.71, 4.78, on('open')),
    [4.88, onPage(at, 850, 430)],
    // "Let Lines sort it out", under the file.
    [5.2, { x: at.shared + 186, y: SHARED.y + 212 }],
    ...stay(5.34, 5.44, { x: at.shared + 186, y: SHARED.y + 34 }),
  ];
}

function pointerAt(p: number, way: ReturnType<typeof wayOf>): Spot {
  const next = way.findIndex(([when]) => when > p);
  if (next <= 0) return next === 0 ? way[0][1] : way[way.length - 1][1];
  const [[from, a], [to, b]] = [way[next - 1], way[next]];
  const t = glide(p, from, to);
  return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) };
}

/** What the pointer is over: it is on a spot a little before it clicks and a little after. */
const underPointer = (p: number) => (Object.keys(SPOTS) as (keyof typeof SPOTS)[]).find((spot) => Math.abs(p - CLICKS[spot]) < 0.03);

/** What the scroll has clicked by now. */
const played = (p: number): Play => ({
  ...FRESH,
  inviting: p >= CLICKS.invite && p < CLICKS.send,
  picked: p < CLICKS.lea || p >= CLICKS.send ? [] : p < CLICKS.omar ? ['lea'] : ['lea', 'omar'],
  invited: p >= CLICKS.send ? ['lea', 'omar'] : [],
  toast: p >= CLICKS.send && p < 4.68,
  hours: p >= CLICKS.hours,
  open: p >= CLICKS.open,
});

/** The conversation out loud, on the phone. */
const TALKING: [from: number, phase: Voice | null][] = [
  [0, null],
  [7.24, 'hearing'],
  [7.4, 'thinking'],
  [7.48, 'speaking'],
  [7.7, 'listening'],
];

// --- the clock and its words ---------------------------------------------------------------------

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function Clock({ p, at: { left, talk, clock, said, column } }: { p: number; at: Layout }) {
  const at = SAID.reduce((now, [from], i) => (p >= from ? i : now), 0);
  // The minutes between two beats run by as the first one's words go.
  const next = Math.min(at + 1, DAY.length - 1);
  const now = Math.round(mix(minutes(DAY[at].time), minutes(DAY[next].time), glide(p, SAID[at][1] - 0.2, SAID[next][0])));
  return (
    <>
      <Layer x={left} y={80} s={clock} w={220} o={glide(p, 0.54, 0.72)} z={6} picture>
        <div className={css.clock}>{`${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`}</div>
        <p className={css.place}>{DAY[at].place}</p>
      </Layer>
      {DAY.map(({ title, text }, i) => {
        const [from, to] = SAID[i];
        const come = glide(p, from, from + 0.18);
        const go = glide(p, to - 0.18, to);
        return (
          <Layer
            key={title}
            x={talk}
            y={STRIP.y + (1 - come) * 22 - go * 22}
            s={said}
            w={column / said}
            o={Math.min(come, 1 - go)}
            z={6}
            near={p > from - 0.4 && p < to + 0.4}
            picture
          >
            <p className={css.title}>{title}</p>
            <p className={css.copy}>{text}</p>
          </Layer>
        );
      })}
    </>
  );
}

// --- the three -------------------------------------------------------------------------------------

/** Where each stands from the top: as asked, then with the database first. */
const slotOf = (who: Crewman, p: number) => {
  const swap = glide(p, 6.36, 6.62);
  const asked = CREWMEN.indexOf(who);
  return mix(asked, (asked + 1) % CREWMEN.length, swap);
};
const heightOf = (slot: number) => MIDDLE + (slot - 1) * CARDS.apart;
/** How far all of it has moved over for the file. */
const asideAt = (p: number) => (p > 4.5 ? ASIDE * (1 - glide(p, 6, 6.24)) : 0);

/** Where the three are by now, and their lines. */
function placesAt(p: number, at: Layout) {
  const aside = asideAt(p);
  const along = glide(p, 7.02, 7.34);
  const start = mix(at.talk + PANEL.w, at.phone + HELD.w, along) - aside;
  const cards = at.cards - aside;
  return CREWMEN.map((who, i) => {
    const slot = slotOf(who, p);
    const y = heightOf(slot);
    return { who, i, y, x: cards, line: bend(start, MIDDLE + (slot - 1) * LINES_APART, cards, y) };
  });
}

/** From Lines to each of them, as in its logo. They are drawn as it starts one, and the words between them go along. */
function Ties({ p, at }: { p: number; at: Layout }) {
  const places = placesAt(p, at);
  const there = p < 4 ? 1 - glide(p, 2.42, 2.54) : 1 - glide(p, 8.24, 8.32);
  const drawn = (i: number) => (p < 4 ? glide(p, 1.2 + i * 0.1, 1.38 + i * 0.1) : glide(p, 5.12 + i * 0.03, 5.24 + i * 0.03));
  const shared = glide(p, 5.2, 5.3);
  const settled = p >= 5.6;
  return (
    <Layer o={there} z={1} near={p > 0.8 && (p < 2.7 || p > 4.6)} picture>
      <svg className={css.ties} width={STAGE.w} height={STAGE.h}>
        {places.map(({ who, i, line }) => (
          <path key={who} d={line} pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - drawn(i)} opacity={drawn(i) > 0.01 ? 1 : 0} />
        ))}
        {places.slice(0, 2).map(({ who, i, x, y }) => (
          <path
            key={who}
            data-to="file"
            data-settled={settled || undefined}
            d={bend(x + CARD.w, y, at.shared, SHARED.y + (i - 0.5) * LINES_APART, 14)}
            pathLength={1}
            strokeDasharray="1 2"
            strokeDashoffset={1 - shared}
            opacity={shared < 0.01 ? 0 : (1 - glide(p, 5.96, 6.06)) * (i ? 1 - glide(p, 5.6, 5.68) : 1)}
          />
        ))}
        {WORDS.map(([when, who, back]) => {
          const t = ramp(p, when, when + TAKES);
          const { line } = places[CREWMEN.indexOf(who)];
          // A stretch of the line lights up and runs along it: in at one end, out at the other.
          return (
            t > 0 &&
            t < 1 && (
              <path
                key={when + who}
                className={css.word}
                d={line}
                pathLength={100}
                strokeDasharray={`${LIT} 200`}
                strokeDashoffset={back ? -100 + t * (100 + LIT) : LIT - t * (100 + LIT)}
              />
            )
          );
        })}
      </svg>
    </Layer>
  );
}

/** One of the three, wherever it is by now. */
function Card({ who, i, x, y, p, at, step }: ReturnType<typeof placesAt>[number] & { p: number; at: Layout; step: Step }) {
  const come = p < 4 ? glide(p, 1.32 + i * 0.1, 1.46 + i * 0.1) : glide(p, 5.02 + i * 0.05, 5.18 + i * 0.05);
  /** Into the window: the design grows into it (DayWide), the others become its tabs. */
  const into = p < 4 ? glide(p, 2.46, 2.76) : 0;
  const tab = TABS[who];
  const home = { x: x + (1 - come) * 24, y: y - CARD.h / 2 };
  const away = tab === undefined ? home : inWindow(at, tab, 16);
  /** And at the end into a row. */
  const row = glide(p, 8.26, 8.54);
  const slot = (i + 1) % CREWMEN.length;
  const passing = who === 'postgres' ? during(p, 6.34, 6.42, 6.54, 6.64) : 0;
  const hit = Math.max(...WORDS.map(([when, to, back]) => (to === who && !back ? during(p, when + TAKES * 0.7, when + TAKES, when + 0.1, when + 0.2) : 0)));
  const number = p > 6.5 ? glide(p, 6.52 + slot * 0.04, 6.6 + slot * 0.04) * (1 - glide(p, 7, 7.12)) : 0;
  const o = come * (1 - (tab === undefined ? glide(p < 4 ? p : 0, 2.5, 2.6) : glide(into, 0.1, 0.5)));
  return (
    <>
      <Layer
        x={mix(mix(home.x, away.x, into), at.talk + slot * ROW.apart, row)}
        y={mix(mix(home.y, away.y, into), TOP, row)}
        s={mix(1 + passing * 0.03, 0.4, into)}
        w={mix(CARD.w, ROW.w, row)}
        o={o}
        z={passing > 0 ? 4 : 3}
        near={p < 3 || p > 4.5}
        style={{ '--hit': hit } as CSSProperties}
        picture
      >
        <SessionCard who={who} step={step} />
      </Layer>
      <Layer x={x - 12} y={y - 12} o={number} z={5} near={p > 6 && p < 7.4} picture>
        <span className={css.order} style={{ scale: String(0.6 + number * 0.4) }}>
          {slot + 1}
        </span>
      </Layer>
    </>
  );
}

/** Dots under everything, as on a canvas. They go by as the page is scrolled, and come closer with what is opened. */
function Ground({ p, scrolled, at }: { p: number; scrolled: number; at: Layout }) {
  const close = Math.min(glide(p, 2.5, 2.86), 1 - glide(p, 4.96, 5.2));
  return (
    <div
      className={css.dots}
      style={
        {
          '--above': `${at.above}px`,
          '--below': `${at.below}px`,
          '--words-y': `${at.opens.title + 180 * at.opens.s}px`,
          '--words': at.opens.s,
          '--x': `${-asideAt(p)}px`,
          '--y': `${scrolled * -96}px`,
          '--zoom': 1 + close * 0.4,
          '--hero': 1 - glide(p, 0.2, 0.5),
        } as CSSProperties
      }
    />
  );
}

/** What the page opens with. */
const Hero = () => (
  <div className={css.hero}>
    <MadeBadge />
    <h1>{HERO.title}</h1>
    <p>{HERO.text}</p>
    <div>
      <GetTheApp />
      <GetStarted />
    </div>
    <small>{HERO.facts.join(' ')}</small>
  </div>
);

function Stage({ scrolled, calm, at }: { scrolled: number; calm: boolean; at: Layout }) {
  const way = useMemo(() => wayOf(at), [at]);
  const told = storyAt(scrolled);
  const p = calm ? momentAt(told) : told;
  const step = reached(p, PROGRESS);
  const gone = glide(p, 0.2, 0.5);
  const centred = (w: number) => ({ x: at.middle - (w * at.opens.s) / 2, w, s: at.opens.s });

  /** The field: under the first words, then alone in the middle, then at the foot of the panel. */
  const up = glide(p, 0.2, 0.56);
  const settle = glide(p, 0.84, 1.14);
  const typed = p < 0.78 ? PROMPT.slice(0, 11 + Math.round(ramp(p, 0.06, 0.64) * (PROMPT.length - 11))) : '';
  const field = { w: mix(560, 420, settle), s: mix(mix(1.5 * at.opens.s, 1.6, up) + ramp(p, 0.76, 0.78) * 0.05, 1, settle) };
  /** What was asked, on its way from the field to its place in the conversation. */
  const sent = glide(p, 0.78, 1.1);
  const freed = p < 0.78 ? 1 : glide(p, 0.88, 0.96);

  /** The panel: out of the logo and back into it, and into the phone as you leave. */
  const into = p < 4 ? glide(p, 2.46, 2.76) : 1 - glide(p, 4.96, 5.2);
  const along = glide(p, 7.02, 7.34);
  const logo = { ...inWindow(at, LOGO.x, LOGO.y), s: 0.07 };
  const shut = { x: logo.x - (PANEL.w * logo.s) / 2, y: logo.y - (PANEL.h * logo.s) / 2 };
  const talkX = at.talk - asideAt(p);
  const talk = Math.min(glide(p, 1.02, 1.16), 1 - glide(into, 0.15, 0.55), 1 - glide(along, 0.3, 0.75));

  const small = CARD.w / WINDOW.w;
  const card = { x: at.cards, y: heightOf(1) - (WINDOW.h * small) / 2 };
  const grow = glide(p, 2.5, 2.86);
  const win = Math.min(glide(p, 2.5, 2.6), 1 - glide(p, 3.9, 4.02));
  const { play, theirs, up: live, on } = usePrototype(played(p), p > 4.06 && p < 4.9);
  const open = glide(p, 3.88, 4.1);
  const close = glide(p, 4.86, 5.1);
  const from = { ...inWindow(at, PICKED.x, PICKED.y), s: FRAME.scale * WIN.s };
  const to = { x: at.cards - ASIDE, y: heightOf(1) - (JUNO.h * CARD.w) / JUNO.w / 2, s: CARD.w / JUNO.w };
  const pointer = pointerAt(p, way);
  const press = Math.max(...Object.values(CLICKS).map((when) => during(p, when - 0.025, when, when + 0.005, when + 0.05)));
  const pointing = calm || theirs ? 0 : 1;

  /** It comes up over the panel, which is by then as narrow as its screen, and goes the way it came. */
  const phone = Math.min(glide(p, 7.02, 7.32), 1 - glide(p, 8.22, 8.46));
  const shipped = glide(p, 8.36, 8.62);

  return (
    <>
      <Ground p={p} scrolled={calm ? 0 : scrolled} at={at} />
      <Layer {...centred(1040)} y={at.opens.title - gone * 120} o={1 - gone} z={7}>
        <Hero />
      </Layer>
      <Layer {...centred(1040)} y={at.opens.agents + gone * 60} o={1 - gone} z={4}>
        <AgentRow />
      </Layer>
      <Layer {...centred(1040)} y={at.opens.hint} o={1 - glide(p, 0.02, 0.16)} z={9} picture>
        <span className={css.hint}>
          {SCROLL_HINT}
          <IconArrowDown size={14} />
        </span>
      </Layer>
      <Clock p={p} at={at} />

      <Layer
        x={mix(at.middle, at.talk + 7 + 210, settle) - (field.w * field.s) / 2}
        y={mix(mix(at.opens.field, 356, up), TALK.y + PANEL.h - 65, settle)}
        s={field.s}
        w={field.w}
        o={1 - glide(p, 1.15, 1.2)}
        z={5}
        near={p < 1.6}
        // What it says and offers once it is sent comes when the request is out of its way.
        style={{ '--typed': freed, '--beside': freed } as CSSProperties}
        picture
      >
        <Field words={typed} working={p >= 0.78} />
      </Layer>
      <Layer
        x={mix(at.middle - 399, at.talk + 69, sent)}
        y={mix(ASKED.from.y, ASKED.to.y, sent)}
        s={mix(ASKED.from.s, 1, sent)}
        w={mix(ASKED.from.w, ASKED.to.w, sent)}
        o={p < 0.78 ? 0 : 1 - glide(p, 1.12, 1.18)}
        z={6}
        near={p > 0.5 && p < 1.5}
        style={{ '--sent': sent } as CSSProperties}
        picture
      >
        <p className={css.asked}>{PROMPT}</p>
      </Layer>

      <Layer
        className={css.win}
        x={mix(mix(talkX, shut.x, into), at.phone + 8, along)}
        y={mix(mix(TALK.y, shut.y, into), HELD.y + 40, along)}
        s={mix(mix(1, logo.s, into), 0.72, along)}
        w={PANEL.w}
        h={PANEL.h}
        o={talk}
        z={4}
        near={p < 3 || p > 4.5}
        picture
      >
        <Talk step={step} />
      </Layer>
      <Layer x={talkX + 2} y={TOP - 4} o={talk * (1 - glide(into, 0, 0.25)) * (1 - glide(along, 0, 0.3))} z={2} near={p > 0.5} picture>
        <div className={css.name}>
          <Mark size={13} />
          <b>Lines</b>
        </div>
      </Layer>

      <Ties p={p} at={at} />
      {placesAt(p, at).map((place) => (
        <Card key={place.who} {...place} p={p} at={at} step={step} />
      ))}
      <Layer x={at.shared + (1 - glide(p, 5.24, 5.32)) * 16} y={SHARED.y - FILE.h / 2} w={FILE.w} o={during(p, 5.24, 5.32, 5.96, 6.06)} z={3} near={p > 4.6 && p < 6.6} picture>
        <SharedFile asked={p >= 5.4} settled={p >= 5.6} />
      </Layer>

      <Layer
        className={css.win}
        x={mix(card.x, at.wide, grow)}
        y={mix(card.y, WIN.y, grow)}
        s={mix(small, WIN.s, grow)}
        w={WINDOW.w}
        h={WINDOW.h}
        o={win}
        z={4}
        // Well ahead: its pictures have to be there when it opens.
        near={p > 0.9 && p < 4.4}
        style={
          {
            '--draw-question': glide(p, 2.9, 3.08),
            '--draw-templates': glide(p, 3, 3.18),
            '--draw-checklist': glide(p, 3.08, 3.3),
            '--draw-invite': glide(p, 3.46, 3.6),
            '--link': glide(p, 3.6, 3.7),
          } as CSSProperties
        }
        picture
      >
        <AppWindow step={step} picked={p >= 3.42} />
      </Layer>

      <Layer
        className={css.page}
        x={mix(mix(from.x, at.wide, open), to.x, close)}
        y={mix(mix(from.y, PAGE.y, open), to.y, close)}
        s={mix(mix(from.s, PAGE.s, open), to.s, close)}
        w={JUNO.w}
        h={JUNO.h}
        o={glide(p, 3.86, 3.9) * (1 - glide(close, 0.6, 1))}
        z={5}
        near={p > 3.3 && p < 5.4}
      >
        <div inert={!live} role="group" aria-label="Juno, a sample product to click through">
          <JunoPage play={play} on={on} under={theirs || calm ? undefined : underPointer(p)} again={theirs} />
        </div>
      </Layer>
      <Layer
        x={at.wide}
        y={PAGE.y + 616}
        w={WIDE}
        o={during(p, 4.08, 4.14, 4.84, 4.9)}
        z={6}
        near={p > 3.6 && p < 5.2}
        style={{ pointerEvents: 'none' }}
        picture
      >
        <div className={css.bar}>
          <PreviewBar frame={play.inviting ? 'Invite' : 'Checklist'} back={play.inviting} />
        </div>
      </Layer>
      <Layer x={pointer.x - 22} y={pointer.y - 22} o={pointing * press} z={8} style={{ pointerEvents: 'none' }} picture>
        <span className={css.press} style={{ scale: String(0.5 + press * 0.5) }} />
      </Layer>
      <Layer
        x={pointer.x - 5}
        y={pointer.y - 4}
        o={pointing * Math.max(during(p, 3.62, 3.7, 4.82, 4.88), during(p, 5.2, 5.26, 5.4, 5.46))}
        z={9}
        style={{ pointerEvents: 'none' }}
        picture
      >
        <Pointer />
      </Layer>

      <Layer x={at.phone} y={mix(STAGE.h + at.below + 30, HELD.y, phone)} s={HELD.s} w={PHONE.w} h={PHONE.h} o={phone > 0 ? 1 : 0} z={5} near={p > 5.68 && p < 8.7} picture>
        <Phone time="10:10" waiting={step === 'stopped' || step === 'called' || step === 'answered' ? 1 : 0}>
          <Talk step={step} phone aloud={reached(p, TALKING)} />
        </Phone>
        <Touch {...ALLOW} on={calm ? 0 : during(p, 7.6, 7.67, 7.7, 7.75)} />
      </Layer>
      <Layer x={at.cards + 2} y={heightOf(0) - CARD.h / 2 - 34} o={during(p, 7.16, 7.32, 8.2, 8.3)} z={2} picture>
        <span className={css.still}>
          <IconDeviceLaptop size={18} stroke={1.5} />
          Still at work on your MacBook Pro
        </span>
      </Layer>

      {/* What came of it, under the three that made it: the page that was clicked through, for real. */}
      <Layer className={css.win} x={at.talk} y={LIVE.y + (1 - shipped) * 90} w={BROWSER.w} h={BROWSER.h} o={shipped} z={2} near={p > 7.5}>
        <div inert={shipped < 1} style={{ height: '100%' }} role="group" aria-label="Juno, as it was shipped">
          <Browser />
        </div>
      </Layer>
    </>
  );
}

/** `head` is where the page's header reads how far the story is, `--told`, in beats of scroll. */
export function DayWide({ head }: { head: RefObject<HTMLElement | null> }) {
  const story = useRef<HTMLElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const calm = useCalm();
  const { w, h } = useSize(pin);
  const scrolled = useStoryScroll(story, BEATS * TRAVEL, calm) / TRAVEL;
  useLayoutEffect(() => head.current?.style.setProperty('--told', scrolled.toFixed(4)), [head, scrolled]);
  const at = useMemo(() => layOut(w, Math.max(LEAST, h)), [w, h]);
  return (
    <section
      ref={story}
      className={css.story}
      style={{ '--least': `${LEAST}px`, '--scrolls': `${(BEATS + 0.1) * TRAVEL}px` } as CSSProperties}
    >
      <span id="how" className={css.anchor} style={{ top: FIRST_WORDS * TRAVEL }} />
      <div ref={pin} className={css.pin}>
        <div
          className={css.stage}
          style={{ ...at.corner, width: at.middle * 2, height: STAGE.h, transform: at.fit < 1 ? `scale(${at.fit})` : undefined }}
        >
          <Stage scrolled={scrolled} calm={calm} at={at} />
        </div>
      </div>
      {/* The story in words, for whoever does not see its pictures. */}
      <VisuallyHidden component="h2">{LINKS.how}</VisuallyHidden>
      <VisuallyHidden component="ol">
        {DAY.map(({ time, place, title, text }) => (
          <li key={time}>
            {time}, {place.toLowerCase()}. {title} {text}
          </li>
        ))}
      </VisuallyHidden>
    </section>
  );
}
