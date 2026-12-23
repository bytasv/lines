import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Burger } from '@mantine/core';
import { ProjectTabs } from '../../../web/src/components/ProjectTabs';
import { SessionView } from '../../../web/src/components/SessionView';
import { Sidebar } from '../../../web/src/components/Sidebar';
import { SESSION_RUNNING } from '../../fixtures';
import { PhoneLayout } from '../../mocks/layout';
import { StoreOverrides } from '../../mocks/store';
import { ALL, MACHINES, OPEN_IDS, phoneStore } from './data';
import { DeckScreen, MachinesScreen, OpenDots, PortalsInto, SessionScreen, SessionsScreen } from './screens';
import { useSwipe } from './swipe';
import './phone.css';

/*
 * Phone navigation proposals, design only until one is picked. Drag sideways
 * (finger, mouse or two fingers on a trackpad) or tap:
 *
 * - levels: full screens, like Mail or Messages. Session, swipe right for the
 *   machine's sessions, once more for the machines.
 * - layers: the same three, but each swipe slides the top layer aside and leaves
 *   its edge in sight, like Slack or Discord.
 * - deck: swipe between open sessions, like Safari's tabs; the counter opens all
 *   of them as cards.
 * - today: the phone as it is now, from the app's own parts, to compare with.
 */

export type PhoneNav = 'levels' | 'layers' | 'deck' | 'today';
export type PhoneStop = 'machines' | 'sessions' | 'session' | 'open' | 'all';

export interface PhoneShellProps {
  nav?: PhoneNav;
  /** Where it opens: levels and layers take machines, sessions, session; deck takes session, open, all. */
  at?: PhoneStop;
  sessionId?: string;
  /** Holds a swipe part way for a still frame, e.g. 1.55 between sessions (1) and the session (2). */
  held?: number;
}

const WIDTH = 390;
const STOP: Record<string, number> = { machines: 0, sessions: 1, session: 2 };

const lerp = (points: [number, number, number], at: number) => {
  const p = Math.max(0, Math.min(2, at));
  const i = Math.min(1, Math.floor(p));
  return points[i] + (points[i + 1] - points[i]) * (p - i);
};

/** The device: a 390 by 844 screen that holds its own menus and sheets. */
function Frame({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<HTMLDivElement | null>(null);
  return (
    <div className="pv-device">
      <div className="pv-frame" ref={setScreen}>
        {screen && (
          <PortalsInto host={screen}>
            <PhoneLayout>
              <StoreOverrides value={phoneStore()}>{children}</StoreOverrides>
            </PhoneLayout>
          </PortalsInto>
        )}
        <div className="pv-status" aria-hidden>
          <span>9:41</span>
          <span className="pv-status-island" />
          <span className="pv-status-right">
            <i className="pv-signal" />
            <i className="pv-battery" />
          </span>
        </div>
        <span className="pv-home" aria-hidden />
      </div>
    </div>
  );
}

const needsYou = (except: string) =>
  OPEN_IDS.filter((id) => id !== except && ALL[id].session.status === 'waiting-permission').length;

function useOpenSessions(first: string) {
  const [current, setCurrent] = useState(first);
  const [open, setOpen] = useState(OPEN_IDS);
  useEffect(() => setCurrent(first), [first]);
  const pick = (id: string) => {
    setCurrent(id);
    setOpen((ids) => (ids.includes(id) ? ids : [...ids, id]));
  };
  const close = (id: string) => {
    setOpen((ids) => {
      const rest = ids.filter((x) => x !== id);
      if (id === current && rest.length) setCurrent(rest[0]);
      return rest.length ? rest : ids;
    });
  };
  return { current, open, pick, close };
}

/** Machines, sessions, session: three stops, drawn as full screens or as layers. */
function Stops({ nav, at, sessionId, held }: Required<Pick<PhoneShellProps, 'nav' | 'at' | 'sessionId'>> & { held?: number }) {
  const layers = nav === 'layers';
  const [stop, setStop] = useState(STOP[at] ?? 2);
  useEffect(() => setStop(STOP[at] ?? 2), [at]);
  const { current, open, pick, close } = useOpenSessions(sessionId);
  const [machineId, setMachineId] = useState(ALL[sessionId].machine.id);
  const machine = MACHINES.find((m) => m.id === machineId) ?? MACHINES[0];
  const swipe = useSwipe({ stops: 3, at: stop, onSettle: setStop, travel: layers ? WIDTH - 56 : WIDTH, held });
  const go = (next: number) => {
    swipe.release();
    setStop(next);
  };
  const p = swipe.position;

  // Levels: the screen on top slides off whole, the one under it drifts in from a
  // third of the way. Layers: every layer keeps an edge in sight on the right.
  const x = layers
    ? [lerp([0, -36, -36], p), lerp([WIDTH - 80, 0, -28], p), lerp([WIDTH - 24, WIDTH - 56, 0], p)]
    : [0, 1, 2].map((i) => (i - p >= 0 ? (i - p) * WIDTH : (i - p) * WIDTH * 0.3));
  const shade = [Math.min(1, p) * 0.45, Math.max(0, Math.min(1, p - 1)) * 0.45, 0];
  const layer = (i: number): CSSProperties => ({
    transform: `translate3d(${x[i]}px, 0, 0)`,
    zIndex: i + 1,
    ...(layers ? { '--pv-aside': i === 0 ? 0 : Math.max(0, Math.min(1, i - p)) } : {}),
  });

  return (
    <div {...swipe.bind} className="pv-stage" data-nav={nav} data-dragging={swipe.dragging || undefined}>
      <div className="pv-layer" style={layer(0)}>
        <MachinesScreen
          active={machine.id}
          onPick={(id) => {
            setMachineId(id);
            go(1);
          }}
        />
        <span className="pv-shade" style={{ opacity: shade[0] }} />
      </div>
      <div className="pv-layer" style={layer(1)}>
        <SessionsScreen
          machine={machine}
          current={current}
          openIds={open}
          lead={layers ? 'glyph' : 'back'}
          onLead={() => go(0)}
          onPick={(id) => {
            pick(id);
            go(2);
          }}
          onClose={close}
        />
        <span className="pv-shade" style={{ opacity: shade[1] }} />
        {layers && p < 0.6 && <button type="button" className="pv-edge" aria-label="Back to sessions" onClick={() => go(1)} />}
      </div>
      <div className="pv-layer" style={layer(2)}>
        <SessionScreen
          id={current}
          lead={layers ? 'menu' : 'back'}
          needsYou={needsYou(current)}
          onLead={() => go(p > 1.5 ? 1 : 2)}
        />
        {layers && p < 1.6 && <button type="button" className="pv-edge" aria-label="Back to the session" onClick={() => go(2)} />}
      </div>
    </div>
  );
}

/** The open sessions side by side, and all of them at once behind the counter. */
function Deck({ at, sessionId, held }: Required<Pick<PhoneShellProps, 'at' | 'sessionId'>> & { held?: number }) {
  const { current, open, pick, close } = useOpenSessions(sessionId);
  const [over, setOver] = useState(at === 'open' || at === 'all');
  const [tab, setTab] = useState<'open' | 'all'>(at === 'all' ? 'all' : 'open');
  const [machineId, setMachineId] = useState(MACHINES[0].id);
  useEffect(() => {
    setOver(at === 'open' || at === 'all');
    setTab(at === 'all' ? 'all' : 'open');
  }, [at]);
  const index = Math.max(0, open.indexOf(current));
  const swipe = useSwipe({ stops: open.length, at: index, onSettle: (i) => pick(open[i]), travel: WIDTH, held });
  const p = swipe.position;
  return (
    <div className="pv-stage" data-nav="deck">
      <div className="pv-layer pv-over" data-on={over || undefined}>
        <DeckScreen
          ids={open}
          current={current}
          tab={tab}
          machine={MACHINES.find((m) => m.id === machineId) ?? MACHINES[0]}
          onTab={setTab}
          onMachine={setMachineId}
          onPick={(id) => {
            swipe.release();
            pick(id);
            setOver(false);
          }}
          onClose={close}
        />
      </div>
      <div
        {...swipe.bind}
        className="pv-track"
        data-over={over || undefined}
        data-dragging={swipe.dragging || undefined}
      >
        {open.map((id, i) =>
          Math.abs(i - p) >= 1 ? null : (
            <div key={id} className="pv-layer" style={{ transform: `translate3d(${(i - p) * (WIDTH + 14)}px, 0, 0)` }}>
              <SessionScreen
                id={id}
                lead="none"
                needsYou={0}
                trail={
                  <button type="button" className="pv-counter" aria-label="Open sessions" onClick={() => setOver(true)}>
                    <span>{open.length}</span>
                    {needsYou(id) > 0 && <i />}
                  </button>
                }
                dots={<OpenDots ids={open} current={current} />}
              />
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** App.tsx's phone branch: the header bar over the session, the sidebar as a full-width drawer. */
function Today({ at, sessionId }: Required<Pick<PhoneShellProps, 'at' | 'sessionId'>>) {
  const [open, setOpen] = useState(at === 'sessions');
  useEffect(() => setOpen(at === 'sessions'), [at]);
  return (
    <div className="pv-today">
      <div className="pv-today-bar">
        <Burger opened={open} onClick={() => setOpen((o) => !o)} size="sm" ml="xs" aria-label="Sessions" />
        <div>
          <ProjectTabs />
        </div>
      </div>
      <div className="pv-today-main">
        {open ? (
          <Sidebar onEditWorkflows={() => {}} onBrowseRecipes={() => {}} onNavigate={() => setOpen(false)} />
        ) : (
          <SessionView sessionId={sessionId} onEditWorkflows={() => {}} />
        )}
      </div>
    </div>
  );
}

export function PhoneShell({ nav = 'levels', at = 'session', sessionId = SESSION_RUNNING.id, held }: PhoneShellProps) {
  const id = ALL[sessionId] ? sessionId : SESSION_RUNNING.id;
  return (
    <Frame>
      {nav === 'today' ? (
        <Today at={at} sessionId={id} />
      ) : nav === 'deck' ? (
        <Deck at={at} sessionId={id} held={held} />
      ) : (
        <Stops nav={nav} at={at} sessionId={id} held={held} />
      )}
    </Frame>
  );
}
