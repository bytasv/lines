import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  IconArrowBackUp,
  IconArrowsHorizontal,
  IconCheck,
  IconDeviceDesktop,
  IconDeviceLaptop,
  IconDeviceMobile,
  IconMicrophone,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconRocket,
  IconServer2,
  IconTargetArrow,
  IconTerminal2,
  IconUser,
  IconWorld,
  type Icon,
} from '@tabler/icons-react';
import type { ModelProvider } from '@lines/shared';
import { ProviderMark } from '../ProviderMark';
import { NEXT, NOW, type Agent } from './content';
import { FRESH, JUNO, JunoPage } from './Juno';
import { JUNO_PHONE, JunoPhone } from './JunoPhone';
import { Mark } from './pictures';
import { bend } from './scroll';
import css from './drawings.module.css';

/*
 * The drawings on the page after the story. They are made of what the logo is made of, as fine as a
 * pen would draw it: lines that turn round corners side by side, and grey bars for words. Lines are
 * grey and a light goes along one now and then. Where a drawing needs real words they are the ones of
 * the story's own day. Hue is only a status, as in the app.
 *
 * Nobody has to see them: what each one says is in the words under it.
 */

type Tone = 'blue' | 'green' | 'yellow' | 'red';

/** The widths of a drawing: all twelve of the page's columns, seven, five and four (SectionsWide.module.css). */
const FULL = 1076;
const WIDE = 627;
const SIDE = 448;
const THIRD = 358;

interface ArtProps {
  w: number;
  h?: number;
  lines?: ReactNode;
  /** Something in it can be used. */
  live?: boolean;
  children?: ReactNode;
}

/** A drawing: its lines, and over them what is made of words. */
const Art = ({ w, h = 208, lines, live, children }: ArtProps) => (
  <div className={css.art} style={{ minWidth: w, height: h }} aria-hidden={!live || undefined}>
    {lines && (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        {lines}
      </svg>
    )}
    {children}
  </div>
);

/** At a place in a drawing: its top left corner, or its middle. */
const At = ({ x, y, w, middle, children }: { x: number; y: number; w?: number; middle?: boolean; children: ReactNode }) => (
  <div className={css.at} data-middle={middle || undefined} style={{ left: x, top: y, width: w }}>
    {children}
  </div>
);

/** A line, `ink` where it is what the drawing is about. With `light`, one goes along it: so many seconds in, and then again and again. */
const Line = ({ d, ink, light }: { d: string; ink?: boolean; light?: number }) => (
  <>
    <path data-ink={ink || undefined} d={d} />
    {light !== undefined && <path className={css.beam} d={d} pathLength={100} style={{ animationDelay: `${light}s` }} />}
  </>
);

/** Where something is still to come. */
const DOTTED = '1.5 5';

const Dot = ({ x, y, tone, r = 4 }: { x: number; y: number; tone?: Tone; r?: number }) => (
  <circle className={css.dot} data-tone={tone} cx={x} cy={y} r={r} />
);
const Joint = ({ x, y, r = 2.5 }: { x: number; y: number; r?: number }) => <circle className={css.joint} cx={x} cy={y} r={r} />;
const Light = ({ tone }: { tone: Tone }) => <i className={css.light} data-tone={tone} />;
/** Words nobody has to read. */
const Bars = ({ x, y, of, apart = 11 }: { x: number; y: number; of: number[]; apart?: number }) => (
  <g className={css.bars}>
    {of.map((w, i) => (
      <rect key={i} x={x} y={y + i * apart} width={w} height={3} rx={1.5} />
    ))}
  </g>
);

const Chip = ({ width, end, children }: { width?: number; /** It keeps to the right of where it is. */ end?: boolean; children: ReactNode }) => (
  <span className={css.chip} style={{ width, float: end ? 'right' : undefined }}>
    {children}
  </span>
);

// --- you do not have to watch ----------------------------------------------------------------

const MACHINES: [name: string, icon: Icon][] = [
  ['MacBook Pro', IconDeviceLaptop],
  ['Mac mini', IconDeviceDesktop],
  ['Linux box', IconServer2],
];
const WAITING: { tone: Tone; name: string; what: string; acts: string[] }[] = [
  { tone: 'yellow', name: 'Move to Postgres', what: 'Wants to migrate staging', acts: ['Allow'] },
  { tone: 'yellow', name: 'Weekly digest', what: 'Which day should it go out?', acts: ['Mon', 'Fri'] },
  { tone: 'green', name: 'Calendar drag', what: 'Done. 22 tests pass', acts: ['Reply'] },
];

/** Three machines, one list. */
export function InboxArt() {
  const list = { x: 306, y: 25, head: 30, row: 44 };
  return (
    <Art
      w={WIDE}
      lines={MACHINES.map(([name], i) => (
        <Line key={name} d={bend(166, 43 + i * 61, list.x, list.y + list.head + list.row * (i + 0.5), 12)} light={i * 2.3} />
      ))}
    >
      {MACHINES.map(([name, Glyph], i) => (
        <At key={name} x={40} y={29 + i * 61}>
          <Chip width={126}>
            <Glyph size={15} stroke={1.4} />
            {name}
          </Chip>
        </At>
      ))}
      <At x={list.x} y={list.y} w={281}>
        <div className={css.list}>
          <p>
            Needs you <b>2</b>
            <kbd>⌘J</kbd>
          </p>
          {WAITING.map(({ tone, name, what, acts }) => (
            <div key={name}>
              <Light tone={tone} />
              <span>
                <strong>{name}</strong>
                <small>{what}</small>
              </span>
              {acts.map((act) => (
                <b key={act}>{act}</b>
              ))}
            </div>
          ))}
        </div>
      </At>
    </Art>
  );
}

const Alert = ({ title, status }: { title: string; status: string }) => (
  <div className={css.alert}>
    <Mark size={15} />
    <div>
      <strong>{title}</strong>
      <small>{status}</small>
    </div>
    <small>now</small>
  </div>
);

/** A phone that buzzes. */
export function PushArt() {
  const middle = SIDE / 2;
  const buzz = [0, 1, 2].map((i) => {
    const x = middle - 146 - i * 11;
    return <path key={i} data-ink d={`M ${x} ${84 - i * 9} Q ${x - 9 - i * 2} 112 ${x} ${140 + i * 9}`} />;
  });
  return (
    <Art
      w={SIDE}
      lines={
        <>
          <g className={css.buzz}>{buzz}</g>
          <g className={css.buzz} transform={`translate(${SIDE} 0) scale(-1 1)`}>
            {buzz}
          </g>
        </>
      }
    >
      <At x={middle - 82} y={26} w={164}>
        <div className={css.phone}>10:10</div>
      </At>
      <At x={middle - 128} y={92} w={256}>
        <Alert title="Move to Postgres" status="Needs permission" />
      </At>
      <At x={middle - 116} y={147} w={232}>
        <div className={css.second}>
          <Alert title="Redesign onboarding" status="Plan ready" />
        </div>
      </At>
    </Art>
  );
}

/** A line that goes round until it is there. */
const COIL = (() => {
  const [from, foot, step, r] = [46, 164, 98, 53];
  const points = Array.from({ length: 181 }, (_, i) => {
    const turn = (i / 60) * Math.PI * 2;
    return `${(from + (step * i) / 60 + r * Math.sin(turn)).toFixed(1)} ${(foot - r + r * Math.cos(turn)).toFixed(1)}`;
  });
  return { d: `M -8 ${foot} L ${points.join(' L ')} H 382`, middle: (i: number) => from + step * (i + 0.5), up: foot - r - 8, foot };
})();
const TURNS: [tone: Tone, left: string][] = [
  ['red', '4 fail'],
  ['red', '1 fails'],
  ['green', '0 fail'],
];

export const GoalArt = () => (
  <Art
    w={SIDE}
    lines={
      <>
        <Line ink d={COIL.d} light={1} />
        <circle className={css.end} cx={396} cy={COIL.foot} r={14} />
      </>
    }
  >
    <At x={36} y={14}>
      <Chip>
        <IconTargetArrow size={14} stroke={1.5} />
        Goal: every test passes
      </Chip>
    </At>
    {TURNS.map(([tone, left], i) => (
      <At key={left} x={COIL.middle(i)} y={COIL.up} middle>
        <span className={css.count}>
          <Light tone={tone} />
          {left}
        </span>
      </At>
    ))}
    <At x={396} y={COIL.foot} middle>
      <IconCheck className={css.done} size={14} stroke={2} />
    </At>
  </Art>
);

/** A voice, as a ribbon of lines: a flat one at both ends, and as loud in the middle as it gets. */
const voiceOf = (w: number, waves: number) =>
  Array.from({ length: 7 }, (_, k) => {
    const points = Array.from({ length: 181 }, (_, i) => {
      const t = i / 180;
      const y = 104 + Math.sin(t * Math.PI) ** 6 * (54 - k * 7) * Math.sin(t * Math.PI * waves + k * 0.36);
      return `${(t * w).toFixed(1)} ${y.toFixed(1)}`;
    });
    return `M ${points.join(' L ')}`;
  });
const VOICE = voiceOf(WIDE, 14);
/** As wide as a card on a phone (SectionsNarrow.tsx). */
export const CARD = 312;
const SHORT_VOICE = voiceOf(CARD, 8);

export const VoiceArt = ({ phone }: { phone?: boolean }) => (
  <Art
    w={phone ? CARD : WIDE}
    lines={(phone ? SHORT_VOICE : VOICE).map((d, i) => (
      <path key={d} className={css.voice} data-ink d={d} style={{ opacity: 1 - i * 0.135, animationDelay: `${i * -0.09}s` }} />
    ))}
  >
    <At x={phone ? 16 : 40} y={26}>
      <Chip>
        <IconMicrophone size={14} stroke={1.5} />
        What’s left on team invites?
      </Chip>
    </At>
    <At x={phone ? CARD - 16 - 260 : WIDE - 40 - 230} y={153} w={phone ? 260 : 230}>
      <Chip end>
        <Mark size={11} />
        Two tests. I’ll say when they pass.
      </Chip>
    </At>
  </Art>
);

// --- every agent, your way of working ----------------------------------------------------------------

/** One of them: with its own mark if it works, a place kept for it if it is to come, and room for yours. */
const One = ({ agent }: { agent: Agent | null }) => (
  <div className={css.one} data-now={agent?.provider && ''}>
    <span>{agent ? agent.provider ? <ProviderMark provider={agent.provider} size={17} /> : <i /> : <IconPlus size={17} stroke={1.5} />}</span>
    {agent?.name ?? 'Yours?'}
  </div>
);

/** All of them on the lines Lines holds: the ones that work are drawn, the ones to come are dotted. */
export function AgentsArt() {
  const agents = [...NOW, ...NEXT, null];
  const column = FULL / agents.length;
  const middle = (agents.length - 1) / 2;
  const [top, foot, r] = [120, 172, 14];
  const lines = agents.map((_, i) => {
    const [x, end] = [column * (i + 0.5), FULL / 2 + (i - middle) * 7];
    if (i === middle) return `M ${end} ${foot} V ${top}`;
    // Nested, the way the logo's are: the further out, the lower it turns.
    const y = foot - r - Math.min(i, agents.length - 1 - i) * 7;
    const out = Math.sign(x - end) * r;
    return `M ${end} ${foot} V ${y + r} Q ${end} ${y} ${end + out} ${y} H ${x - out} Q ${x} ${y} ${x} ${y - r} V ${top}`;
  });
  return (
    <Art
      w={FULL}
      h={216}
      lines={lines.map((d, i) => (i < NOW.length ? <Line key={d} ink d={d} light={i * 2.4} /> : <path key={d} d={d} strokeDasharray={DOTTED} />))}
    >
      <At x={36} y={14} w={column * NOW.length - 52}>
        <span className={css.span}>Works today</span>
      </At>
      <At x={column * NOW.length + 12} y={14} w={column * (NEXT.length + 1) - 48}>
        <span className={css.span}>Coming soon</span>
      </At>
      {agents.map((agent, i) => (
        <At key={agent?.name ?? 'yours'} x={column * (i + 0.5)} y={76} middle>
          <One agent={agent} />
        </At>
      ))}
      <At x={FULL / 2} y={foot + 14} middle>
        <Chip>
          <Mark size={11} />
          One chat, one inbox, your steps
        </Chip>
      </At>
    </Art>
  );
}

/** The same on a phone: no room for their lines, so what works and what is to come are two groups. */
export const AgentsPhone = () => (
  <div className={`${css.art} ${css.agents}`} aria-hidden="true">
    <span className={css.span}>Works today</span>
    <div>
      {NOW.map((agent) => (
        <One key={agent.name} agent={agent} />
      ))}
    </div>
    <span className={css.span}>Coming soon</span>
    <div>
      {NEXT.map((agent) => (
        <One key={agent.name} agent={agent} />
      ))}
    </div>
  </div>
);

const STEPS: { name: string; by: string; agent?: ModelProvider; icon?: Icon; waits?: boolean }[] = [
  { name: 'Plan', by: 'Claude', agent: 'anthropic' },
  { name: 'Build', by: 'GPT', agent: 'openai' },
  { name: 'Review', by: 'Claude', agent: 'anthropic' },
  { name: 'Your OK', by: 'Waits for you', icon: IconUser, waits: true },
  { name: 'Ship', by: 'Claude', icon: IconRocket },
];
const STAIR = { x: 28, run: 114, foot: 142, up: 24 };
const stair = (i: number) => ({ x: STAIR.x + STAIR.run * (i + 0.5), y: STAIR.foot - STAIR.up * i });
/** From the start of one step to somewhere on another. */
function climb(from: number, to: number, start: number, end: number) {
  const r = STAIR.up / 2;
  let d = `M ${start} ${stair(from).y}`;
  for (let i = from; i < to; i++) {
    const x = STAIR.x + STAIR.run * (i + 1);
    const [y, next] = [stair(i).y, stair(i + 1).y];
    d += ` H ${x - r} Q ${x} ${y} ${x} ${y - r} Q ${x} ${next} ${x + r} ${next}`;
  }
  return `${d} H ${end}`;
}

/** The same steps every time, up to the one that waits for you. */
export const StepsArt = () => (
  <Art
    w={WIDE}
    lines={
      <>
        <Line d={climb(3, 4, stair(3).x, WIDE + 8)} />
        <Line ink d={climb(0, 3, -8, stair(3).x)} light={2} />
      </>
    }
  >
    {STEPS.map(({ name, by, agent, icon: Glyph, waits }, i) => (
      <At key={name} x={stair(i).x} y={stair(i).y} middle>
        <div className={css.station} data-waits={waits || undefined} data-later={i > 3 || undefined}>
          <span>
            {agent && <ProviderMark provider={agent} size={14} />}
            {Glyph && <Glyph size={15} stroke={1.5} />}
          </span>
          <strong>{name}</strong>
          <small>{by}</small>
        </div>
      </At>
    ))}
  </Art>
);

/** Two tracks, and what was said going over from one to the other. */
export function SwitchArt() {
  const [top, low, over] = [60, 146, 224];
  return (
    <Art
      w={SIDE}
      lines={
        <>
          <Line d={`M ${over} ${top} H ${SIDE + 8}`} />
          <Line d={`M 72 ${low} H ${over}`} />
          <Line
            ink
            d={`M 72 ${top} H ${over - 24} Q ${over} ${top} ${over} ${top + 24} V ${low - 24} Q ${over} ${low} ${over + 24} ${low} H ${SIDE + 8}`}
            light={0.6}
          />
          <Bars x={100} y={34} of={[72, 48]} />
          <Bars x={286} y={164} of={[92, 60]} />
        </>
      }
    >
      {(['anthropic', 'openai'] as const).map((agent, i) => (
        <At key={agent} x={56} y={i ? low : top} middle>
          <span className={css.agent}>
            <ProviderMark provider={agent} size={14} />
          </span>
        </At>
      ))}
      <At x={over} y={(top + low) / 2} middle>
        <Chip>Summary, and your own words</Chip>
      </At>
    </Art>
  );
}

const BRANCHES: [name: string, tone: Tone][] = [
  ['team-invites', 'blue'],
  ['redesign-onboarding', 'blue'],
  ['move-to-postgres', 'green'],
];

/** Off the main line, side by side round one corner: the logo, as a git graph. */
export function BranchArt() {
  const [foot, apart] = [140, 24];
  return (
    <Art
      w={THIRD}
      h={176}
      lines={
        <>
          <Line d={`M -8 ${foot} H ${THIRD + 8}`} />
          {BRANCHES.map(([name, tone], i) => {
            const [x, y, r] = [42 + i * apart, 36 + i * apart, 70 - i * apart];
            return (
              <g key={name}>
                <Line ink d={`M ${x} ${foot} V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y} H 160`} light={i * 1.7} />
                <Dot x={164} y={y} tone={tone} />
                <Joint x={x} y={foot} />
              </g>
            );
          })}
        </>
      }
    >
      {BRANCHES.map(([name], i) => (
        <At key={name} x={178} y={25 + i * apart}>
          <code>{name}</code>
        </At>
      ))}
      <At x={THIRD - 52} y={foot + 6}>
        <code>main</code>
      </At>
    </Art>
  );
}

/** Back to a prompt, and on from there another way. */
export const RewindArt = () => (
  <Art
    w={THIRD}
    h={176}
    lines={
      <>
        <Line d="M 52 132 H 268" />
        <Bars x={92} y={115} of={[92]} />
        <Bars x={92} y={146} of={[64]} />
        <Line ink d={`M -8 132 H 52 V 70 Q 52 50 72 50 H ${THIRD + 8}`} light={1.4} />
        <Joint x={52} y={132} r={3} />
      </>
    }
  >
    <At x={176} y={50} middle>
      <Chip>
        <IconPencil size={14} stroke={1.5} />
        Weekly, not daily
      </Chip>
    </At>
    <At x={282} y={132} middle>
      <span className={css.agent} data-small>
        <IconArrowBackUp size={14} stroke={1.6} />
      </span>
    </At>
  </Art>
);

const RINGS: { name: string; says: string; part: number }[] = [
  { name: 'Claude', says: '62% left', part: 0.62 },
  { name: 'GPT', says: '81% left', part: 0.81 },
  { name: 'Context', says: '34% full', part: 0.34 },
];

/** What is left, as three rings. */
export const UsageArt = () => (
  <Art
    w={THIRD}
    h={176}
    lines={RINGS.map(({ name, part }, i) => (
      <g key={name} className={css.ring} transform="rotate(-90 92 88)">
        <circle cx={92} cy={88} r={54 - i * 12} />
        <circle data-ink cx={92} cy={88} r={54 - i * 12} pathLength={1} strokeDasharray={`${part} 2`} style={{ opacity: 1 - i * 0.26 }} />
      </g>
    ))}
  >
    <At x={186} y={52} w={136}>
      <div className={css.legend}>
        {RINGS.map(({ name, says }) => (
          <p key={name}>
            {name}
            <span>{says}</span>
          </p>
        ))}
      </div>
    </At>
  </Art>
);

// --- what you see is what you ship -----------------------------------------------------------------------

/** The page as it is in Preview, and as it is in the app, with a line between the two to drag. */
export function SameArt({ phone }: { phone?: boolean }) {
  const [at, setAt] = useState(42);
  const [w, scale] = phone ? [350, 0.88] : [FULL, 0.8];
  const own = phone ? JUNO_PHONE : JUNO;
  const size = { width: own.w * scale, height: 282 };
  const x = (w - size.width) / 2;
  const page = (
    <div style={{ width: own.w, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
      {phone ? <JunoPhone play={FRESH} /> : <JunoPage play={FRESH} />}
    </div>
  );
  return (
    <Art w={w} h={326} live>
      <At x={x} y={16} w={size.width}>
        <div className={css.sides} aria-hidden="true">
          <span>
            <IconPlayerPlay size={13} stroke={1.5} />
            Preview
          </span>
          <span>
            Your app
            <IconWorld size={14} stroke={1.5} />
          </span>
        </div>
      </At>
      <At x={x} y={44}>
        <div className={css.same} style={{ ...size, '--at': `${at}%` } as CSSProperties}>
          <div inert aria-hidden="true">
            {page}
          </div>
          <div inert aria-hidden="true" className={css.drawn} data-outlined>
            {page}
            <span className={css.picked} />
          </div>
          <span className={css.divide}>
            <IconArrowsHorizontal size={15} stroke={1.6} />
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={0.1}
            value={at}
            aria-label="How much of the page is Preview, and how much your app"
            aria-valuetext={`${Math.round(at)}% Preview`}
            onChange={(e) => setAt(Number(e.currentTarget.value))}
          />
        </div>
      </At>
    </Art>
  );
}

/** A design with two notes on it. */
export function NotesArt() {
  const page = { x: 54, y: 38, s: 0.464 };
  const size = { width: JUNO.w * page.s, height: JUNO.h * page.s };
  return (
    <Art w={WIDE}>
      <At x={page.x} y={page.y - 20}>
        <small>Checklist</small>
      </At>
      <At x={page.x} y={page.y}>
        <div className={css.page} inert style={size}>
          <div style={{ width: JUNO.w, transform: `scale(${page.s})`, transformOrigin: '0 0' }}>
            <JunoPage play={FRESH} />
          </div>
        </div>
      </At>
      <At x={page.x} y={page.y} w={size.width}>
        <div className={css.picked} />
      </At>
      <At x={424} y={74}>
        <span className={css.note}>
          <b>1</b>
          Say why it is worth it
        </span>
      </At>
      <At x={204} y={122}>
        <span className={css.note}>
          <b>2</b>
          Start with today in view
        </span>
      </At>
      <At x={490} y={167}>
        <span className={css.button}>Send 2 notes</span>
      </At>
    </Art>
  );
}

/** A plan with one line of it commented on. */
export const PlanArt = () => (
  <Art w={SIDE}>
    <At x={36} y={28} w={264}>
      <div className={css.paper}>
        <strong>Move sessions to Postgres</strong>
        <i style={{ width: '88%' }} />
        <i style={{ width: '64%' }} />
        <mark>3. Delete the Redis store</mark>
        <i style={{ width: '92%' }} />
        <i style={{ width: '78%' }} />
        <i style={{ width: '46%' }} />
      </div>
    </At>
    <At x={212} y={105}>
      <span className={css.note}>Keep it until Friday, just in case</span>
    </At>
    <At x={240} y={158}>
      <span className={css.button}>Approve with 1 comment</span>
    </At>
  </Art>
);

// --- carry on from anywhere ----------------------------------------------------------------------------------

const GROUND = 172;
/** On the ground: a laptop on its base, a phone, and a browser that goes on past the edge. */
const DEVICES = [
  { x: 84, w: 214, top: 38, r: 10, foot: { out: 26, up: 8 } },
  { x: 384, w: 74, top: 50, r: 15 },
  { x: 526, w: 150, top: 26, r: 9 },
];
const DESKS = DEVICES.reduce((d, { x, w, top, r, foot }) => {
  const base = foot ? GROUND - foot.up : GROUND;
  const on = foot ? ` H ${x - foot.out} V ${base} H ${x}` : ` H ${x}`;
  const off = foot ? ` V ${base} H ${x + w + foot.out} V ${GROUND}` : ` V ${GROUND}`;
  return `${d}${on} V ${top + r} Q ${x} ${top} ${x + r} ${top} H ${x + w - r} Q ${x + w} ${top} ${x + w} ${top + r}${off}`;
}, `M -8 ${GROUND}`);
const TABS: [tone: Tone, w: number][] = [
  ['yellow', 46],
  ['blue', 58],
  ['green', 38],
];
/** The same three tabs, wherever they are. */
const Tabs = ({ x, y, tight = 1 }: { x: number; y: number; tight?: number }) => (
  <>
    {TABS.map(([tone, w], i) => (
      <g key={tone}>
        <Dot x={x} y={y + i * 22} tone={tone} r={3} />
        <Bars x={x + 11} y={y - 1.5 + i * 22} of={[w * tight]} />
      </g>
    ))}
  </>
);

/** A laptop, a phone and a browser in one line, with the same tabs open in each. */
export const DevicesArt = () => (
  <Art
    w={WIDE}
    lines={
      <>
        <path d={`M 84 ${GROUND - 8} H 298 M 174 ${GROUND - 8} q 1 3 5 3 h 24 q 4 0 5 -3 M 188 39 V ${GROUND - 8} M 527 50 H ${WIDE + 8}`} />
        <Tabs x={104} y={66} />
        <Bars x={206} y={64} of={[68, 50, 74, 32]} />
        <Tabs x={402} y={88} tight={0.6} />
        <Tabs x={545} y={76} />
        <Bars x={410} y={60} of={[22]} />
        <Bars x={407} y={162} of={[28]} />
        <g className={css.bars}>
          {[540, 549, 558].map((x) => (
            <circle key={x} cx={x} cy={38} r={2} />
          ))}
        </g>
        <Line ink d={DESKS} light={0.8} />
      </>
    }
  />
);

/** From the phone to the computer, with nothing getting through for a while. */
export function TunnelArt() {
  const [ground, middle, from, to] = [150, SIDE / 2, 76, SIDE - 76];
  /** Nested round one corner after the other, the way the logo's lines are. */
  const arch = (r: number) => `M ${middle - r} ${ground} V ${ground - 26} A ${r} ${r} 0 0 1 ${middle + r} ${ground - 26} V ${ground}`;
  const [inside, outside] = [70, 94];
  return (
    <Art
      w={SIDE}
      lines={
        <>
          {[inside, inside + 12, outside].map((r) => (
            <path key={r} d={arch(r)} />
          ))}
          <path data-ink d={`M ${from} ${ground} H ${middle - inside}`} />
          <path d={`M ${middle - inside + 6} ${ground} H ${middle + inside - 6}`} strokeDasharray={DOTTED} />
          <Line ink d={`M ${middle + inside} ${ground} H ${to}`} light={1.2} />
        </>
      }
    >
      {(
        [
          [from, IconDeviceMobile, 'Your phone'],
          [to, IconDeviceLaptop, 'Your computer'],
        ] as const
      ).map(([x, Glyph, name]) => (
        <At key={name} x={x} y={ground} middle>
          <div className={css.station} data-plain>
            <span>
              <Glyph size={15} stroke={1.5} />
            </span>
            <small>{name}</small>
          </div>
        </At>
      ))}
      <At x={middle} y={ground - 44} middle>
        <span className={css.count}>
          <Light tone="yellow" />
          2 messages wait
        </span>
      </At>
    </Art>
  );
}

// --- compared ----------------------------------------------------------------------------------------------------

/** Who is at work in a way of working: an agent, any other one, or Lines. */
type Who = ModelProvider | 'other' | 'lines';
const Way = ({ lines, marks }: { lines: ReactNode; marks: [who: Who, x: number, y: number, dim?: boolean][] }) => (
  <div className={`${css.art} ${css.way}`} aria-hidden="true">
    <svg width={228} height={76} viewBox="0 0 228 76">
      {lines}
    </svg>
    {marks.map(([who, x, y, dim]) => (
      <At key={who} x={x} y={y} middle>
        <span className={css.whose} data-dim={dim || undefined}>
          {who === 'lines' ? <Mark size={13} /> : who === 'other' ? <IconTerminal2 size={16} stroke={1.5} /> : <ProviderMark provider={who} size={15} />}
        </span>
      </At>
    ))}
  </div>
);

/** Every one of them its own way. */
export const TerminalsArt = () => (
  <Way
    marks={[
      ['anthropic', 8, 12],
      ['openai', 8, 38],
      ['other', 8, 64],
    ]}
    lines={
      <>
        <path d="M 26 12 C 76 12 66 66 112 62 S 138 6 176 14 S 196 62 227 46" />
        <path d="M 26 38 C 62 38 78 6 108 14 S 150 70 184 58 S 206 10 227 20" />
        <path d="M 26 64 C 84 64 60 22 98 32 S 128 66 160 40 S 204 30 227 66" />
      </>
    }
  />
);

/** Tidy, with a wall round it. */
export const WalledArt = () => (
  <Way
    marks={[
      ['anthropic', 24, 38],
      ['openai', 188, 25, true],
      ['other', 212, 51, true],
    ]}
    lines={
      <>
        <rect x={0.7} y={3} width={156} height={70} rx={12} />
        {[-1, 0, 1].map((i) => (
          <g key={i}>
            <path data-ink d={bend(42, 38 + i * 5, 132, 38 + i * 18, 8, 70)} />
            <Dot x={136} y={38 + i * 18} r={3} />
          </g>
        ))}
      </>
    }
  />
);

/** Whoever they are, on the lines Lines holds. */
export const TogetherArt = () => (
  <Way
    marks={[
      ['anthropic', 8, 12],
      ['openai', 8, 38],
      ['other', 8, 64, true],
      ['lines', 216, 38],
    ]}
    lines={
      <>
        <Line ink d="M 26 12 C 78 12 72 32 118 32 H 200" light={0.4} />
        <Line ink d="M 26 38 H 200" light={2.2} />
        <path d="M 26 64 C 78 64 72 44 118 44 H 200" strokeDasharray={DOTTED} />
      </>
    }
  />
);

// --- where it is made ---------------------------------------------------------------------------

/** Twelve stars in a ring `away` from its middle, each pointing outwards: `r` to its points, `inner` to between them. */
const ringOfStars = (x: number, y: number, away: number, r: number, inner: number) =>
  Array.from({ length: 12 }, (_, i) => {
    const turn = (i * Math.PI) / 6;
    const [cx, cy] = [x + away * Math.sin(turn), y - away * Math.cos(turn)];
    const corners = Array.from({ length: 10 }, (_, n) => {
      const [out, at] = [n % 2 ? inner : r, turn + (n * Math.PI) / 5];
      return `${(cx + out * Math.sin(at)).toFixed(1)} ${(cy - out * Math.cos(at)).toFixed(1)}`;
    });
    return `M${corners.join('L')}Z`;
  }).join('');

/** Lines in a ring of stars. On a computer its three lines go on to the three things said beside it (SectionsWide). */
export const MadeArt = ({ phone }: { phone?: boolean }) => {
  const [w, h] = phone ? [350, 172] : [640, 232];
  const [x, y] = [w / 2, h / 2];
  const lines = phone
    ? ['M 0 76 H 102', 'M 0 86 H 101', 'M 0 96 H 102', 'M 248 76 H 350', 'M 249 86 H 350', 'M 248 96 H 350']
    : ['M 0 102 H 225', 'M 0 116 H 224', 'M 0 130 H 225', bend(415, 102, w, 50, 16, 524), 'M 416 116 H 640', bend(415, 130, w, 182, 16, 524)];
  return (
    <div className={css.made} data-phone={phone || undefined}>
      <Art
        w={w}
        h={h}
        lines={
          <>
            {lines.map((d) => (
              <Line key={d} d={d} ink />
            ))}
            <circle cx={x} cy={y} r={phone ? 74 : 96} />
            <circle cx={x} cy={y} r={phone ? 41 : 52} />
            <path className={css.stars} d={phone ? ringOfStars(x, y, 58, 7.4, 3.1) : ringOfStars(x, y, 74, 9, 3.8)} />
          </>
        }
      >
        <At x={x} y={y} middle>
          <Mark size={phone ? 26 : 32} />
        </At>
      </Art>
    </div>
  );
};

/** The same ring as small as a word, for the badge at the top of the page and its foot. */
export const Stars = () => (
  <svg width={16} height={16} viewBox="0 0 20 20" aria-hidden="true">
    <path className={css.stars} d={ringOfStars(10, 10, 7.9, 1.9, 0.85)} />
  </svg>
);

// --- behind the rest ------------------------------------------------------------------------------------------------

interface ThreadProps {
  rows: number;
  /** How tall a row is, and how far it is to the next. */
  row: number;
  gap: number;
  w: number;
  /** Where the middle of a picture is on either side. */
  sides: [left: number, right: number];
}

/** From one picture to the next, which is on the other side: down, across and down, as the pictures change sides. */
export function ThreadArt({ rows, row, gap, w, sides }: ThreadProps) {
  const h = rows * row + (rows - 1) * gap;
  return (
    <svg className={css.thread} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {Array.from({ length: rows - 1 }, (_, i) => {
        const [x, to] = [sides[i % 2], sides[(i + 1) % 2]];
        const top = (i + 1) * row + i * gap + 14;
        const end = top + gap - 28;
        const middle = (top + end) / 2;
        const r = Math.sign(to - x) * 18;
        return (
          <g key={i}>
            <Line d={`M ${x} ${top} V ${middle - 18} Q ${x} ${middle} ${x + r} ${middle} H ${to - r} Q ${to} ${middle} ${to} ${middle + 18} V ${end}`} light={i * 1.6} />
            <Joint x={x} y={top} />
            <Joint x={to} y={end} />
          </g>
        );
      })}
    </svg>
  );
}

/** The logo as large as the page, with room for the last words in its corner. */
export const LogoArt = ({ w, h }: { w: number; h: number }) => (
  <svg className={css.logo} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
    {[0, 1, 2].map((i) => {
      const [x, y, r] = [1 + i * 14, h - 1 - i * 14, 84 - i * 14];
      return <Line key={i} ink d={`M ${x} 0 V ${y - r} A ${r} ${r} 0 0 0 ${x + r} ${y} H ${w}`} light={i * 0.5} />;
    })}
  </svg>
);
