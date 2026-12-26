import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ActionIcon, Box, createTheme, Divider, Group, MantineThemeProvider, mergeThemeOverrides, Text } from '@mantine/core';
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconComponents,
  IconFolder,
  IconFrame,
  IconHandStop,
  IconPointer,
  IconShare,
  IconSquare,
  IconTypography,
  IconVectorBezier2,
} from '@tabler/icons-react';
import { App } from '../../web/src/App';
import { Composer } from '../../web/src/components/Composer';
import { KubiSplit } from '../../web/src/components/KubiPane';
import { MachineRail } from '../../web/src/components/MachineRail';
import { SessionTabs } from '../../web/src/components/SessionTabs';
import { SessionView } from '../../web/src/components/SessionView';
import { Sidebar } from '../../web/src/components/Sidebar';
import { Transcript } from '../../web/src/components/Transcript';
import { publishKubiDesign, useKubiHost } from '../../web/src/lib/kubiHosts';
import type { PhoneView } from '../../web/src/lib/phoneLayers';
import { theme } from '../../web/src/theme';
import { withAppWindow } from '../decorators';
import { useFixtureDesign } from '../designPane';
import { StoreOverrides } from '../mocks/store';
import { sceneEvents, sceneSession, sceneStore, type Scene } from './demo';
import { Checklist, OneQuestion, Templates } from './juno';
import './landing.css';

// The landing page's product pictures, made of the app's own components on the example in
// demo.ts. A canvas instance gets args only, so a picture is named by its args.

export interface ShotArgs {
  /** window | session | phone | desk (window and phone) | composer | canvas | board */
  shot?: string;
  scene?: Scene;
  /** The phone's layer in front. */
  view?: string;
  /** Before scaling. */
  width?: number;
  height?: number;
  scale?: number;
  radius?: number;
  /** The part of the picture to show, before scaling: "x y width height". */
  crop?: string;
  /** The projects panel beside the rail. */
  panel?: boolean;
  /** The Design pane open beside the chat. */
  design?: boolean;
  /** The checklist picked, and changed as asked. */
  picked?: boolean;
  /** A control pressed once it is up, by its accessible name. */
  open?: string;
  /** What is typed in the composer. */
  text?: string;
  /** question | checklist | templates */
  board?: string;
}

const noop = () => {};

interface ScaledProps {
  width: number;
  height: number;
  scale?: number;
  radius?: number;
  /** The part of it to show, before scaling: "x y width height". */
  crop?: string;
  children: ReactNode;
}

function Scaled({ width, height, scale = 1, radius = 0, crop, children }: ScaledProps) {
  const [x, y, w, h] = crop ? crop.split(' ').map(Number) : [0, 0, width, height];
  const moved = scale !== 1 || x || y;
  return (
    <div className="ld-scaled" style={{ width: w * scale, height: h * scale, borderRadius: radius }}>
      <div
        style={{ width, height, transform: moved ? `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})` : undefined }}
      >
        {children}
      </div>
    </div>
  );
}

/** A box the app's menus open inside of, and stay open in: a click on the canvas must not change a picture. */
function Stage({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const contained = useMemo(() => {
    const target = box ?? undefined;
    const still = { closeOnClickOutside: false, closeOnEscape: false, trapFocus: false, returnFocus: false };
    return mergeThemeOverrides(
      theme,
      createTheme({
        components: {
          Portal: { defaultProps: { target } },
          Menu: { defaultProps: still },
          Modal: { defaultProps: { ...still, lockScroll: false, portalProps: { target } } },
        },
      }),
    );
  }, [box]);
  return (
    <div ref={setBox} style={{ position: 'relative', width, height, overflow: 'hidden', transform: 'translateZ(0)' }}>
      {box && (
        <MantineThemeProvider theme={contained} inherit={false}>
          {children}
        </MantineThemeProvider>
      )}
    </div>
  );
}

function Opens({ label, children }: { label?: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!label) return;
    const timer = setInterval(() => {
      const target = root.current?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (!target) return;
      clearInterval(timer);
      if (target.getAttribute('aria-expanded') !== 'true') target.click();
    }, 80);
    return () => clearInterval(timer);
  }, [label]);
  return (
    <div ref={root} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

const BOARDS = {
  question: ['One question', () => <OneQuestion />],
  checklist: ['Checklist', (picked?: boolean) => <Checklist trimmed={picked} />],
  templates: ['Templates', () => <Templates />],
} as const;

function Board({ id, picked, width, height }: { id: keyof typeof BOARDS; picked?: boolean; width: number; height: number }) {
  const [name, page] = BOARDS[id];
  return (
    <div className="ld-board" data-picked={(picked && id === 'checklist') || undefined} style={{ width }}>
      <span className="ld-board-name">{name}</span>
      <div className="ld-board-page" style={{ width, height }}>
        {page(picked)}
      </div>
      {picked && id === 'checklist' && <span className="ld-size">{`${width} x ${height}`}</span>}
    </div>
  );
}

const DOCK = [
  IconPointer,
  IconHandStop,
  IconFrame,
  IconSquare,
  IconTypography,
  IconVectorBezier2,
  IconComponents,
  IconArrowBackUp,
  IconArrowForwardUp,
];

function Canvas({ picked, width = 256, height = 440 }: { picked?: boolean; width?: number; height?: number }) {
  return (
    <div className="ld-canvas">
      <Board id="question" width={width} height={height} />
      <Board id="checklist" picked={picked} width={width} height={height} />
      <Board id="templates" width={width} height={height} />
      <span className="ld-ruler" data-side="top" />
      <span className="ld-ruler" data-side="left" />
      <div className="ld-dock">
        {DOCK.map((Tool, i) => (
          <span key={i} data-on={i === 0 || undefined}>
            <Tool size={16} stroke={1.6} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** The session card with its Design pane open, a picture of the document where Kubi's frame would be. */
function DesignCard({ scene, picked }: { scene: Scene; picked?: boolean }) {
  const base = sceneSession(scene);
  // The pane's state is kept per session id, so every instance needs its own.
  const id = `${base.id}-${useId()}`;
  const session = useMemo(() => ({ ...base, id }), [base, id]);
  const design = useFixtureDesign(id);
  const slot = useKubiHost(id)?.slot ?? null;
  useLayoutEffect(() => {
    if (slot) publishKubiDesign(id, design);
  }, [id, design, slot]);
  return (
    <>
      <KubiSplit
        session={session}
        origin="https://kubi.design"
        title={
          <Group className="lines-transcript-column lines-session-title" gap="xs" wrap="nowrap">
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Copy working directory">
              <IconFolder size={13} />
            </ActionIcon>
            <Text fw={600} size="sm" truncate style={{ flex: 1, minWidth: 0 }}>
              {base.name}
            </Text>
            <ActionIcon variant="subtle" color="gray" size="sm" mr={-4} aria-label="Share this session">
              <IconShare size={14} />
            </ActionIcon>
          </Group>
        }
        conversation={
          <>
            <Divider />
            <Transcript sessionId={base.id} events={sceneEvents(scene)} />
            <Composer session={base} />
          </>
        }
        onClose={noop}
      />
      {slot && createPortal(<Canvas picked={picked} />, slot)}
    </>
  );
}

function DesktopWindow({ scene, width, height, panel, design, picked }: { scene: Scene; width: number; height: number; panel: boolean; design?: boolean; picked?: boolean }) {
  const store = sceneStore(scene);
  const { id } = sceneSession(scene);
  const firstTab = (store.sessionTabs as { id: string }[])[0].id === id;
  return (
    <div
      className="ld-window"
      data-panel={panel ? 'on' : 'off'}
      style={{ width, height, '--lines-viewport': `${height}px` } as CSSProperties}
    >
      <div className="lines-shell-navbar" style={{ width: panel ? 356 : 68 }}>
        <MachineRail />
        {panel && (
          <Box className="lines-shell-panel" style={{ paddingLeft: 8, display: 'flex', flexDirection: 'column' }}>
            <Sidebar onEditWorkflows={noop} onBrowseRecipes={noop} />
          </Box>
        )}
      </div>
      <div className="ld-main">
        <div className="ld-tabs lines-shell-header">
          <SessionTabs />
        </div>
        <div className="ld-slot">
          <div className="lines-shell-card" data-first-tab-active={firstTab || undefined}>
            {design ? <DesignCard scene={scene} picked={picked} /> : <SessionView sessionId={id} onEditWorkflows={noop} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The shell follows its URL, and the island's router starts at `/`: there first, then the app. */
function AtSession({ id, children }: { id: string; children: ReactNode }) {
  const path = `/session/${id}`;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const arrived = useRef(false);
  arrived.current ||= pathname === path;
  useLayoutEffect(() => {
    void navigate(path, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return arrived.current ? children : null;
}

const DRAFTS = 'lines.drafts';

/** The composer reads its draft as it mounts: there for that moment, then what was stored comes back. */
function Typed({ sessionId, text, children }: { sessionId: string; text: string; children: ReactNode }) {
  const [before] = useState(() => {
    const stored = localStorage.getItem(DRAFTS);
    localStorage.setItem(DRAFTS, JSON.stringify({ [sessionId]: { text, ranges: [] } }));
    return stored;
  });
  useEffect(() => {
    if (before === null) localStorage.removeItem(DRAFTS);
    else localStorage.setItem(DRAFTS, before);
  }, [before]);
  return children;
}

export function Shot({
  shot = 'window',
  scene = 'drew',
  view = 'session',
  width = 1312,
  height = 820,
  scale = 1,
  radius,
  crop,
  panel = true,
  design,
  picked,
  open,
  text = '',
  board = 'checklist',
}: ShotArgs) {
  if (shot === 'phone') {
    return (
      <Scaled width={410} height={864} scale={scale} radius={radius ?? (crop ? 0 : 58 * scale)} crop={crop}>
        <AtSession id={sceneSession(scene).id}>
          <StoreOverrides value={sceneStore(scene, view as PhoneView)}>
            {withAppWindow(App, { args: { phone: true } })}
          </StoreOverrides>
        </AtSession>
      </Scaled>
    );
  }
  if (shot === 'desk') {
    // One session on both screens: the window, and a phone over its corner.
    const phoneScale = scale * 0.8;
    return (
      <div style={{ position: 'relative', width: width * scale + 72, height: height * scale + 56 }}>
        <Shot shot="window" scene={scene} width={width} height={height} scale={scale} radius={radius} panel={panel} />
        <div
          style={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            borderRadius: 58 * phoneScale,
            boxShadow: '0 28px 70px rgba(0, 0, 0, 0.5)',
          }}
        >
          <Shot shot="phone" scene={scene} view={view} scale={phoneScale} />
        </div>
      </div>
    );
  }
  if (shot === 'board') {
    return (
      <Scaled width={width} height={height} scale={scale} radius={radius ?? 14 * scale}>
        {BOARDS[board as keyof typeof BOARDS][1](picked)}
      </Scaled>
    );
  }
  if (shot === 'canvas') {
    return (
      <Scaled width={width} height={height} scale={scale} radius={radius} crop={crop}>
        <div style={{ width, height, display: 'flex' }}>
          <Canvas picked={picked} />
        </div>
      </Scaled>
    );
  }
  if (shot === 'composer') {
    const session = { ...sceneSession(scene), id: `landing-draft-${scene}` };
    return (
      <StoreOverrides value={sceneStore(scene)}>
        <Typed sessionId={session.id} text={text}>
          <div style={{ width }}>
            <Composer session={session} />
          </div>
        </Typed>
      </StoreOverrides>
    );
  }
  return (
    <Scaled width={width} height={height} scale={scale} radius={radius} crop={crop}>
      <StoreOverrides value={sceneStore(scene)}>
        <Stage width={width} height={height}>
          <Opens label={open}>
            {shot === 'session' ? (
              <div style={{ width, height, background: 'var(--lines-card)' }}>
                <SessionView sessionId={sceneSession(scene).id} onEditWorkflows={noop} />
              </div>
            ) : (
              <DesktopWindow scene={scene} width={width} height={height} panel={panel} design={design} picked={picked} />
            )}
          </Opens>
        </Stage>
      </StoreOverrides>
    </Scaled>
  );
}
