import { memo, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { IconHandFinger, IconLock, IconPlayerPlay } from '@tabler/icons-react';
import { AgentList } from './agents';
import { MadeBadge } from './Badge';
import { GetStarted, GetTheApp } from './buttons';
import { HERO, POCKET_DAY } from './content';
import { CREWMEN, JOBS, PROMPT, doing, type Crewman, type Step } from './crew';
import { FRESH, usePlay, usePrototype, type Play } from './Juno';
import { JUNO_PHONE, JunoPhone, JunoPhoneQuestion, JunoPhoneTemplates } from './JunoPhone';
import { Frame, Mark, Push, SessionCard, SharedFile, Touch } from './pictures';
import { Layer, during, glide, mix, ramp, reached, useCalm, useSize, useStoryScroll } from './scroll';
import { Swipe } from './Swipe';
import { Field, JobMark, Talk, type Voice } from './Talk';
import css from './Day.module.css';

/*
 * The landing page's story on a phone. One thing is on screen at a time: the picture stays under the
 * header while the words that go with it come up from below, stop under it, and make way for the next.
 * Two of the pictures are the reader's own to touch: the designs, which swipe, and the prototype, which
 * answers every tap. Between Lines and what it runs are the lines of its logo, which on a screen this
 * narrow go down the side.
 */

/**
 * How far the page scrolls while each of them is told. A swipe goes some 570 px, and anything there is to
 * read needs most of one: the train has four such pictures, one after another.
 */
const TRAVEL = [640, 560, 660, 780, 900, 1700, 560];
/** Where the page's header draws its segments. */
export const ENDS = TRAVEL.map((_, i) => TRAVEL.slice(0, i + 1).reduce((sum, travel) => sum + travel));
const LENGTH = ENDS[ENDS.length - 1];
/** The header's own height: the story starts under it (Head.module.css). */
const HEAD = 52;

/** Where the story is once the page has scrolled this far into it: 2.5 is halfway through the third. */
function placeAt(scrolled: number) {
  const i = ENDS.findIndex((end) => scrolled < end);
  return i < 0 ? ENDS.length : i + (scrolled - (ENDS[i] - TRAVEL[i])) / TRAVEL[i];
}

const PROGRESS: [from: number, step: Step][] = [
  [0, 'quiet'],
  [0.6, 'asked'],
  [1.08, 'started'],
  [1.3, 'going'],
  [1.52, 'busy'],
  [2.5, 'drawn'],
  [2.9, 'linked'],
  [3.8, 'clash'],
  [4.2, 'sorting'],
  [4.34, 'sorted'],
  [4.48, 'ready'],
  [4.56, 'ordering'],
  [4.68, 'ordered'],
  [4.92, 'stopped'],
  [5.22, 'called'],
  [5.29, 'answered'],
  [5.62, 'allowed'],
  [5.7, 'first'],
  [5.91, 'home'],
];

/** With less motion, one picture after another without moving anything: from where, and which. */
const MOMENTS: [from: number, shows: number][] = [
  [0, 0],
  [0.2, 0.55],
  [0.7, 1.2],
  [1.3, 1.6],
  [2, 2.46],
  [2.6, 2.7],
  [3, 3.02],
  [3.2, 3.36],
  [3.41, 3.47],
  [3.53, 3.6],
  [3.66, 3.72],
  [4, 4.16],
  [4.3, 4.42],
  [4.6, 4.8],
  [5, 5.03],
  [5.11, 5.2],
  [5.25, 5.4],
  [5.62, 5.8],
  [5.89, 7],
];

// --- where things stand --------------------------------------------------------------------

/** The stage is drawn for a phone this wide, and needs at least this much height. */
const W = 390;
const LEAST = 370;
/** What hangs on the lines, and what stands by itself. */
const HUNG = { x: 64, w: 306, h: 66, apart: 76 };
const FULL = { x: 20, w: 350 };
/** What was asked, as it leaves the field and as it stands: three lines of it, or four. Then what Lines says, and the cards. */
const ASKED = { from: { x: 62, w: 274 }, w: 330, says: 98, cards: 137, tall: 355 };

/** Down from Lines, and round a corner to what it runs: the nearest turns first, as in its logo. */
const down = (x: number, from: number, to: number, end: number) => `M ${x} ${from} V ${to - 14} Q ${x} ${to} ${x + 14} ${to} H ${end}`;
/** Out of a card to the left, down, and back in under it. */
const round = (x: number, from: number, to: number) =>
  `M ${HUNG.x} ${from} H ${x + 14} Q ${x} ${from} ${x} ${from + 14} V ${to - 14} Q ${x} ${to} ${x + 14} ${to} H ${HUNG.x}`;

interface TieProps {
  d: string;
  /** How much of it there is. */
  drawn: number;
  /** A word on its way along it, 0 to 1. */
  word?: number;
  file?: 'open' | 'settled';
}
const Tie = ({ d, drawn, word = 0, file }: TieProps) => (
  <>
    <path
      data-to={file && 'file'}
      data-settled={file === 'settled' || undefined}
      d={d}
      pathLength={1}
      strokeDasharray="1 2"
      strokeDashoffset={1 - drawn}
      opacity={drawn > 0.01 ? 1 : 0}
    />
    {word > 0 && word < 1 && <path className={css.word} d={d} pathLength={100} strokeDasharray="22 200" strokeDashoffset={22 - word * 122} />}
  </>
);

/** What Lines says over them, next to its mark. */
const Line = ({ children }: { children: string }) => (
  <p className={css.line}>
    <Mark size={15} />
    {children}
  </p>
);

/** Where a card is: under the request, beside the file, and then in the order they ship. */
function cardAt(who: Crewman, p: number, { asked, clash, order }: { asked: number; clash: number; order: number }) {
  const i = CREWMEN.indexOf(who);
  if (p < 3) return { y: asked + ASKED.cards + i * HUNG.apart, o: Math.min(glide(p, 0.9 + i * 0.06, 1.02 + i * 0.06), 1 - glide(p, 1.7, 1.78)) };
  const swap = glide(p, 4.56, 4.72);
  return {
    y: mix(clash + i * HUNG.apart, order + 42 + ((i + 1) % CREWMEN.length) * HUNG.apart, swap),
    o: Math.min(who === 'postgres' ? glide(p, 4.54, 4.66) : glide(p, 3.84 + i * 0.05, 3.96 + i * 0.05), 1 - glide(p, 4.84, 4.9)),
  };
}

// --- the designs ------------------------------------------------------------------------------

const DESIGNS: { id: string; name: string; page: ReactNode }[] = [
  { id: 'question', name: 'One question', page: <JunoPhoneQuestion /> },
  { id: 'checklist', name: 'Checklist', page: <JunoPhone play={FRESH} /> },
  { id: 'templates', name: 'Templates', page: <JunoPhoneTemplates /> },
];
const PICKED = 1;
/** A design in the row, this much of its size, and the gap to the next. */
const SHOWN = { s: 0.8, w: JUNO_PHONE.w * 0.8, h: JUNO_PHONE.h * 0.8, gap: 16 };

const Designs = memo(function Designs({ to, calm }: { to: number; calm: boolean }) {
  return (
    <Swipe label="Three designs" to={to} calm={calm} className={css.designs} style={{ gap: SHOWN.gap, paddingInline: (W - SHOWN.w) / 2 }}>
      {DESIGNS.map(({ id, name, page }, i) => (
        <Frame key={id} id={id} name={name} picked={to === PICKED && i === PICKED} width={SHOWN.w} height={SHOWN.h}>
          <div inert style={{ width: JUNO_PHONE.w, transform: `scale(${SHOWN.s})`, transformOrigin: '0 0' }}>
            {page}
          </div>
        </Frame>
      ))}
    </Swipe>
  );
});

// --- trying it ----------------------------------------------------------------------------------

const TAPS = { invite: 3.06, lea: 3.2, omar: 3.29, send: 3.41, hours: 3.53, open: 3.66 };
type Tap = keyof typeof TAPS;
/** Where a finger goes, in the page's own pixels. */
const SPOTS: Record<Tap, [x: number, y: number]> = {
  invite: [294, 318],
  lea: [172, 220],
  omar: [172, 270],
  send: [258, 370],
  hours: [304, 360],
  open: [175, 360],
};
const TAPPED = Object.keys(TAPS) as Tap[];
const played = (p: number): Play => ({
  ...FRESH,
  inviting: p >= TAPS.invite && p < TAPS.send,
  picked: p < TAPS.lea || p >= TAPS.send ? [] : p < TAPS.omar ? ['lea'] : ['lea', 'omar'],
  invited: p >= TAPS.send ? ['lea', 'omar'] : [],
  toast: p >= TAPS.send && p < 3.51,
  hours: p >= TAPS.hours,
  open: p >= TAPS.open,
});

// --- the end of it --------------------------------------------------------------------------------

/** The conversation out loud. */
const TALKING: [from: number, phase: Voice | null][] = [
  [0, null],
  [5.11, 'hearing'],
  [5.22, 'thinking'],
  [5.29, 'speaking'],
  [5.5, 'listening'],
];
/** Where "Run command" is, up from the foot of the conversation. */
const RUN = { x: 312, up: 130 };
/** How tall it all ends: the three that are in, and the page they made. */
const HOME = 114 + 14 + 32 + JUNO_PHONE.h;

/** The three that are in, in the order they shipped, and what came of it: the page that was tapped through, for real. */
const Home = memo(function Home() {
  const [play, setPlay] = usePlay(FRESH);
  return (
    <>
      <ul className={css.done}>
        {(['postgres', 'invites', 'onboarding'] as const).map((who) => (
          <li key={who}>
            <JobMark who={who} step="home" />
            <b>{JOBS[who].name}</b>
            <small>{doing(who, 'home').words.replace('Shipped. ', '')}</small>
          </li>
        ))}
      </ul>
      <div className={css.live} role="group" aria-label="Juno, as it was shipped">
        <span>
          <IconLock size={11} stroke={1.8} />
          juno.app
        </span>
        <JunoPhone play={play ?? FRESH} on={(change) => setPlay({ ...FRESH, ...play, ...change })} again />
      </div>
    </>
  );
});

/** `h` is how much height there is for `W` of width. */
function Stage({ p, h, calm }: { p: number; h: number; calm: boolean }) {
  const step = reached(p, PROGRESS);
  /** The top of something this tall, in the middle of what there is. */
  const middle = (tall: number) => Math.max(8, (h - tall) / 2);
  const at = { asked: middle(ASKED.tall), clash: middle(332), order: middle(260) };
  const places = CREWMEN.map((who) => ({ who, ...cardAt(who, p, at) }));

  /** The request: typed, then said. */
  const typed = PROMPT.slice(0, 11 + Math.round(ramp(p, 0, 0.5) * (PROMPT.length - 11)));
  const sent = glide(p, 0.6, 0.84);
  const field = middle(160);
  const asked = 1 - glide(p, 1.7, 1.78);
  const drawn = (i: number) => glide(p, 0.86 + i * 0.06, 1.04 + i * 0.06);

  const designs = { y: middle(SHOWN.h + 48), o: Math.min(glide(p, 1.74, 1.82), 1 - glide(p, 2.82, 2.9)) };
  const { play, on, theirs, up } = usePrototype(played(p), p > 2.86 && p < 3.8);
  const tries = Math.min(ramp(p, 2.79, 2.82), 1 - glide(p, 3.76, 3.84));
  /** The picked one, from where it is in the row to as large as fits under its label. */
  const grown = glide(p, 2.82, 2.98);
  const large = Math.min(1, (h - 44) / JUNO_PHONE.h);
  const label = middle(JUNO_PHONE.h * large + 28);
  const page = {
    x: mix((W - SHOWN.w) / 2, (W - JUNO_PHONE.w * large) / 2, grown),
    y: mix(designs.y + 28, label + 28, grown),
    s: mix(SHOWN.s, large, grown),
  };

  const settled = p >= 4.34;
  const file = { y: at.clash + 2 * HUNG.apart + 24, o: Math.min(glide(p, 3.94, 4.04), 1 - glide(p, 4.48, 4.56)) };
  const ordered = Math.min(glide(p, 4.68, 4.78), 1 - glide(p, 4.84, 4.9));

  const alert = Math.min(glide(p, 4.86, 5), 1 - glide(p, 5.1, 5.14));
  const talks = Math.min(glide(p, 5.11, 5.16), 1 - glide(p, 5.87, 5.91));
  const talk = { h: Math.min(h - 8, 440) };
  const home = glide(p, 5.88, 5.95);
  const ends = Math.min(1, (h - 20) / HOME);

  return (
    <>
      <Layer
        x={FULL.x}
        y={field}
        w={FULL.w}
        o={1 - glide(p, 0.6, 0.64)}
        near={p < 0.9}
        style={{ '--typed': p < 0.6 ? 1 : 0 } as CSSProperties}
        picture
      >
        <Field words={typed} phone />
      </Layer>
      <Layer
        x={mix(ASKED.from.x, W - 20 - ASKED.w, sent)}
        y={mix(field + 10, at.asked, sent)}
        s={mix(1.14, 1, sent)}
        w={mix(ASKED.from.w, ASKED.w, sent)}
        o={p < 0.6 ? 0 : asked}
        near={p > 0.3 && p < 2}
        style={{ '--sent': sent } as CSSProperties}
        picture
      >
        <p className={css.asked}>{PROMPT}</p>
      </Layer>
      <Layer x={FULL.x} y={at.asked + ASKED.says} w={FULL.w} o={Math.min(glide(p, 0.8, 0.88), asked)} near={p < 2} picture>
        <Line>{p < 1.08 ? 'Starting a session for each.' : 'All three are running.'}</Line>
      </Layer>
      <Layer o={asked} near={p > 0.6 && p < 2} picture>
        <svg className={css.ties} width={W} height={h}>
          {CREWMEN.map((who, i) => (
            <Tie
              key={who}
              d={down(44 - i * 6, at.asked + ASKED.says + 32, at.asked + ASKED.cards + i * HUNG.apart + HUNG.h / 2, HUNG.x)}
              drawn={drawn(i)}
              word={ramp(p, 1.2 + i * 0.13, 1.42 + i * 0.13)}
            />
          ))}
        </svg>
      </Layer>

      <Layer
        y={designs.y}
        w={W}
        o={designs.o}
        near={p > 0.9 && p < 3.2}
        style={
          {
            '--draw-question': ramp(p, 1.76, 2.14),
            '--draw-checklist': ramp(p, 1.9, 2.3),
            '--draw-templates': ramp(p, 2.04, 2.44),
            pointerEvents: designs.o > 0.6 ? 'auto' : 'none',
          } as CSSProperties
        }
      >
        <Designs to={p > 2.52 ? PICKED : 0} calm={calm} />
      </Layer>

      <Layer {...page} w={JUNO_PHONE.w} h={JUNO_PHONE.h} o={tries} near={p > 2 && p < 4.2} style={{ pointerEvents: tries > 0.6 ? 'auto' : 'none' }}>
        <div className={css.tried} role="group" aria-label="Juno, a sample product to tap through">
          <JunoPhone play={play} on={on} again={theirs} under={theirs || calm ? undefined : TAPPED.find((tap) => Math.abs(p - TAPS[tap]) < 0.03)} />
        </div>
        {!theirs &&
          !calm &&
          up &&
          TAPPED.map((tap) => (
            <Touch
              key={tap}
              x={SPOTS[tap][0]}
              y={SPOTS[tap][1]}
              on={during(p, TAPS[tap] - 0.05, TAPS[tap], TAPS[tap] + 0.01, TAPS[tap] + 0.05)}
            />
          ))}
      </Layer>
      <Layer x={FULL.x} y={label} w={FULL.w} o={Math.min(grown, tries)} near={p > 2 && p < 4.2} picture>
        <p className={css.over}>
          <span>
            <IconPlayerPlay size={12} stroke={1.6} />
            Preview
          </span>
          <span>
            <IconHandFinger size={13} stroke={1.6} />
            Yours to try
          </span>
        </p>
      </Layer>

      <Layer o={Math.max(file.o, ordered)} near={p > 3.4 && p < 5} picture>
        <svg className={css.ties} width={W} height={h}>
          {file.o > 0 &&
            [0, 1].map((i) => (
              <Tie
                key={i}
                d={round(30 + i * 12, at.clash + i * HUNG.apart + HUNG.h / 2, file.y + 54 + (0.5 - i) * 12)}
                drawn={glide(p, 3.98 + i * 0.03, 4.1 + i * 0.03)}
                file={settled ? 'settled' : 'open'}
              />
            ))}
          {ordered > 0 &&
            CREWMEN.map((_, i) => (
              <Tie key={i} d={down(37, at.order + 32, at.order + 42 + i * HUNG.apart + HUNG.h / 2, HUNG.x)} drawn={glide(p, 4.68, 4.78)} />
            ))}
        </svg>
      </Layer>
      <Layer x={HUNG.x} y={file.y} w={HUNG.w} o={file.o} near={p > 3.4 && p < 5} picture>
        <SharedFile asked={p >= 4.2} settled={settled} />
      </Layer>
      <Layer x={FULL.x} y={at.order} w={FULL.w} o={ordered} near={p > 4 && p < 5.2} picture>
        <Line>Postgres first. The other two build on it.</Line>
      </Layer>

      {places.map(({ who, y, o }) => (
        <Layer key={who} x={HUNG.x} y={y} w={HUNG.w} o={o} z={who === 'postgres' ? 3 : 2} near={p < 2.2 || (p > 3.4 && p < 5.2)} picture>
          <SessionCard who={who} step={step} />
        </Layer>
      ))}
      {CREWMEN.map((_, i) => (
        <Layer key={i} x={25} y={at.order + 42 + i * HUNG.apart + HUNG.h / 2 - 12} o={ordered} z={4} near={p > 4 && p < 5.2} picture>
          <span className={css.order}>{i + 1}</span>
        </Layer>
      ))}

      <Layer x={FULL.x} y={middle(196) + (1 - glide(p, 4.86, 5)) * -24} w={FULL.w} o={alert} z={5} near={p > 4 && p < 5.5} picture>
        <div className={css.lock}>
          <span>10:10</span>
          <Push title="Move to Postgres" status="Needs permission" />
        </div>
      </Layer>
      <Layer y={middle(talk.h)} w={W} h={talk.h} o={talks} z={5} near={p > 4 && p < 6.4} picture>
        <Talk step={step} phone bare aloud={reached(p, TALKING)} />
        <Touch x={RUN.x} y={talk.h - RUN.up} on={calm ? 0 : during(p, 5.56, 5.61, 5.62, 5.66)} />
      </Layer>

      <Layer
        x={(W - FULL.w * ends) / 2}
        y={middle(HOME * ends)}
        w={FULL.w}
        s={ends}
        o={home}
        z={6}
        near={p > 5}
        style={{ pointerEvents: home > 0.6 ? 'auto' : 'none' }}
      >
        <Home />
      </Layer>
    </>
  );
}

/** What the page opens with. */
export const HeroNarrow = memo(function HeroNarrow() {
  return (
    <div className={css.hello}>
      <MadeBadge />
      <h1>{HERO.title}</h1>
      <p>{HERO.text}</p>
      <div>
        <GetTheApp fullWidth />
        <GetStarted fullWidth arrow={false} />
      </div>
      <small>
        {HERO.facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </small>
      <AgentList />
    </div>
  );
});

/** `head` is where the page's header reads how far the story is, `--told`, in what it has scrolled. */
export function DayNarrow({ head }: { head: RefObject<HTMLElement | null> }) {
  const start = useRef<HTMLSpanElement>(null);
  const held = useRef<HTMLDivElement>(null);
  const calm = useCalm();
  const { w, h } = useSize(held);
  const scrolled = useStoryScroll(start, LENGTH, calm);
  useLayoutEffect(() => head.current?.style.setProperty('--told', scrolled.toFixed(1)), [head, scrolled]);
  const told = placeAt(scrolled);
  const p = calm ? reached(told, MOMENTS) : told;
  /** As large as the width allows, and smaller where the screen is too short for it. */
  const fit = Math.min(w / W, h / LEAST);
  return (
    <section className={css.day}>
      <span ref={start} id="how" className={css.anchor} style={{ top: -HEAD }} />
      <div ref={held} className={css.held} style={{ '--y': `${calm ? 0 : told * -70}px` } as CSSProperties}>
        <div className={css.stage} style={{ left: (w - W * fit) / 2, width: W, height: h / fit, transform: `scale(${fit})` }}>
          <Stage p={p} h={h / fit} calm={calm} />
        </div>
      </div>
      <ol className={css.beats}>
        {POCKET_DAY.map(({ time, place, title, text }, i) => (
          <li key={time} style={{ height: TRAVEL[i] }}>
            <div>
              <p>
                <b>{time}</b>
                {place}
              </p>
              <h2>{title}</h2>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
