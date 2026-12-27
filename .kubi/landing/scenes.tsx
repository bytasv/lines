import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Button, createTheme, Divider, Group, MantineThemeProvider, mergeThemeOverrides, Text } from '@mantine/core';
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconComponents,
  IconFolder,
  IconFrame,
  IconHandStop,
  IconPlug,
  IconPointer,
  IconRefresh,
  IconShare,
  IconSquare,
  IconTypography,
  IconVectorBezier2,
  IconX,
} from '@tabler/icons-react';
import type { McpConnection, TranscriptEvent } from '@lines/shared';
import { Composer } from '../../web/src/components/Composer';
import looks from '../../web/src/components/DesignPreview.module.css';
import { KubiHeaderControls, KubiSplit } from '../../web/src/components/KubiPane';
import { FRESH, JUNO, JunoPage, JunoQuestion, JunoTemplates } from '../../web/src/components/landing/Juno';
import { Pointer, WINDOW } from '../../web/src/components/landing/pictures';
import page from '../../web/src/components/landing/pictures.module.css';
import { MachineRail } from '../../web/src/components/MachineRail';
import picker from '../../web/src/components/NewSessionPicker.module.css';
import { PHONE_PALETTE, PhoneBar, PhoneIconButton } from '../../web/src/components/PhoneBar';
import { PhoneInboxButton } from '../../web/src/components/PhoneInbox';
import { PresenceStack } from '../../web/src/components/PresenceStack';
import { ProviderMark } from '../../web/src/components/ProviderMark';
import { SessionBar } from '../../web/src/components/SessionBar';
import { SessionStatusIcon } from '../../web/src/components/SessionStatusIcon';
import { SessionTabs } from '../../web/src/components/SessionTabs';
import { Transcript } from '../../web/src/components/Transcript';
import { WorkflowCards } from '../../web/src/components/WorkflowCards';
import { connectionStarters } from '../../web/src/lib/connectionStarters';
import type { useStore } from '../../web/src/store';
import { theme } from '../../web/src/theme';
import { withAppWindow } from '../decorators';
import { useFixtureDesign } from '../designPane';
import { StoreOverrides, writeDraft } from '../mocks/store';
import {
  ASIDE,
  CHATS,
  DIGEST,
  FAVICON,
  FLOWS,
  FRESHLY,
  INES,
  KEPT,
  LEA,
  NOW,
  OFFERS,
  PAIR,
  SAVES,
  TEAM,
  WINDOWS,
  crewStore,
  crewman,
  here,
  type WindowName,
} from './data';
import figma from './logos/figma.svg';
import githubDark from './logos/github-black.svg';
import githubLight from './logos/github-white.svg';
import linearDark from './logos/linear-dark.svg';
import linearLight from './logos/linear-light.svg';
import supabase from './logos/supabase.svg';
import css from './scenes.module.css';

/*
 * The landing page's six pictures of the app, made of the app's own parts: its window with the
 * canvas, and the five small things, each once as wide as on a computer and once as on a phone.
 * The page cannot draw these itself: they reach the store, and with it all of the app, which the
 * marketing page's host must not serve. export.mjs turns them into web/src/assets/landing/*.webp;
 * run it again when the app's look changes.
 */

type State = ReturnType<typeof useStore.getState>;
const nothing = () => {};

/** Opened menus and dialogs stay in the picture. */
function Stage({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const contained = useMemo(
    () => mergeThemeOverrides(theme, createTheme({ components: { Portal: { defaultProps: { target: box ?? undefined } } } })),
    [box],
  );
  return (
    <div ref={setBox} className={css.stage} style={{ width, height }}>
      {box && (
        <MantineThemeProvider theme={contained} inherit={false}>
          {children}
        </MantineThemeProvider>
      )}
    </div>
  );
}

// --- the window ----------------------------------------------------------------------------

const DOCK = [IconPointer, IconHandStop, IconFrame, IconSquare, IconTypography, IconVectorBezier2, IconComponents, IconArrowBackUp, IconArrowForwardUp];

/** Kubi's canvas as it looks inside Lines, with nothing on it: the page draws the designs over the picture (pictures.tsx, AppWindow). */
const EmptyCanvas = () => (
  <div className={css.canvas}>
    <span data-side="top" />
    <span data-side="left" />
    <div>
      {DOCK.map((Tool, i) => (
        <span key={i} data-on={i === 0 || undefined}>
          <Tool size={16} stroke={1.6} />
        </span>
      ))}
    </div>
  </div>
);

/** A chat's title row, as SessionView draws it. */
const SessionTitle = ({ name }: { name: string }) => (
  <Group className="lines-transcript-column lines-session-title" gap="xs" wrap="nowrap">
    <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Copy working directory">
      <IconFolder size={13} />
    </ActionIcon>
    <Text fw={600} size="sm" truncate style={{ flex: 1, minWidth: 0 }}>
      {name}
    </Text>
    <ActionIcon variant="subtle" color="gray" size="sm" mr={-4} aria-label="Share this session">
      <IconShare size={14} />
    </ActionIcon>
  </Group>
);

/** The redesign's card with its Design pane open, the canvas where Kubi's frame would be. */
function DesignCard({ name }: { name: WindowName }) {
  const session = crewman('onboarding', WINDOWS[name]);
  const design = useFixtureDesign(session.id);
  const root = useRef<HTMLDivElement>(null);
  // In the app the pane's host fills these two (KubiPane.tsx).
  const [pane, setPane] = useState<{ controls: Element; slot: Element } | null>(null);
  useLayoutEffect(() => {
    const slot = root.current?.querySelector('[data-testid="kubi-slot"]');
    const controls = slot?.parentElement?.previousElementSibling;
    if (slot && controls) setPane({ controls, slot });
  }, []);
  return (
    <div ref={root} style={{ display: 'contents' }}>
      <KubiSplit
        session={session}
        origin="https://kubi.design"
        title={<SessionTitle name={session.name} />}
        conversation={
          <>
            <Divider />
            <Transcript sessionId={session.id} events={CHATS[name]} />
            <Composer session={session} />
          </>
        }
        onClose={nothing}
      />
      {pane && createPortal(<KubiHeaderControls design={design} />, pane.controls)}
      {pane && createPortal(<EmptyCanvas />, pane.slot)}
    </div>
  );
}

const Window = ({ name }: { name: WindowName }) => (
  <StoreOverrides value={crewStore(WINDOWS[name], CHATS[name])}>
    <Stage width={WINDOW.w} height={WINDOW.h}>
      <div className={css.window} style={{ '--lines-viewport': `${WINDOW.h}px` } as CSSProperties}>
        <div className="lines-shell-navbar" style={{ width: 68 }}>
          <MachineRail />
        </div>
        <div className={css.main}>
          <div className={`${css.tabs} lines-shell-header`}>
            <SessionTabs />
          </div>
          <div className={css.slot}>
            <div className="lines-shell-card">
              <DesignCard name={name} />
            </div>
          </div>
        </div>
      </div>
    </Stage>
  </StoreOverrides>
);

// --- the small things --------------------------------------------------------------------------

/** Each is drawn a second time for a page as narrow as a phone's, where the same parts have less room. */
interface PartProps {
  phone?: boolean;
}

function Picture({ phone, store, children }: PartProps & { store?: Record<string, unknown>; children: ReactNode }) {
  const [value] = useState(() => ({ ...crewStore('busy', [], [DIGEST, FAVICON, FRESHLY]), selectedSessionId: DIGEST.id, ...store }) as Partial<State>);
  return (
    <div className={phone ? undefined : css.bleed}>
      <div className={css.picture} data-phone={phone || undefined}>
        <StoreOverrides value={value}>{children}</StoreOverrides>
      </div>
    </div>
  );
}

interface PutProps {
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** Of its size. */
  s?: number;
  className?: string;
  children: ReactNode;
}
const Put = ({ x, y, w, h, s, className, children }: PutProps) => (
  <div className={className} style={{ position: 'absolute', left: x, top: y, width: w, height: h, scale: s, transformOrigin: '0 0' } as CSSProperties}>
    {children}
  </div>
);

const Chat = ({ events }: { events: TranscriptEvent[] }) => (
  <div className={css.chat}>
    <Transcript sessionId={DIGEST.id} events={events} />
  </div>
);
const chatting = (events: TranscriptEvent[]) => ({ transcripts: { [DIGEST.id]: events } });

/** A message written in the app's own composer before it comes up. */
function Written({ text }: { text: string }) {
  useState(() => writeDraft(FRESHLY.id, { text, ranges: [] }));
  useEffect(() => () => writeDraft(FRESHLY.id, { text: '', ranges: [] }), []);
  return <Composer session={FRESHLY} />;
}

/**
 * Their marks are theirs: the makers' own files, as they come and smaller than Lines' own, which is what
 * linear.app/brand, figma.com/using-the-figma-brand, brand.github.com and supabase.com/brand-assets ask
 * for (read 27 December 2026). Sentry and Notion say nothing, so they are named without theirs, with the
 * plug the app has for a server it knows no logo of. Slack and Vercel want written permission: left out.
 */
const SERVICES: { name: string; logo?: [light: string, dark: string]; height?: number }[] = [
  { name: 'linear', logo: [linearDark, linearLight], height: 14 },
  // Its file has the clear space it wants around it.
  { name: 'figma', logo: [figma, figma], height: 34 },
  { name: 'github', logo: [githubDark, githubLight], height: 16 },
  { name: 'sentry' },
  { name: 'supabase', logo: [supabase, supabase], height: 16 },
  { name: 'notion' },
];
const CARDS = connectionStarters(
  SERVICES.map(({ name }): McpConnection => ({ id: name, name, transport: 'http', url: `https://mcp.${name}.com/mcp`, enabled: true })),
  false,
);
/** The one that is clicked, and what it puts in the message box. */
const PLATE = CARDS[0].starters[1];

/** From where the work is: what a new session offers for each connection, and the message one click writes. */
const Start = ({ phone }: PartProps) => (
  <Picture phone={phone} store={{ selectedSessionId: FRESHLY.id }}>
    <Put x={0} y={phone ? 0 : 8} w={phone ? 312 : 560}>
      <div className={css.services} data-phone={phone || undefined}>
        {CARDS.slice(0, phone ? 2 : undefined).map(({ id, label, starters }) => {
          const { logo, height } = SERVICES.find(({ name }) => name === id)!;
          return (
            <div key={id} className={picker.connection}>
              <div className={picker.connectionHead}>
                <span className={css.logo}>
                  {logo ? logo.map((src, i) => <img key={i} src={src} alt="" height={height} data-on={i ? 'dark' : 'light'} />) : <IconPlug size={16} stroke={1.5} />}
                </span>
                <b>{label}</b>
              </div>
              {starters.map((starter) => (
                <span key={starter.label} className={picker.starter} data-on={starter === PLATE || undefined}>
                  <span className={picker.starterLabel}>{starter.label}</span>
                </span>
              ))}
            </div>
          );
        })}
      </div>
    </Put>
    {!phone && (
      <Put x={148} y={94} s={0.8}>
        <Pointer />
      </Put>
    )}
    <Put x={0} y={phone ? 118 : 236} w={phone ? 312 : 560}>
      <Written text={PLATE.text} />
    </Put>
  </Picture>
);

/** A thread of its own: something else comes up, and goes off by itself. */
const Tangent = ({ phone }: PartProps) => (
  <Picture phone={phone} store={chatting(ASIDE)}>
    <Put x={0} y={phone ? 0 : 46} w={phone ? 312 : 470} h={phone ? 146 : 180}>
      <Chat events={ASIDE} />
    </Put>
    <svg className={css.line} width={560} height={360}>
      <path d={phone ? 'M 60 134 V 168' : 'M 373 150 V 236'} />
    </svg>
    <Put x={phone ? 1 : 196} y={phone ? 168 : 236} w={phone ? 310 : 354}>
      <div className={page.card}>
        <div className={page.name}>
          <span className={page.status}>
            <SessionStatusIcon session={FAVICON} />
          </span>
          <b>{FAVICON.name}</b>
          <small />
          <ProviderMark provider="anthropic" size={16} />
        </div>
        <p>Exporting it at 32 and 180 px</p>
      </div>
    </Put>
  </Picture>
);

/** What worked, kept: said in a chat, and there in the next new session. */
const Keep = ({ phone }: PartProps) => (
  <Picture phone={phone} store={{ ...chatting(SAVES), workflows: FLOWS, sharedWorkflows: [] }}>
    <Put x={0} y={phone ? 0 : 30} w={phone ? 312 : 560} h={phone ? 116 : 124}>
      <Chat events={SAVES} />
    </Put>
    <Put x={0} y={phone ? 116 : 156} w={phone ? 363 : 560} s={phone ? 0.86 : undefined}>
      <WorkflowCards
        own={FLOWS}
        foreign={[]}
        shown={FLOWS}
        lastRun={new Map([[KEPT.id, NOW]])}
        selectedId={KEPT.id}
        browsing={false}
        onBrowsing={nothing}
        onChat={nothing}
        onPick={nothing}
        label="Workflows"
        chatNote="Use composer settings"
        recentCols={{ base: phone ? 2 : 3 }}
      />
    </Put>
  </Picture>
);

const DESIGNS: { name: string; about: string; page: ReactNode }[] = [
  { name: 'One question', about: 'Asks only what matters', page: <JunoQuestion /> },
  { name: 'Checklist', about: 'Your week right away', page: <JunoPage play={FRESH} /> },
  { name: 'Templates', about: 'Starts from a full week', page: <JunoTemplates /> },
];
const small = (design: ReactNode, w: number, radius = 0) => (
  <span style={{ display: 'block', width: w, height: (w / JUNO.w) * JUNO.h, overflow: 'hidden', borderRadius: radius }}>
    <span style={{ display: 'block', width: JUNO.w, transform: `scale(${w / JUNO.w})`, transformOrigin: '0 0' }}>{design}</span>
  </span>
);

/** As the app lists designs under the reply that drew them. */
const Drawn = ({ w }: { w: number }) => (
  <div className={looks.list}>
    {DESIGNS.map(({ name, about, page: design }) => (
      <span key={name} className={looks.row}>
        <span className={looks.thumb}>{small(design, w)}</span>
        <span className={looks.words}>
          <span className={looks.name}>{name}</span>
          <span className={looks.about}>{about}</span>
        </span>
      </span>
    ))}
  </div>
);

const InPhone = ({ children }: { children: ReactNode }) => withAppWindow(() => <>{children}</>, { args: { phone: true } });
const DESIGN = crewman('onboarding', 'drawn');

/**
 * Picked on the way: what the agent drew, in the chat on a phone, and the one that gets picked full
 * screen. Whoever reads this on a phone is holding one, so there it is only the list.
 */
const Pick = ({ phone }: PartProps) =>
  phone ? (
    <Picture phone>
      <Put x={0} y={0} w={312} className={PHONE_PALETTE}>
        <Drawn w={140} />
      </Put>
    </Picture>
  ) : (
    <Picture store={{ ...crewStore('drawn', OFFERS), phoneView: 'session', phoneLetGo: null, phoneOpening: null }}>
      <Put x={14} y={6} s={0.62} className={css.rises}>
        <InPhone>
          <div className={`${PHONE_PALETTE} ${css.screen}`}>
            <SessionBar />
            <Transcript sessionId={DESIGN.id} events={OFFERS} suggestedReplies={<Drawn w={150} />} />
            <Composer session={DESIGN} />
          </div>
          <PhoneInboxButton />
        </InPhone>
      </Put>
      <Put x={292} y={-162} s={0.62} className={css.hangs}>
        <InPhone>
          <div className={`${PHONE_PALETTE} ${looks.viewer} ${css.screen}`} style={{ paddingBottom: 20 }}>
            <PhoneBar
              lead={
                <PhoneIconButton label="Close designs">
                  <IconX size={20} />
                </PhoneIconButton>
              }
              title={DESIGNS[1].name}
              meta={DESIGNS[1].about}
            >
              <PhoneIconButton label="Refresh">
                <IconRefresh size={18} />
              </PhoneIconButton>
            </PhoneBar>
            <div className={looks.stage} style={{ display: 'grid', placeContent: 'center' }}>
              {small(DESIGNS[1].page, 366, 10)}
            </div>
            <footer className={looks.foot}>
              <p className={looks.place}>2 of 3 · Taken just now</p>
              <div className={looks.dots}>
                {DESIGNS.map(({ name }, i) => (
                  <span key={name} className={looks.dot} aria-current={i === 1 || undefined} />
                ))}
              </div>
              <Button radius="xl" size="md" className={looks.use}>
                Use {DESIGNS[1].name}
              </Button>
            </footer>
          </div>
        </InPhone>
      </Put>
    </Picture>
  );

/** Somebody else's pointer, as Kubi draws it. */
const Peer = ({ x, y, hue, children }: { x: number; y: number; hue: number; children: string }) => (
  <span className={css.peer} style={{ left: x, top: y, background: `hsl(${hue} 70% 45%)` }}>
    <span>{children}</span>
  </span>
);

/** Together: three people on one design and in one chat. */
const Team = ({ phone }: PartProps) => (
  <Picture
    phone={phone}
    store={{ ...crewStore('drawn', phone ? PAIR : TEAM), presence: { [DESIGN.id]: [here(INES), here(LEA, true)] } }}
  >
    <Put x={phone ? 0 : 88} y={0} w={phone ? 312 : 472} h={phone ? 156 : 270} className={css.board}>
      <span>Checklist</span>
      {small(<JunoPage play={FRESH} />, phone ? 280 : 440, 8)}
    </Put>
    <Peer x={phone ? 208 : 452} y={phone ? 50 : 88} hue={330}>
      {INES.name}
    </Peer>
    <Peer x={phone ? 84 : 346} y={phone ? 38 : 92} hue={28}>
      {LEA.name}
    </Peer>
    <Put x={phone ? 262 : 420} y={phone ? 112 : 214} s={0.8}>
      <Pointer />
    </Put>
    <Put x={phone ? 14 : 0} y={phone ? 84 : 78} w={phone ? 254 : 322} h={phone ? 172 : 282} className={css.session}>
      <header>
        <b>{DESIGN.name}</b>
        <PresenceStack sessionId={DESIGN.id} />
        <IconShare size={14} />
      </header>
      <div className={css.chat}>
        <Transcript sessionId={DESIGN.id} events={phone ? PAIR : TEAM} />
      </div>
    </Put>
  </Picture>
);

/** Every picture by the name of its file. */
export const SCENES: Record<string, ReactNode> = {
  ...Object.fromEntries((Object.keys(WINDOWS) as WindowName[]).map((name) => [`window-${name}`, <Window key={name} name={name} />])),
  start: <Start />,
  'start-phone': <Start phone />,
  tangent: <Tangent />,
  'tangent-phone': <Tangent phone />,
  keep: <Keep />,
  'keep-phone': <Keep phone />,
  pick: <Pick />,
  'pick-phone': <Pick phone />,
  team: <Team />,
  'team-phone': <Team phone />,
};
