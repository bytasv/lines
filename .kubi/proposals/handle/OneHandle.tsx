import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ActionIcon, Group, Stack, Switch, Text, UnstyledButton } from '@mantine/core';
import { IconFolder, IconShare } from '@tabler/icons-react';
import type { ClientMessage, SessionMeta, TranscriptEvent } from '@lines/shared';
import { Composer } from '../../../web/src/components/Composer';
import { DesignToggle, KubiHeaderControls } from '../../../web/src/components/KubiPane';
import pane from '../../../web/src/components/KubiPane.module.css';
import { MachineRail } from '../../../web/src/components/MachineRail';
import { PanelEdge } from '../../../web/src/components/PanelEdge';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import { SessionTabs } from '../../../web/src/components/SessionTabs';
import { Sidebar } from '../../../web/src/components/Sidebar';
import { Transcript } from '../../../web/src/components/Transcript';
import { MOD } from '../../../web/src/lib/platform';
import { ASK_ANSWERED_EVENTS, ASK_ANSWERED_SESSION, ASK_PENDING_EVENTS, ASK_PENDING_SESSION, askStore } from '../../asks';
import { DesignCanvas, useFixtureDesign } from '../../designPane';
import { SESSION_IDLE, SESSION_RUNNING, SESSION_WAITING } from '../../fixtures';
import { StoreOverrides } from '../../mocks/store';
import {
  cornerRoom,
  Guides,
  GUTTER,
  HANDLES,
  HandleView,
  LIFT,
  partsOf,
  RAIL,
  RailCorner,
  RailStates,
  VersionCard,
  type HandleKind,
  type Part,
  type Shown,
} from './handles';
import './handle.css';

/*
 * One-handle proposal, design only: a session with Design open, in the app's own
 * parts. The machine rail with the projects panel, and the chat, each hide at
 * their edge (as today) or together with ⌘\. What is hidden waits in one handle
 * on the edge before the card, which also says when Claude needs you. The handle
 * comes in nine versions (handles.tsx), picked in the strip above the window.
 */

export type Claude = 'working' | 'asks' | 'done';

export interface OneHandleProps {
  /**
   * The whole window to try it in, one version's card to compare, or for the rail
   * tab: with one panel open, and its corner close up, measured.
   */
  view?: 'window' | 'version' | 'one-button' | 'corner';
  handle?: HandleKind;
  width?: number;
  height?: number;
  /** Where the window starts. */
  start?: 'hidden' | 'shown';
  claude?: Claude;
}

const PROJECTS = { min: 240, start: 280, max: 440 };
const CHAT = { min: 300, start: 372, max: 640 };
/** The slide's length (handle.css); a chat on its way out stays drawn that long. */
const SLIDE_MS = 200;

const BOTH: Shown = { projects: true, chat: true };
const NONE: Shown = { projects: false, chat: false };

const SESSION_ID = ASK_PENDING_SESSION.id;
const TABS = [SESSION_ID, SESSION_IDLE.id, SESSION_WAITING.id, SESSION_RUNNING.id].map((id) => ({ id }));

const LAST = ASK_ANSWERED_EVENTS[ASK_ANSWERED_EVENTS.length - 1];
const later = (n: number, kind: TranscriptEvent['kind'], data: unknown) =>
  ({ seq: LAST.seq + 10_000 + n, ts: LAST.ts + n * 6_000, kind, data }) as TranscriptEvent;
const FINISHED = later(5_000, 'sdk', {
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 277_000,
  total_cost_usd: 1.9,
});

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, value)));

/** The session as the bridge would report it, and what its transcript holds. */
function useClaude(first: Claude, watching: boolean) {
  const [claude, setClaude] = useState(first);
  const [since, setSince] = useState(() => Date.now() - 42_000);
  const [round, setRound] = useState(0);
  const [seen, setSeen] = useState(false);
  const [said, setSaid] = useState<TranscriptEvent[]>([]);

  const go = useCallback((next: Claude) => {
    setClaude(next);
    if (next === 'working') setSince(Date.now());
    if (next === 'asks') setRound((r) => r + 1);
    if (next === 'done') setSeen(false);
  }, []);
  useEffect(() => go(first), [first, go]);
  useEffect(() => {
    if (claude === 'done' && watching) setSeen(true);
  }, [claude, watching]);

  // The chat's own buttons work: an answer, a message or Stop is heard here (mocks/ws).
  useEffect(() => {
    const onSent = (e: Event) => {
      const msg = (e as CustomEvent<ClientMessage & { sessionId?: string; text?: string }>).detail;
      if (msg.sessionId !== SESSION_ID) return;
      if (msg.type === 'permissionResponse') go('working');
      if (msg.type === 'interrupt') go('done');
      if (msg.type === 'prompt') {
        setSaid((all) => [...all, later(all.length + 1, 'user', { text: msg.text ?? '' })]);
        go('working');
      }
    };
    window.addEventListener('kubi:sent', onSent);
    return () => window.removeEventListener('kubi:sent', onSent);
  }, [go]);

  const { session, events } = useMemo<{ session: SessionMeta; events: TranscriptEvent[] }>(() => {
    if (claude === 'asks') {
      // A new question each time: an answered one stays answered.
      return {
        session: ASK_PENDING_SESSION,
        events: ASK_PENDING_EVENTS.map((e) => {
          if (e.kind !== 'permission') return e;
          const data = e.data as { requestId: string };
          return { ...e, data: { ...data, requestId: `${data.requestId}-${round}` } } as TranscriptEvent;
        }),
      };
    }
    const lead = [...ASK_ANSWERED_EVENTS, ...said];
    if (claude === 'working') return { session: { ...ASK_ANSWERED_SESSION, turnStartedAt: since }, events: lead };
    return {
      session: { ...ASK_ANSWERED_SESSION, status: seen ? 'idle' : 'done', turnStartedAt: undefined },
      events: [...lead, FINISHED],
    };
  }, [claude, round, said, seen, since]);

  return { claude, go, session, events };
}

/** True while on, and for the slide out after it. */
function useLingering(on: boolean): boolean {
  const [there, setThere] = useState(on);
  useEffect(() => {
    if (on) {
      setThere(true);
      return;
    }
    const timer = setTimeout(() => setThere(false), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [on]);
  return on || there;
}

/** ⌘\ and ⌘B while the pointer is over the window: the canvas around it has keys of its own. */
function useKeys(root: RefObject<HTMLDivElement | null>, onBoth: () => void, onProjects: () => void) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let inside = false;
    const enter = () => {
      inside = true;
    };
    const leave = () => {
      inside = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (!inside || e.repeat || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey)) return;
      if (e.key === '\\' || e.code === 'Backslash') onBoth();
      else if (e.key.toLowerCase() === 'b') onProjects();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    window.addEventListener('keydown', onKey, true);
    return () => {
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [root, onBoth, onProjects]);
}

/** Roughly Kubi's own panels around the canvas: the left one is what the handle sits on. */
function KubiPanels({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="oh-kubi" data-side="left">
        <div className="oh-kubi-title">Layers</div>
        {['1 · Welcome', '2 · Pair a machine', '3 · Ready'].map((board, i) => (
          <Fragment key={board}>
            <div className="oh-kubi-row">{board}</div>
            {['Title', 'Body', 'Button'].map((layer) => (
              <div key={layer} className="oh-kubi-row" data-in data-selected={(i === 0 && layer === 'Button') || undefined}>
                {layer}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
      {children}
      <div className="oh-kubi" data-side="right">
        <div className="oh-kubi-title">Button</div>
        {[
          ['Width', '184'],
          ['Height', '40'],
          ['Radius', '10'],
          ['Fill', '#171717'],
        ].map(([name, value]) => (
          <div key={name} className="oh-kubi-row">
            <span className="oh-key">{name}</span>
            {value}
          </div>
        ))}
      </div>
    </>
  );
}

export function OneHandle({ view = 'window', handle = 'rail', ...rest }: OneHandleProps) {
  if (view === 'version') return <VersionCard kind={handle} />;
  if (view === 'one-button') return <RailStates />;
  if (view === 'corner') return <RailCorner />;
  return <TryWindow handle={handle} {...rest} />;
}

function TryWindow({
  handle,
  width = 1520,
  height = 900,
  start = 'hidden',
  claude: first = 'working',
}: Omit<OneHandleProps, 'view'> & { handle: HandleKind }) {
  const [kind, setKind] = useState(handle);
  useEffect(() => setKind(handle), [handle]);
  const [shown, setShown] = useState<Shown>(start === 'shown' ? BOTH : NONE);
  useEffect(() => setShown(start === 'shown' ? BOTH : NONE), [start]);
  // What ⌘\ brings back: the parts that were open when it hid them.
  const back = useRef<Shown>(BOTH);
  const toggle = useCallback((part: Part) => setShown((s) => ({ ...s, [part]: !s[part] })), []);
  const toggleBoth = useCallback(() => {
    setShown((s) => {
      if (!s.projects && !s.chat) return back.current;
      back.current = s;
      return NONE;
    });
  }, []);
  const toggleProjects = useCallback(() => toggle('projects'), [toggle]);

  const [keep, setKeep] = useState(false);
  const [guides, setGuides] = useState(false);
  const [projects, setProjects] = useState(PROJECTS.start);
  const [chat, setChat] = useState(CHAT.start);
  const [dragging, setDragging] = useState(false);

  const root = useRef<HTMLDivElement>(null);
  useKeys(root, toggleBoth, toggleProjects);
  const drag = (setWidth: (width: number) => void, range: typeof CHAT) => (to: number) => {
    setDragging(true);
    setWidth(clamp(to, range));
  };
  const endDrag = () => setDragging(false);

  const { claude, go, session, events } = useClaude(first, shown.chat);
  const store = useMemo(
    () => ({ ...askStore(session, events), activeFileTab: null, sessionTabs: TABS }),
    [session, events],
  );
  // Without the file check's badge: with both parts open, a window this wide has no room for it.
  const design = { ...useFixtureDesign('kubi-one-handle'), guard: null };
  const chatThere = useLingering(shown.chat);
  // The machine rail goes with the projects panel, except where the handle is the rail's own foot.
  const railStays = kind === 'rail';
  const left = shown.projects ? RAIL + GUTTER + projects : railStays ? RAIL : 0;
  const parts = partsOf(session, shown, keep);
  const corner = kind === 'corner' ? cornerRoom(parts) : 0;
  // The tab reaches under the chat, further in than the chat's own margin: the message box stands above it.
  const lift = railStays && (keep || !shown.projects) ? LIFT : 0;

  return (
    <div style={{ width }}>
      <div className="oh-guide">
        <span className="oh-guide-label">Handle</span>
        <PillSwitch<HandleKind>
          aria-label="Handle version"
          items={HANDLES.map((h, i) => ({ value: h.kind, label: `${i + 1} ${h.name}` }))}
          value={kind}
          onChange={setKind}
        />
        <span className="oh-key">{HANDLES.find((h) => h.kind === kind)?.idea}</span>
      </div>
      <div className="oh-guide">
        <UnstyledButton className="oh-try" onClick={toggleBoth}>
          {shown.projects || shown.chat ? 'Hide both' : 'Show both'}
          <span className="oh-key">{MOD}\</span>
        </UnstyledButton>
        <span className="oh-guide-label">Claude</span>
        <PillSwitch<Claude>
          aria-label="Claude"
          items={[
            { value: 'working', label: 'Is working' },
            { value: 'asks', label: 'Asks you' },
            { value: 'done', label: 'Is done' },
          ]}
          value={claude}
          onChange={go}
        />
        <div style={{ flex: 1 }} />
        {railStays && (
          <Switch
            size="xs"
            label="Show the grid"
            checked={guides}
            onChange={(e) => setGuides(e.currentTarget.checked)}
            mr="md"
          />
        )}
        <Switch
          size="xs"
          label="Keep the handle when nothing is hidden"
          checked={keep}
          onChange={(e) => setKeep(e.currentTarget.checked)}
        />
      </div>

      <StoreOverrides value={store as never}>
        <div
          ref={root}
          className="oh-window"
          data-dragging={dragging || undefined}
          data-corner={corner > 0 || undefined}
          data-row={railStays || undefined}
          data-guides={(railStays && guides) || undefined}
          style={{ width, height, '--lines-viewport': `${height}px` } as CSSProperties}
        >
          <div className="oh-side oh-left" style={{ width: left }}>
            <div className="oh-clip" inert={!shown.projects}>
              <div className="oh-in" style={{ width: RAIL + GUTTER + projects }}>
                {railStays ? <div style={{ flex: `0 0 ${RAIL}px` }} /> : <MachineRail />}
                <div className="oh-projects">
                  <Sidebar onEditWorkflows={() => {}} onBrowseRecipes={() => {}} />
                </div>
              </div>
            </div>
            {/* The panel slides out from under it. */}
            {railStays && (
              <div className="oh-rail">
                <MachineRail />
              </div>
            )}
            {shown.projects && (
              <PanelEdge
                className="lines-sidebar-edge"
                width={projects}
                min={PROJECTS.min}
                max={PROJECTS.max}
                label={`Hide projects (${MOD}B), or drag to resize`}
                onResize={drag(setProjects, PROJECTS)}
                onResizeEnd={endDrag}
                onHide={toggleProjects}
              />
            )}
          </div>

          <div className="oh-main">
            <div className="oh-tabs" style={{ paddingLeft: corner }}>
              <SessionTabs />
            </div>
            <div className="oh-body">
              <div className="oh-card">
                <div className="oh-head">
                  {/* Its divider lands on the chat's edge below, as KubiSplit's does. */}
                  <div className="oh-side oh-head-chat" style={{ width: shown.chat ? chat - 1 : 0 }}>
                    <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                      <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Copy working directory">
                        <IconFolder size={13} />
                      </ActionIcon>
                      <Text fw={600} size="sm" truncate style={{ minWidth: 0 }}>
                        {session.name}
                      </Text>
                    </Group>
                    <div className={pane.headerDivider} />
                  </div>
                  <KubiHeaderControls design={design} />
                  <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }} ml="xs">
                    <DesignToggle open onClick={() => {}} />
                    <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Share this session">
                      <IconShare size={14} />
                    </ActionIcon>
                  </Group>
                </div>
                <div className="oh-split">
                  <div className="oh-side" style={{ width: shown.chat ? chat : 0 }}>
                    <div className="oh-clip" inert={!shown.chat}>
                      <div className="oh-in" style={{ width: chat }}>
                        {chatThere && (
                          <Stack className="oh-chat-in" gap={0} h="100%" style={{ flex: 1, minWidth: 0, paddingBottom: lift }}>
                            <Transcript sessionId={SESSION_ID} events={events} />
                            <Composer session={session} />
                          </Stack>
                        )}
                      </div>
                    </div>
                  </div>
                  {shown.chat && (
                    <PanelEdge
                      className={pane.edge}
                      divider
                      width={chat}
                      min={CHAT.min}
                      max={CHAT.max}
                      label="Hide the chat, or drag to resize"
                      onResize={drag(setChat, CHAT)}
                      onResizeEnd={endDrag}
                      onHide={() => toggle('chat')}
                    />
                  )}
                  <div className="oh-canvas">
                    {design.chromeVisible ? (
                      <KubiPanels>
                        <DesignCanvas />
                      </KubiPanels>
                    ) : (
                      <DesignCanvas />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <HandleView
            key={kind}
            kind={kind}
            parts={parts}
            at={left}
            // Beside an open projects panel, its own edge keeps the first part of the gap.
            inset={shown.projects ? 8 : 0}
            panel={shown.projects}
            canvas={left + 12 + (shown.chat ? chat + 12 : 0)}
            box={{ height, top: 54, bottom: 8 }}
            onToggle={toggle}
          />
          {railStays && guides && <Guides />}
        </div>
      </StoreOverrides>
    </div>
  );
}
