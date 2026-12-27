import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import {
  IconCalendarDown,
  IconCheck,
  IconChevronDown,
  IconClockHour4,
  IconCornerDownLeft,
  IconSearch,
  IconSend,
  IconUserPlus,
  IconUsers,
  type Icon,
} from '@tabler/icons-react';
import css from './Juno.module.css';

/*
 * Juno, the made-up team calendar the landing page's story is told on: the page whose
 * onboarding is designed there and then clicked through. The three ways out are drawn at
 * this size and shown small on the canvas; the checklist is also the prototype, and every
 * part of it answers a click, from the story's own pointer or from whoever reads the page.
 *
 * It has colours of its own (.ai/CONVENTIONS.md, "Visual design"): it is somebody else's
 * product, not part of Lines.
 */

/** A page of it, in its own pixels. */
export const JUNO = { w: 1120, h: 570 };

type Person = 'sam' | 'ines' | 'lea' | 'omar' | 'priya';

/** What has been done on the page so far. */
export interface Play {
  /** The invite is open over the page. */
  inviting: boolean;
  /** Who is picked in it. */
  picked: Person[];
  /** Who has been sent one. */
  invited: Person[];
  toast: boolean;
  hours: boolean;
  /** Everything done, and the checklist put away. */
  open: boolean;
  /** The event looked at. */
  event: string | null;
  /** Events put in by a click: day, and the hour they start. */
  added: [day: number, from: number][];
}

export const FRESH: Play = {
  inviting: false,
  picked: [],
  invited: [],
  toast: false,
  hours: false,
  open: false,
  event: null,
  added: [],
};

/** What somebody has clicked on a page, null while nobody has. The note that comes up on it goes by itself. */
export function usePlay(start: Play | null) {
  const [play, setPlay] = useState(start);
  const noted = play?.toast;
  useEffect(() => {
    if (!noted) return;
    const timer = setTimeout(() => setPlay((now) => now && { ...now, toast: false }), 2400);
    return () => clearTimeout(timer);
  }, [noted]);
  return [play, setPlay] as const;
}

/**
 * The prototype goes by the scroll (`script`) until someone clicks in it. From then on it is theirs, until
 * it is scrolled away.
 */
export function usePrototype(script: Play, up: boolean) {
  const [own, setOwn] = usePlay(null);
  const key = JSON.stringify(script);
  const scripted = useMemo(() => JSON.parse(key) as Play, [key]);
  useEffect(() => {
    if (!up) setOwn(null);
  }, [up, setOwn]);
  const play = own ?? scripted;
  return { play, theirs: own !== null, up, on: (change: Partial<Play>) => setOwn({ ...play, ...change }) };
}

const PEOPLE: Record<Person, { name: string; email: string; tones: [string, string] }> = {
  sam: { name: 'Sam Reed', email: 'sam@juno.app', tones: ['#d3d9e6', '#929db5'] },
  ines: { name: 'Ines Duarte', email: 'ines@juno.app', tones: ['#fadcae', '#e6a56f'] },
  lea: { name: 'Lea Kim', email: 'lea@juno.app', tones: ['#b8f5dc', '#66cfa4'] },
  omar: { name: 'Omar Haddad', email: 'omar@juno.app', tones: ['#c3d4fc', '#849cf0'] },
  priya: { name: 'Priya Nair', email: 'priya@juno.app', tones: ['#fbccd6', '#e58ba2'] },
};
const TO_INVITE: Person[] = ['lea', 'omar', 'priya'];
export const first = (who: Person) => PEOPLE[who].name.split(' ')[0];
export const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const FIRST = 8;
const LAST = 18;
/** An hour of the week, in pixels. */
const HOUR = 44;
/** Today, and how late it is. */
export const NOW = { day: 2, hour: 12.4 };

type Tone = 'mint' | 'amber' | 'sky' | 'rose';
interface Event {
  title: string;
  day: number;
  from: number;
  to: number;
  tone?: Tone;
  who?: string;
  fresh?: boolean;
}

const WEEK: Event[] = [
  { title: 'Planning', day: 0, from: 9, to: 10.5, tone: 'mint', who: 'Everyone' },
  { title: 'Design review', day: 0, from: 13, to: 15, tone: 'sky', who: 'Sam and Ines' },
  { title: 'Customer calls', day: 1, from: 10, to: 12, tone: 'amber', who: 'Ines' },
  { title: 'Focus', day: 1, from: 14, to: 16.5, who: 'Sam' },
  { title: 'Standup', day: 2, from: 9, to: 9.75, who: 'Everyone' },
  { title: 'Release', day: 2, from: 11, to: 13.5, tone: 'mint', who: 'Sam' },
  { title: 'Workshop', day: 3, from: 10, to: 11.5, tone: 'sky', who: 'Everyone' },
  { title: 'Ines is away', day: 3, from: 13, to: 17, tone: 'rose', who: 'Ines' },
  { title: 'Demo', day: 4, from: 11.5, to: 13, tone: 'amber', who: 'Everyone' },
  { title: 'Retro', day: 4, from: 15, to: 16.5, who: 'Everyone' },
];

export const clock = (hour: number) => `${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`;
/** The nth part of a page to appear while it is drawn on a canvas (`[data-drawing]` in the CSS). */
export const part = (n: number) => ({ '--part': n }) as CSSProperties;

export function Face({ who, fresh }: { who: Person; fresh?: boolean }) {
  const [from, to] = PEOPLE[who].tones;
  return (
    <span className={css.face} data-new={fresh || undefined} style={{ '--from': from, '--to': to } as CSSProperties}>
      {PEOPLE[who].name[0]}
    </span>
  );
}

export const Check = ({ on, fresh }: { on?: boolean; fresh?: boolean }) => (
  <span className={css.check} data-on={on || undefined} data-new={fresh || undefined}>
    <IconCheck size={12} stroke={3.2} />
  </span>
);

function Block({ event, on, looked }: { event: Event; on: () => void; looked: boolean }) {
  const { title, day, from, to, tone, who, fresh } = event;
  const times = `${clock(from)} to ${clock(to)}`;
  return (
    <>
      <button
        type="button"
        className={css.event}
        data-tone={tone}
        data-new={fresh || undefined}
        data-short={to - from < 1 || undefined}
        style={{ top: (from - FIRST) * HOUR + 2, height: (to - from) * HOUR - 4 }}
        onClick={on}
      >
        <b>{title}</b>
        {/* An hour has room for its name only. */}
        {to - from > 1 && <span>{times}</span>}
      </button>
      {looked && (
        <span className={css.look} data-left={day > 2 || undefined} style={{ top: (from - FIRST) * HOUR }}>
          <b>{title}</b>
          <span>{times}</span>
          <span>{who}</span>
        </span>
      )}
    </>
  );
}

function Ring({ done, of }: { done: number; of: number }) {
  return (
    <span className={css.ring}>
      <svg viewBox="0 0 46 46" aria-hidden="true">
        <circle cx={23} cy={23} r={20} />
        <circle cx={23} cy={23} r={20} pathLength={1} style={{ strokeDashoffset: 1 - done / of }} />
      </svg>
      {done}/{of}
    </span>
  );
}

function Task({ icon: Glyph, done, children, end }: { icon: Icon; done?: boolean; children: ReactNode; end: ReactNode }) {
  return (
    <li data-done={done || undefined}>
      <Glyph size={17} stroke={1.7} />
      <span>{children}</span>
      {end}
    </li>
  );
}

export interface PageProps {
  play: Play;
  /** Without it the page is a picture. */
  on?: (change: Partial<Play>) => void;
  /** What the story's own pointer is over, which no `:hover` can tell. */
  under?: string;
  /** Offers to start again once everything has been clicked. */
  again?: boolean;
}

/** What is in the week by now. */
export const eventsOf = ({ invited, added }: Play): Event[] => [
  ...WEEK,
  ...(invited.length ? [{ title: `Welcome ${list(invited.map(first))}`, day: 4, from: 9, to: 10.75, who: 'Everyone', fresh: true }] : []),
  ...added.map(([day, from]) => ({ title: 'New event', day, from, to: from + 1, who: 'Sam', fresh: true })),
];

type PartProps = Required<Pick<PageProps, 'play' | 'on'>>;

/** What is left to set up. `short` leaves out what is done from the start. */
export function SetUp({ play: { invited, hours }, on, nth, short }: PartProps & { nth: number; short?: boolean }) {
  const done = 2 + Number(invited.length > 0) + Number(hours);
  return (
    <div className={`${css.card} ${css.glass} ${css.part}`} style={part(nth)}>
      <div className={css.set}>
        <Ring done={done} of={4} />
        <div>
          <h3>{done === 4 ? 'You’re all set' : 'Set up Juno'}</h3>
          <p>{['', '', 'Two things left', 'One thing left', 'Everything is in place'][done]}</p>
        </div>
      </div>
      <ul>
        {!short && (
          <>
            <Task icon={IconUsers} done end={<Check on />}>
              Create your team
            </Task>
            <Task icon={IconCalendarDown} done end={<Check on />}>
              Import a calendar
            </Task>
          </>
        )}
        <Task
          icon={IconUserPlus}
          done={invited.length > 0}
          end={
            invited.length ? (
              <Check on fresh />
            ) : (
              <button type="button" className={css.small} data-spot="invite" onClick={() => on({ inviting: true, event: null })}>
                Invite
              </button>
            )
          }
        >
          Invite your team
        </Task>
        <Task
          icon={IconClockHour4}
          end={
            <button
              type="button"
              className={css.switch}
              data-spot="hours"
              role="switch"
              aria-checked={hours}
              aria-label="Working hours"
              onClick={() => on({ hours: !hours })}
            >
              <i />
            </button>
          }
        >
          Working hours
        </Task>
      </ul>
      <div className={css.finish} data-there={done === 4 || undefined}>
        <div>
          <button type="button" className={css.primary} data-spot="open" tabIndex={done < 4 ? -1 : 0} onClick={() => on({ open: true, event: null })}>
            Open my week
          </button>
        </div>
      </div>
    </div>
  );
}

/** Who to ask in, over the page, and the note once they have been. */
export function Invite({ play: { inviting, picked, invited, toast }, on }: PartProps) {
  const pick = (who: Person) => on({ picked: picked.includes(who) ? picked.filter((p) => p !== who) : [...picked, who] });
  return (
    <>
      <div className={css.over} data-on={inviting || undefined} onClick={(e) => e.target === e.currentTarget && on({ inviting: false, picked: [] })}>
        <div className={css.invite}>
          <div className={css.to}>
            <IconUserPlus size={19} stroke={1.7} />
            {picked.map((who) => (
              <span key={who} className={css.chip}>
                <Face who={who} />
                {first(who)}
              </span>
            ))}
            <i className={css.caret} />
            {!picked.length && 'Name or email'}
          </div>
          <div className={css.people}>
            <p>Suggested</p>
            {TO_INVITE.map((who) => (
              <button key={who} type="button" className={css.person} data-spot={who} role="checkbox" aria-checked={picked.includes(who)} onClick={() => pick(who)}>
                <Face who={who} />
                <span>
                  <b>{PEOPLE[who].name}</b>
                  <span>{PEOPLE[who].email}</span>
                </span>
                <Check on={picked.includes(who)} />
              </button>
            ))}
          </div>
          <div className={css.send}>
            <span>
              Can plan the week
              <IconChevronDown size={14} />
            </span>
            <button
              type="button"
              className={css.primary}
              data-spot="send"
              disabled={!picked.length}
              onClick={() => on({ inviting: false, picked: [], invited: picked, toast: true })}
            >
              <IconSend size={15} stroke={1.9} />
              {picked.length ? `Send ${picked.length} invite${picked.length === 1 ? '' : 's'}` : 'Send invites'}
            </button>
          </div>
        </div>
      </div>
      <span className={css.toast} data-on={toast || undefined}>
        <Check on />
        Invited {list(invited.map(first)) || 'your team'}
      </span>
    </>
  );
}

/** The week at once, with what is left to set up beside it. */
export function JunoPage({ play, on = () => {}, under, again }: PageProps) {
  const { inviting, invited, hours, open, event, added } = play;
  const events = eventsOf(play);
  const add = (day: number) => (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    // From the pixels on screen to the page's own: it may be drawn at any size.
    const box = e.currentTarget.getBoundingClientRect();
    const from = Math.min(LAST - 1, FIRST + Math.floor(((e.clientY - box.top) / box.height) * (LAST - FIRST)));
    // The second click of two lands beside what the first one put there, while that still grows.
    if (added.some(([d, hour]) => d === day && hour === from)) return;
    on({ added: [...added, [day, from]], event: null });
  };

  return (
    <div className={css.juno} data-behind={inviting || undefined} data-open={open || undefined} data-under={under}>
      <div className={css.all}>
        <div className={`${css.top} ${css.part}`} style={part(1)}>
          <span className={css.mark} />
          <b>Juno</b>
          <span className={css.when}>
            <b>June</b>Week 24
          </span>
          <span className={css.views}>
            <span data-on>Week</span>
            <span>Month</span>
            <span>People</span>
          </span>
          <span className={css.faces}>
            {invited.map((who) => (
              <Face key={who} who={who} fresh />
            ))}
            <Face who="ines" />
            <Face who="sam" />
          </span>
          <span className={css.search}>
            <IconSearch size={15} stroke={1.8} />
            Search
            <span>
              <kbd>⌘K</kbd>
            </span>
          </span>
        </div>
        <div className={css.body}>
          <div className={css.week}>
            <div className={css.grid} data-hours={hours || undefined}>
              <div className={`${css.times} ${css.part}`} style={part(2)}>
                {Array.from({ length: (LAST - FIRST) / 2 }, (_, i) => (
                  <span key={i} style={{ top: i * 2 * HOUR }}>
                    {FIRST + i * 2}:00
                  </span>
                ))}
              </div>
              {DAYS.map((name, day) => (
                <div key={name} className={`${css.day} ${css.part}`} style={part(2 + day)} data-today={day === NOW.day || undefined}>
                  <span className={css.dayName}>
                    <b>{8 + day}</b>
                    {name}
                  </span>
                  <div className={css.slots} style={{ height: (LAST - FIRST) * HOUR }} onClick={add(day)}>
                    <i className={css.off} style={{ top: 0, height: HOUR }} />
                    <i className={css.off} style={{ top: 9 * HOUR, height: HOUR }} />
                    {day === NOW.day && <i className={css.now} style={{ top: (NOW.hour - FIRST) * HOUR }} />}
                    {events
                      .filter((e) => e.day === day)
                      .map((e) => {
                        const key = `${e.title} ${e.day} ${e.from}`;
                        return <Block key={key} event={e} looked={event === key} on={() => on({ event: event === key ? null : key })} />;
                      })}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className={css.aside}>
            <SetUp play={play} on={on} nth={7} />
            <div className={`${css.next} ${css.glass} ${css.part}`} style={part(8)}>
              <i />
              <div>
                <b>Workshop</b>
                <p>Tomorrow at 10:00</p>
              </div>
              <span className={css.faces}>
                <Face who="ines" />
                <Face who="sam" />
              </span>
            </div>
          </div>
        </div>
      </div>

      <Invite play={play} on={on} />
      {open && again && (
        <button type="button" className={css.again} onClick={() => on(FRESH)}>
          Start again
        </button>
      )}
    </div>
  );
}

// --- the other two ways out ---------------------------------------------------------

type Dab = [day: number, row: number, rows: number, tone?: Tone];

export function Mini({ dabs }: { dabs: Dab[] }) {
  return (
    <div className={css.mini}>
      {dabs.map(([day, row, rows, tone]) => (
        <i key={`${day}-${row}`} data-tone={tone} style={{ gridColumn: day, gridRow: `${row} / span ${rows}` }} />
      ))}
    </div>
  );
}

const ROOMS: Dab[] = [[1, 1, 2, 'sky'], [2, 2, 2], [3, 1, 1, 'mint'], [3, 3, 2, 'sky'], [4, 2, 1, 'amber'], [1, 4, 1], [4, 4, 1, 'sky']];
const AWAY = new Set([4, 5, 11, 12, 18, 23]);
const WORKING: [who: Person, width: number][] = [['ines', 92], ['sam', 118], ['priya', 74]];

/** Asks only what the calendar needs to open. */
export function JunoQuestion() {
  const picks: [label: string, picture: ReactNode][] = [
    [
      'Who is working',
      <div className={css.lineup}>
        {WORKING.map(([who, width]) => (
          <span key={who}>
            <Face who={who} />
            <i style={{ width }} />
            <i />
          </span>
        ))}
      </div>,
    ],
    [
      'Who is away',
      <div className={css.dots}>
        {Array.from({ length: 28 }, (_, i) => (
          <i key={i} data-on={AWAY.has(i) || undefined} />
        ))}
      </div>,
    ],
    ['What is booked', <Mini dabs={ROOMS} />],
  ];
  return (
    <div className={css.juno}>
      <div className={css.ask}>
        <span className={`${css.mark} ${css.part}`} style={part(1)} />
        <h2 className={css.part} style={part(2)}>
          What should your team see first?
        </h2>
        <p className={css.part} style={part(3)}>
          Juno opens on it every morning.
        </p>
        <div className={css.picks}>
          {picks.map(([label, picture], i) => (
            <div key={label} className={`${css.pick} ${css.glass} ${css.part}`} style={part(4 + i)} data-on={i === 0 || undefined}>
              {picture}
              <span>
                {label}
                <kbd>{i + 1}</kbd>
              </span>
            </div>
          ))}
        </div>
        <span className={`${css.primary} ${css.part}`} style={part(7)}>
          Continue
          <IconCornerDownLeft size={15} stroke={2} />
        </span>
      </div>
    </div>
  );
}

export const SPRINT: Dab[] = [
  [1, 1, 1, 'amber'],
  [1, 2, 3, 'mint'],
  [1, 6, 2],
  [2, 1, 2],
  [2, 4, 3, 'mint'],
  [3, 2, 2, 'sky'],
  [3, 5, 3, 'mint'],
  [4, 1, 3, 'mint'],
  [4, 5, 1, 'rose'],
  [4, 7, 2],
  [5, 2, 2],
  [5, 5, 2, 'amber'],
  [2, 8, 1, 'sky'],
];
export const TEMPLATES: [name: string, hint: string][] = [
  ['Support rota', 'Shifts by day'],
  ['Product sprint', 'Focus time and reviews'],
  ['Studio bookings', 'Rooms and people'],
];

/** Starts from a week that is already filled in. */
export function JunoTemplates() {
  return (
    <div className={css.juno}>
      <div className={css.from}>
        <div>
          <h2 className={css.part} style={part(1)}>
            Start from a week that works
          </h2>
          <p className={css.part} style={part(2)}>
            Pick the one closest to yours. You can change all of it.
          </p>
          <div className={css.weeks}>
            {TEMPLATES.map(([name, hint], i) => (
              <span key={name} className={css.part} style={part(3 + i)} data-on={i === 1 || undefined}>
                <b>{name}</b>
                <span>{hint}</span>
              </span>
            ))}
          </div>
          <span className={`${css.primary} ${css.part}`} style={part(6)}>
            Use this week
          </span>
        </div>
        <div className={`${css.big} ${css.glass} ${css.part}`} style={part(7)}>
          <Mini dabs={SPRINT} />
        </div>
      </div>
    </div>
  );
}
