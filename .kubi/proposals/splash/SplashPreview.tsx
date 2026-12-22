import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, UnstyledButton } from '@mantine/core';
import { IconPlayerPauseFilled, IconPlayerPlayFilled, IconRefresh } from '@tabler/icons-react';
import { ConnectingMachine } from '../../../web/src/components/ConnectingMachine';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import '../../../web/src/loader.css';
import { FIXTURE_DEVICES } from '../../fixtures';
import { StoreOverrides } from '../../mocks/store';
import { DIRECTIONS, type Direction } from './directions';
import { Mark, useGlide, useMarkSettle, vars } from './parts';
import { scriptFor, type Beat, type Scenario, type View } from './script';
import './splash.css';

/*
 * Four ways to show the steps of connecting on the boot splash, each playing a
 * whole start of the app: design only, until one is picked.
 *
 * The splash itself is the app's: its layer, mark and hand-over come from
 * web/src/loader.css, and the help for a slow or offline machine is the real
 * ConnectingMachine. New are the steps under the mark (./directions) and the
 * player under the stage.
 */

export interface SplashPreviewProps {
  direction?: Direction | 'all';
  /** What happens on the way. */
  scenario?: Scenario;
  /** The moment shown before Play is pressed: a beat's key in ./script. */
  still?: string;
}

const SCENARIOS: { value: Scenario; label: string; tooltip: string }[] = [
  { value: 'normal', label: 'Normal', tooltip: 'Every step, slowed down enough to watch' },
  { value: 'fast', label: 'Fast', tooltip: 'A warm start at real speed: about a second and a half' },
  { value: 'slow', label: 'Slow', tooltip: 'The machine takes long to answer, so the help opens' },
  { value: 'offline', label: 'Offline', tooltip: 'The machine is not connected, then comes back' },
  { value: 'switch', label: 'Switch machine', tooltip: 'From inside the app: only the last three steps' },
];

// --- the player ---

interface Playhead {
  beat: number;
  /** Counts the times the splash came up afresh, so each one enters from the start. */
  take: number;
  playing: boolean;
  /** Not played yet: a still. */
  idle: boolean;
}

function usePlayer(first: Scenario, stillKey: string) {
  const [scenario, setScenario] = useState(first);
  const script = useMemo(() => scriptFor(scenario), [scenario]);
  const [head, setHead] = useState<Playhead>(() => ({
    beat: Math.max(0, script.beats.findIndex((beat) => beat.key === stillKey)),
    take: 0,
    playing: false,
    idle: true,
  }));
  /** How much of the current beat has played, for a pause part way through it. */
  const spent = useRef(0);
  const since = useRef(0);

  useEffect(() => {
    if (!head.playing) return;
    since.current = performance.now();
    const timer = setTimeout(
      () => {
        spent.current = 0;
        setHead((h) => (h.beat + 1 < script.beats.length ? { ...h, beat: h.beat + 1 } : { ...h, playing: false }));
      },
      Math.max(0, script.beats[head.beat].ms - spent.current),
    );
    return () => clearTimeout(timer);
  }, [head.playing, head.beat, head.take, script]);

  const start = () => {
    spent.current = 0;
    setHead((h) => ({ beat: 0, take: h.take + 1, playing: true, idle: false }));
  };
  const over = !head.playing && head.beat === script.beats.length - 1;

  return {
    scenario,
    script,
    head,
    over,
    toggle: () => {
      if (head.idle || over) return start();
      if (head.playing) spent.current += performance.now() - since.current;
      setHead((h) => ({ ...h, playing: !h.playing }));
    },
    restart: start,
    /** Go to one moment and stay there. */
    jump: (beat: number) => {
      spent.current = 0;
      setHead((h) => ({
        beat,
        take: script.beats[h.beat].splash === 'shown' ? h.take : h.take + 1,
        playing: false,
        idle: false,
      }));
    },
    /** Reconnect now, pressed in the help. */
    reconnect: () => {
      const beat = script.beats.findIndex((b) => b.key === 'retry' || b.key === 'load');
      spent.current = 0;
      setHead((h) => ({ ...h, beat, playing: true, idle: false }));
    },
    play: (next: Scenario) => {
      setScenario(next);
      start();
    },
  };
}

type Player = ReturnType<typeof usePlayer>;

/** The script's chapters: beats that share a name are one. */
function chaptersOf(beats: Beat[]) {
  const chapters: { name: string; first: number; last: number; ms: number }[] = [];
  beats.forEach((beat, i) => {
    const open = chapters.at(-1);
    if (open?.name === beat.chapter) {
      open.last = i;
      open.ms += beat.ms;
    } else {
      chapters.push({ name: beat.chapter, first: i, last: i, ms: beat.ms });
    }
  });
  return chapters;
}

function Controls({ player }: { player: Player }) {
  const { head, over, script } = player;
  const chapters = useMemo(() => chaptersOf(script.beats), [script]);
  return (
    <div className="pl-controls">
      <div className="pl-top">
        <Button
          w={92}
          leftSection={
            head.playing ? <IconPlayerPauseFilled size={12} /> : over ? <IconRefresh size={13} /> : <IconPlayerPlayFilled size={12} />
          }
          onClick={player.toggle}
        >
          {head.playing ? 'Pause' : over ? 'Replay' : 'Play'}
        </Button>
        <PillSwitch aria-label="What happens on the way" items={SCENARIOS} value={player.scenario} onChange={player.play} />
      </div>
      <div className="pl-chapters" data-idle={head.idle || undefined}>
        {chapters.map((chapter) => {
          const place = head.beat < chapter.first ? 'ahead' : head.beat > chapter.last ? 'past' : 'now';
          return (
            <UnstyledButton key={chapter.name} className="pl-chapter" data-place={place} onClick={() => player.jump(chapter.last)}>
              {chapter.name}
              <i
                // Restarted for each take, so a replay fills it from empty.
                key={head.take}
                className="pl-played"
                data-running={head.playing || undefined}
                style={vars({ '--ms': `${chapter.ms}ms` })}
              />
            </UnstyledButton>
          );
        })}
      </div>
    </div>
  );
}

// --- the stage ---

/** Stands in for the app the splash hands over to; not a drawing of it. */
function AppStandIn({ up }: { up: boolean }) {
  return (
    <div className="pl-app" data-up={up || undefined} aria-hidden>
      <div className="pl-app-side">
        {[62, 84, 56, 74, 48].map((w) => (
          <i key={w} style={{ width: `${w}%` }} />
        ))}
      </div>
      <div className="pl-app-main">
        {[40, 86, 72, 80, 34].map((w) => (
          <i key={w} style={{ width: `${w}%` }} />
        ))}
        <b />
      </div>
    </div>
  );
}

const [MAIN_DEVICE, OTHER_DEVICE] = FIXTURE_DEVICES;
const nothing = () => {};

/** The app's own help for a machine that is slow or gone. It decides by itself, after 6 seconds, that a wait is slow. */
function Help({ offline, player }: { offline: boolean; player: Player }) {
  const store = useMemo(() => ({ machineOffline: offline, connectionStatus: 'reconnecting' as const, e2eeRefusals: {} }), [offline]);
  return (
    <StoreOverrides value={store}>
      <ConnectingMachine
        name={player.script.machine}
        deviceId={MAIN_DEVICE.id}
        shared={false}
        ownerProfile={null}
        others={[OTHER_DEVICE]}
        onSwitch={() => player.play('switch')}
        onPairNew={nothing}
        onReconnect={player.reconnect}
        onUnpair={nothing}
      />
    </StoreOverrides>
  );
}

function Splash({ view, Draw, help }: { view: View; Draw: (typeof DIRECTIONS)[Direction]['Draw']; help: HTMLElement }) {
  const splash = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  useMarkSettle(splash, view.splash);
  useGlide(content, view.trouble);
  useEffect(() => {
    slot.current?.appendChild(help);
  }, [help]);
  // Closing takes the help out of the flow at once; this is where it then fades.
  useLayoutEffect(() => {
    if (view.trouble && slot.current) slot.current.style.top = `${slot.current.offsetTop}px`;
  }, [view.trouble]);
  return (
    <div className="lines-splash" data-state={view.splash} ref={splash}>
      <div className="lines-splash-content" ref={content}>
        <div className="lines-splash-hero">
          <Mark />
        </div>
        <div className="sp-below">
          <Draw view={view} />
          <div className="sp-help" data-open={!!view.trouble || undefined} ref={slot} />
        </div>
      </div>
    </div>
  );
}

function Stage({ direction, player }: { direction: Direction; player: Player }) {
  const { script, head } = player;
  const beat = script.beats[head.beat];
  const view: View = {
    machine: script.machine,
    steps: script.steps,
    at: beat.at,
    trouble: beat.trouble,
    splash: beat.splash,
    still: head.idle,
  };
  // The help outlives each take of the splash, or its 6 second wait would start over with every one.
  const [help] = useState(() => document.createElement('div'));
  // Which help it was, kept while it closes.
  const offline = useRef(false);
  if (view.trouble) offline.current = view.trouble === 'offline';
  return (
    <div className="sp-stage" data-direction={direction} data-idle={head.idle || undefined}>
      <AppStandIn up={view.splash === 'hidden'} />
      <Splash key={head.take} view={view} Draw={DIRECTIONS[direction].Draw} help={help} />
      {createPortal(<Help offline={offline.current} player={player} />, help)}
    </div>
  );
}

export function SplashPreview({ direction = 'checklist', scenario = 'normal', still = 'connect' }: SplashPreviewProps) {
  const player = usePlayer(scenario, still);
  if (direction !== 'all') {
    return (
      <div className="pl-root">
        <Stage direction={direction} player={player} />
        <Controls player={player} />
      </div>
    );
  }
  return (
    <div className="pl-root" data-all>
      <Controls player={player} />
      <div className="pl-grid">
        {(Object.keys(DIRECTIONS) as Direction[]).map((d) => (
          <div key={d} className="pl-cell">
            <span className="pl-title">{DIRECTIONS[d].title}</span>
            <Stage direction={d} player={player} />
          </div>
        ))}
      </div>
    </div>
  );
}
