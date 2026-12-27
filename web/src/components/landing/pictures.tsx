import { memo, type CSSProperties, type ReactNode } from 'react';
import {
  IconArrowLeft,
  IconChevronDown,
  IconDeviceDesktop,
  IconDeviceIpad,
  IconDeviceMobile,
  IconDots,
  IconEdit,
  IconFileCode,
  IconLock,
  IconPointerFilled,
  IconX,
} from '@tabler/icons-react';
import { useComputedColorScheme } from '@mantine/core';
import logoUrl from '../../assets/logo-mark.png';
import windowDrawing from '../../assets/landing/window-drawing-dark.webp';
import windowDrawingLight from '../../assets/landing/window-drawing-light.webp';
import windowDrawn from '../../assets/landing/window-drawn-dark.webp';
import windowDrawnLight from '../../assets/landing/window-drawn-light.webp';
import windowLinked from '../../assets/landing/window-linked-dark.webp';
import windowLinkedLight from '../../assets/landing/window-linked-light.webp';
import windowLinking from '../../assets/landing/window-linking-dark.webp';
import windowLinkingLight from '../../assets/landing/window-linking-light.webp';
import { ProviderMark } from '../ProviderMark';
import { FRESH, JUNO, JunoPage, JunoQuestion, JunoTemplates, usePlay, type Play } from './Juno';
import { JobMark } from './Talk';
import { JOBS, doing, since, type Crewman, type Step } from './crew';
import css from './pictures.module.css';

/*
 * What the landing page's story is shown with: a session as a card, the app's window, a phone, a
 * browser. The window is a picture of the real app (.kubi/landing exports it); the canvas in it is
 * drawn here, because its designs appear one part after another.
 */

/** Lines' mark on its white plate. BrandMark without the outline a local build has, at any size. */
export const Mark = ({ size = 20 }: { size?: number }) => (
  <span className={css.mark} style={{ padding: size / 6, borderRadius: size / 4 }}>
    <img src={logoUrl} alt="" height={size} />
  </span>
);

// --- a session ---------------------------------------------------------------------------

/** A session, as small as it can be and still say how it is going. */
export const CARD = { w: 398, h: 84 };

export const SessionCard = memo(
  function SessionCard({ who, step }: { who: Crewman; step: Step }) {
    const { status, words } = doing(who, step);
    const { name, kind, agent } = JOBS[who];
    return (
      <div className={css.card} data-waits={status === 'waiting-permission' || undefined}>
        <div className={css.name}>
          <span className={css.status}>
            <JobMark who={who} step={step} />
          </span>
          <b>{name}</b>
          <small>{kind}</small>
          <ProviderMark provider={agent} size={16} />
        </div>
        <p>{words}</p>
      </div>
    );
  },
  (a, b) => a.who === b.who && doing(a.who, a.step) === doing(b.who, b.step),
);

/** The file two of them are in. */
export const FILE = { w: 230, h: 116 };

export const SharedFile = memo(function SharedFile({ asked, settled }: { asked: boolean; settled: boolean }) {
  return (
    <div className={css.file} data-settled={settled || undefined}>
      <div className={css.name}>
        <IconFileCode size={18} stroke={1.5} />
        <b>InviteForm.tsx</b>
      </div>
      <p>{settled ? 'Team invites finishes it' : 'Two sessions are in it'}</p>
      <span data-on={asked || undefined}>
        {settled ? 'The other leaves it alone' : asked ? 'Lines is on it' : 'Let Lines sort it out'}
      </span>
    </div>
  );
});

// --- the canvas ----------------------------------------------------------------------------

/** A frame on the canvas: a page of Juno, this much of its size. */
export const FRAME = { w: 488, h: (488 / JUNO.w) * JUNO.h, scale: 488 / JUNO.w };
const GAP = { x: 64, y: 30 };
/** A frame's name and the space under it. */
const NAMED = 20;

interface FrameProps {
  id: string;
  name: string;
  /** What is picked has Kubi's own blue round it, and its size under it. */
  picked?: boolean;
  size?: string;
  dim?: boolean;
  width: number;
  height: number;
  children: ReactNode;
}

/** A design on a canvas, under its name. How much of it is drawn is `--draw-<id>` on any element around it, 0 to 1. */
export const Frame = ({ id, name, picked, size, dim, width, height, children }: FrameProps) => (
  <div
    className={css.frame}
    data-picked={picked || undefined}
    data-dim={dim || undefined}
    style={{ width, '--drawn': `var(--draw-${id}, 1)` } as CSSProperties}
  >
    <span>{name}</span>
    <div className={css.sheet} data-drawing style={{ width, height }}>
      {children}
    </div>
    {picked && size && <small>{size}</small>}
  </div>
);

const Sheet = ({ children, ...props }: Omit<FrameProps, 'width' | 'height'>) => (
  <Frame {...props} width={FRAME.w} height={FRAME.h} size={`${JUNO.w} x ${JUNO.h}`}>
    <div style={{ width: JUNO.w, transform: `scale(${FRAME.scale})`, transformOrigin: '0 0' }}>{children}</div>
  </Frame>
);

const INVITE: Play = { ...FRESH, inviting: true, picked: ['lea', 'omar'] };
/** The checklist's Invite button, in the page's own pixels. */
const BUTTON = { x: 1020, y: 234, w: 63, h: 28 };

/** The link from the button to the frame it opens, as Kubi draws one. How far it has got is `--link`. */
function Link() {
  const top = NAMED * 2 + FRAME.h + GAP.y;
  const at = (n: number) => n * FRAME.scale;
  const [x, y] = [at(BUTTON.x + BUTTON.w), top + at(BUTTON.y + BUTTON.h / 2)];
  const end = FRAME.w + GAP.x;
  return (
    <svg className={css.link} width={end + FRAME.w} height={top + FRAME.h}>
      <rect x={at(BUTTON.x) - 2} y={top + at(BUTTON.y) - 2} width={at(BUTTON.w) + 4} height={at(BUTTON.h) + 4} rx={3} />
      <path className={css.linkLine} pathLength={1} d={`M ${x + 2} ${y} H ${end - 10}`} />
      <path className={css.linkHead} d={`M ${end} ${y} l -11 -6 v 12 z`} />
      <circle cx={x + 2} cy={y} r={4} />
    </svg>
  );
}

// --- the app ---------------------------------------------------------------------------------

/** The app's window, before scaling. The picture of it is exported at this size (.kubi/landing). */
export const WINDOW = { w: 1600, h: 815 };
/** Where the canvas has its frames, in the window's own pixels. */
const CANVAS = { x: 516, y: 156 };

const WINDOWS: [from: Step, dark: string, light: string][] = [
  ['quiet', windowDrawing, windowDrawingLight],
  ['drawn', windowDrawn, windowDrawnLight],
  ['linking', windowLinking, windowLinkingLight],
  ['linked', windowLinked, windowLinkedLight],
];
const windowAt = (step: Step) => WINDOWS.reduce((now, next) => (since(step, next[0]) ? next : now));

/** The redesign in front with its canvas open, and the other two as tabs beside it. */
export const AppWindow = memo(
  function AppWindow({ step, picked }: { step: Step; picked: boolean }) {
    const light = useComputedColorScheme('dark') === 'light';
    const now = windowAt(step)[0];
    return (
      <div className={css.window}>
        {/* All of them from the start, one over the other: changing `src` would show nothing until the next one is there. */}
        {WINDOWS.map(([from, dark, bright]) => (
          <img key={from} src={light ? bright : dark} alt="" width={WINDOW.w} height={WINDOW.h} decoding="async" hidden={from !== now} />
        ))}
        <div
          className={css.boards}
          inert
          style={{ left: CANVAS.x, top: CANVAS.y, gap: `${GAP.y}px ${GAP.x}px`, gridTemplateColumns: `repeat(2, ${FRAME.w}px)` }}
        >
          <Sheet id="question" name="One question" dim={picked}>
            <JunoQuestion />
          </Sheet>
          <Sheet id="templates" name="Templates" dim={picked}>
            <JunoTemplates />
          </Sheet>
          <Sheet id="checklist" name="Checklist" picked={picked}>
            <JunoPage play={FRESH} />
          </Sheet>
          <Sheet id="invite" name="Invite">
            <JunoPage play={INVITE} />
          </Sheet>
          <Link />
        </div>
      </div>
    );
  },
  (a, b) => a.picked === b.picked && windowAt(a.step) === windowAt(b.step),
);

/** Kubi's own bar over a design being played, in the colours it has inside Lines. */
export const PreviewBar = memo(function PreviewBar({ frame, back }: { frame: string; back: boolean }) {
  return (
    <div className={css.bar}>
      <i />
      <span>
        Home <IconChevronDown size={12} />
      </span>
      <hr />
      <span>
        {frame} <IconChevronDown size={12} />
      </span>
      <span data-off={!back || undefined}>
        <IconArrowLeft size={16} stroke={1.6} />
      </span>
      <hr />
      <span data-on>
        <IconDeviceDesktop size={16} stroke={1.6} />
      </span>
      <IconDeviceIpad size={16} stroke={1.6} />
      <IconDeviceMobile size={16} stroke={1.6} />
      <hr />
      <IconX size={16} stroke={1.6} />
    </div>
  );
});

// --- a phone ------------------------------------------------------------------------------------

/** A phone with its case, before scaling. */
export const PHONE = { w: 410, h: 864 };

/** The app's inbox on a phone, with what is open in it. */
export const Phone = ({ time, waiting, children }: { time: string; waiting: number; children: ReactNode }) => (
  <div className={css.phone}>
    <div>
      <div className={css.statusBar}>
        <span>{time}</span>
        <i />
        <span>
          <i data-signal />
          <i data-battery />
        </span>
      </div>
      <div className={css.phoneBar}>
        <span>
          <IconX size={18} />
        </span>
        <div>
          <b>Inbox</b>
          <small>{waiting ? `${waiting} needs you · 3 open` : '3 open'}</small>
        </div>
        <span>
          <IconEdit size={16} />
        </span>
        <IconDots size={18} />
      </div>
      {children}
      <span className={css.homeBar} />
    </div>
  </div>
);

/** A finger on a picture, in its own pixels: there while `on` is over 0, pressing at 1. */
export const Touch = ({ x, y, on }: { x: number; y: number; on: number }) => (
  <span
    className={css.touch}
    style={{ left: x - 24, top: y - 24, opacity: Math.min(1, on * 2), scale: String(1.25 - on * 0.35), visibility: on > 0 ? undefined : 'hidden' }}
  />
);

/** The alert a phone gets: the session's name and a short status, which is all a push carries. */
export const Push = ({ title, status }: { title: string; status: string }) => (
  <div className={css.push}>
    <Mark size={24} />
    <span>
      <strong>{title}</strong>
      <span>{status}</span>
    </span>
    <small>now</small>
  </div>
);

// --- what came of it ------------------------------------------------------------------------------

/** A browser under the three. */
export const BROWSER = { w: 1040, h: 44 + (1040 / JUNO.w) * JUNO.h };

/** Juno in a browser, with the page that was clicked through in it for real. It answers clicks as the prototype does. */
export function Browser() {
  const [play, setPlay] = usePlay(FRESH);
  return (
    <div className={css.browser}>
      <div>
        <i />
        <i />
        <i />
        <span>
          <IconLock size={12} stroke={1.8} />
          juno.app
        </span>
      </div>
      <div style={{ width: JUNO.w, transform: `scale(${BROWSER.w / JUNO.w})`, transformOrigin: '0 0' }}>
        <JunoPage play={play ?? FRESH} on={(change) => setPlay({ ...FRESH, ...play, ...change })} again />
      </div>
    </div>
  );
}

/** Your pointer. */
export const Pointer = () => <IconPointerFilled className={css.pointer} size={30} />;
