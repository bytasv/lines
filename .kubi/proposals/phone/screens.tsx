import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Loader, MantineThemeProvider, useMantineTheme } from '@mantine/core';
import {
  IconBooks,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCloudCheck,
  IconDots,
  IconEdit,
  IconMenu2,
  IconMoon,
  IconPlus,
  IconSearch,
  IconSettings,
  IconX,
} from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { MachineGlyph } from '../../../web/src/components/MachineAppearance';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import { PresenceStack } from '../../../web/src/components/PresenceStack';
import { ProjectChip } from '../../../web/src/components/ProjectAppearance';
import { SessionView } from '../../../web/src/components/SessionView';
import { sessionRowMeta, sessionStatusDetail } from '../../../web/src/lib/format';
import { AGO, ALL, LAST_LINE, MACHINES, type PhoneMachine } from './data';

/* The screens the phone proposals share. The session itself (transcript,
   stepper, composer) is the app's own SessionView; lists and headers are new. */

/**
 * Sheets, menus and dialogs under this open inside `host`. The theme around it
 * already names an element as their target, and Mantine merges themes deeply,
 * elements included: so the whole theme is handed over, not inherited.
 */
export function PortalsInto({ host, children }: { host: HTMLElement; children: ReactNode }) {
  const outer = useMantineTheme();
  const theme = useMemo(() => {
    const portalProps = { target: host };
    return {
      ...outer,
      components: {
        ...outer.components,
        Portal: { defaultProps: portalProps },
        Modal: { defaultProps: { portalProps } },
        Drawer: { defaultProps: { portalProps } },
      },
    };
  }, [outer, host]);
  return (
    <MantineThemeProvider theme={theme} inherit={false}>
      {children}
    </MantineThemeProvider>
  );
}

export function StatusMark({ session, size = 10 }: { session: SessionMeta; size?: number }) {
  if (session.status === 'running') return <Loader size={size + 2} />;
  const meta = sessionRowMeta(session);
  return (
    <span
      className="status-dot"
      data-pulse={meta.actionable || undefined}
      style={
        {
          width: size,
          height: size,
          '--status-dot-color': `var(--mantine-color-${meta.color}-6)`,
          '--status-pulse-color': `var(--mantine-color-${meta.color}-5)`,
        } as CSSProperties
      }
    />
  );
}

function statusText(session: SessionMeta): { words: string; detail: string | null; color: string } {
  const meta = sessionRowMeta(session);
  return {
    words: meta.label.charAt(0).toUpperCase() + meta.label.slice(1),
    detail: sessionStatusDetail(session),
    color: meta.color === 'gray' ? 'var(--mantine-color-dimmed)' : `var(--mantine-color-${meta.color}-5)`,
  };
}

function IconButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  return (
    <button type="button" className="pv-icon" aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

function Count({ n }: { n: number }) {
  return n > 0 ? <span className="pv-count">{n}</span> : null;
}

// ---------------------------------------------------------------------------
// The open session
// ---------------------------------------------------------------------------

/** One dot per open session in its status colour, the current one stretched: the tab strip in 8px. */
export function OpenDots({ ids, current }: { ids: string[]; current: string }) {
  return (
    <div className="pv-dots" aria-hidden>
      {ids.map((id) => {
        const { session } = ALL[id];
        const meta = sessionRowMeta(session);
        return (
          <span
            key={id}
            data-current={id === current || undefined}
            style={{ background: `var(--mantine-color-${meta.color}-6)` }}
          />
        );
      })}
    </div>
  );
}

export function SessionScreen({
  id,
  lead,
  needsYou,
  onLead,
  trail,
  dots,
}: {
  id: string;
  /** What sits left of the title: back to the list, the menu, or nothing. */
  lead: 'back' | 'menu' | 'none';
  needsYou: number;
  onLead?: () => void;
  trail?: ReactNode;
  dots?: ReactNode;
}) {
  const { session, project, machine } = ALL[id];
  // The session's own sheets (an approval, the composer's options) stay on its
  // card: the header above still works, and a swipe leaves without answering.
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  return (
    <section className="pv-screen">
      <header className="pv-bar">
        {lead !== 'none' && (
          <button
            type="button"
            className="pv-lead"
            aria-label={lead === 'back' ? 'Back to sessions' : 'Sessions'}
            onClick={onLead}
          >
            {lead === 'back' ? <IconChevronLeft size={26} stroke={2} /> : <IconMenu2 size={22} stroke={2} />}
            <Count n={needsYou} />
          </button>
        )}
        <div className="pv-heading" data-flush={lead === 'none' || undefined}>
          <div className="pv-heading-name">
            <StatusMark session={session} size={8} />
            <span>{session.name}</span>
          </div>
          <div className="pv-heading-meta">
            {project.name} · {machine.name}
          </div>
        </div>
        <PresenceStack sessionId={id} />
        {trail}
        <IconButton label="Session actions">
          <IconDots size={20} />
        </IconButton>
      </header>
      {dots}
      <div className="pv-card" ref={setCard}>
        {card && (
          <PortalsInto host={card}>
            <SessionView key={id} sessionId={id} onEditWorkflows={() => {}} />
          </PortalsInto>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Sessions of one machine
// ---------------------------------------------------------------------------

function SessionRow({ session, selected, onPick }: { session: SessionMeta; selected: boolean; onPick: (id: string) => void }) {
  const { words, detail, color } = statusText(session);
  return (
    <button type="button" className="pv-row" data-selected={selected || undefined} onClick={() => onPick(session.id)}>
      <span className="pv-row-mark">
        <StatusMark session={session} />
      </span>
      <span className="pv-row-text">
        <span className="pv-row-name">{session.name}</span>
        <span className="pv-row-meta">
          <span style={{ color }}>{words}</span>
          {detail && <span> · {detail}</span>}
        </span>
      </span>
      <span className="pv-row-time">{AGO[session.id]}</span>
    </button>
  );
}

/** The open sessions as a row of small cards: the desktop's tab strip, sized for a thumb. */
function OpenStrip({
  ids,
  current,
  onPick,
  onClose,
}: {
  ids: string[];
  current: string;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
}) {
  return (
    <div className="pv-strip">
      {ids.map((id) => {
        const { session, project } = ALL[id];
        const { words, color } = statusText(session);
        const needs = sessionRowMeta(session).actionable;
        return (
          <div key={id} className="pv-tab" data-current={id === current || undefined} data-needs={needs || undefined}>
            <button type="button" className="pv-tab-open" onClick={() => onPick(id)}>
              <span className="pv-tab-top">
                <StatusMark session={session} size={8} />
                <span style={{ color }}>{words}</span>
              </span>
              <span className="pv-tab-name">{session.name}</span>
              <span className="pv-tab-meta">{project.name}</span>
            </button>
            <button type="button" className="pv-tab-close" aria-label={`Close ${session.name}`} onClick={() => onClose(id)}>
              <IconX size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ProjectsList({
  machine,
  current,
  onPick,
}: {
  machine: PhoneMachine;
  current: string;
  onPick: (id: string) => void;
}) {
  if (!machine.online) {
    return (
      <div className="pv-empty">
        <span className="pv-empty-title">{machine.name} is offline</span>
        <span>Its sessions show up here once it is back.</span>
      </div>
    );
  }
  return (
    <>
      {machine.projects.map((project) => (
        <div key={project.path} className="pv-project">
          <div className="pv-project-head">
            <ProjectChip project={{ path: project.path, icon: project.icon, color: project.color }} size={15} />
            <span>{project.name}</span>
            <IconButton label={`${project.name} actions`}>
              <IconDots size={18} />
            </IconButton>
            <IconChevronDown size={16} stroke={2.2} className="pv-dim" />
          </div>
          {project.sessions.length === 0 ? (
            <div className="pv-none">No sessions yet</div>
          ) : (
            project.sessions.map((session) => (
              <SessionRow key={session.id} session={session} selected={session.id === current} onPick={onPick} />
            ))
          )}
        </div>
      ))}
    </>
  );
}

/** Search and new session, where the thumb is. */
function Dock() {
  return (
    <div className="pv-dock">
      <button type="button" className="pv-search">
        <IconSearch size={17} />
        <span>Search sessions</span>
      </button>
      <button type="button" className="pv-new" aria-label="New session">
        <IconEdit size={21} />
      </button>
    </div>
  );
}

export function SessionsScreen({
  machine,
  current,
  openIds,
  lead,
  onLead,
  onPick,
  onClose,
}: {
  machine: PhoneMachine;
  current: string;
  openIds: string[];
  /** 'back' names the level it goes back to; 'glyph' is the machine itself. */
  lead: 'back' | 'glyph';
  onLead: () => void;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const here = openIds.filter((id) => ALL[id].machine.id === machine.id);
  return (
    <section className="pv-screen">
      <header className="pv-bar">
        {lead === 'back' ? (
          <button type="button" className="pv-back" onClick={onLead}>
            <IconChevronLeft size={26} stroke={2} />
            <span>Machines</span>
          </button>
        ) : (
          <button type="button" className="pv-glyph-lead" aria-label="Machines" onClick={onLead}>
            <span className="lines-rail-button" data-color={machine.color}>
              <MachineGlyph device={{ name: machine.name }} size={18} />
            </span>
          </button>
        )}
        <span className="pv-grow" />
        <IconButton label="Sort, workflows and recipes">
          <IconDots size={20} />
        </IconButton>
      </header>
      <div className="pv-title">
        <span className="pv-title-name">{machine.name}</span>
        <span className="pv-title-meta">
          <span className="pv-online" data-off={!machine.online || undefined} />
          {machine.online ? `Online · ${machine.projects.length} project${machine.projects.length === 1 ? '' : 's'}` : machine.status}
        </span>
      </div>
      <div className="pv-scroll">
        {here.length > 0 && (
          <>
            <div className="pv-label">Open</div>
            <OpenStrip ids={here} current={current} onPick={onPick} onClose={onClose} />
          </>
        )}
        <ProjectsList machine={machine} current={current} onPick={onPick} />
      </div>
      <Dock />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Machines: the level above, and everything the desktop's rail holds
// ---------------------------------------------------------------------------

function Usage({ name, windows }: { name: string; windows: [string, number][] }) {
  return (
    <div className="pv-usage">
      <span className="pv-usage-name">{name}</span>
      {windows.map(([label, used]) => (
        <span key={label} className="pv-usage-window">
          <span>{label}</span>
          <span>{used}%</span>
          <span className="pv-usage-track">
            <span style={{ width: `${used}%` }} data-high={used > 75 || undefined} />
          </span>
        </span>
      ))}
    </div>
  );
}

export function MachinesScreen({ active, onPick }: { active: string; onPick: (id: string) => void }) {
  return (
    <section className="pv-screen">
      <header className="pv-bar">
        <span className="pv-grow" />
        <IconButton label="Add a machine">
          <IconPlus size={22} />
        </IconButton>
      </header>
      <div className="pv-title">
        <span className="pv-title-name">Machines</span>
      </div>
      <div className="pv-scroll">
        <div className="pv-group">
          {MACHINES.map((machine) => (
            <button
              key={machine.id}
              type="button"
              className="pv-machine"
              data-active={machine.id === active || undefined}
              onClick={() => onPick(machine.id)}
            >
              <span className="lines-rail-button" data-color={machine.color} style={{ opacity: machine.online ? 1 : 0.5 }}>
                <MachineGlyph device={{ name: machine.name }} size={18} />
              </span>
              <span className="pv-row-text">
                <span className="pv-row-name">{machine.name}</span>
                <span className="pv-row-meta">
                  <span className="pv-online" data-off={!machine.online || undefined} />
                  {machine.status}
                  {machine.owner ? ` · shared by ${machine.owner}` : ''}
                </span>
              </span>
              <Count n={machine.needsYou} />
              <IconChevronRight size={18} className="pv-dim" />
            </button>
          ))}
        </div>
        <div className="pv-label">Plan usage</div>
        <div className="pv-usages">
          <Usage name="Claude Max" windows={[['5 hours', 34], ['Week', 61]]} />
          <Usage name="ChatGPT Pro" windows={[['5 hours', 12], ['Week', 27]]} />
        </div>
        <div className="pv-label">App</div>
        <div className="pv-group">
          <div className="pv-item">
            <IconCloudCheck size={20} />
            <span>Cloud sync</span>
            <span className="pv-item-value">Up to date</span>
          </div>
          <div className="pv-item">
            <IconBooks size={20} />
            <span>Documentation</span>
            <IconChevronRight size={18} className="pv-dim" />
          </div>
          <div className="pv-item">
            <IconMoon size={20} />
            <span>Appearance</span>
            <span className="pv-item-value">Dark</span>
          </div>
          <div className="pv-item">
            <IconSettings size={20} />
            <span>Settings</span>
            <IconChevronRight size={18} className="pv-dim" />
          </div>
        </div>
        <div className="pv-account">
          <span className="pv-avatar">SO</span>
          <span className="pv-row-text">
            <span className="pv-row-name">Sam Okafor</span>
            <span className="pv-row-meta">sam@example.com</span>
          </span>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The deck: every open session at once
// ---------------------------------------------------------------------------

export function DeckScreen({
  ids,
  current,
  tab,
  machine,
  onTab,
  onMachine,
  onPick,
  onClose,
}: {
  ids: string[];
  current: string;
  tab: 'open' | 'all';
  machine: PhoneMachine;
  onTab: (tab: 'open' | 'all') => void;
  onMachine: (id: string) => void;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
}) {
  return (
    <section className="pv-screen">
      <header className="pv-bar pv-bar-deck">
        <PillSwitch
          fullWidth
          aria-label="Which sessions"
          value={tab}
          onChange={onTab}
          items={[
            { value: 'open', label: `Open ${ids.length}` },
            { value: 'all', label: 'All sessions' },
          ]}
        />
        <IconButton label="Settings and account">
          <span className="pv-avatar pv-avatar-small">SO</span>
        </IconButton>
      </header>
      {tab === 'all' && (
        <div className="pv-chips">
          {MACHINES.map((m) => (
            <button
              key={m.id}
              type="button"
              className="pv-chip"
              data-active={m.id === machine.id || undefined}
              onClick={() => onMachine(m.id)}
            >
              <span className="pv-online" data-off={!m.online || undefined} />
              {m.name}
            </button>
          ))}
        </div>
      )}
      <div className="pv-scroll">
        {tab === 'open' ? (
          <div className="pv-deck">
            {ids.map((id) => {
              const { session, project } = ALL[id];
              const { words, detail, color } = statusText(session);
              const needs = sessionRowMeta(session).actionable;
              return (
                <div key={id} className="pv-deck-card" data-current={id === current || undefined} data-needs={needs || undefined}>
                  <button type="button" className="pv-deck-open" onClick={() => onPick(id)}>
                    <span className="pv-tab-top">
                      <StatusMark session={session} size={8} />
                      <span style={{ color }}>
                        {words}
                        {needs && detail ? `: ${detail}` : ''}
                      </span>
                    </span>
                    <span className="pv-deck-name">{session.name}</span>
                    <span className="pv-deck-last">{LAST_LINE[id]}</span>
                    <span className="pv-tab-meta">
                      {project.name} · {AGO[id]}
                    </span>
                  </button>
                  <button type="button" className="pv-tab-close" aria-label={`Close ${session.name}`} onClick={() => onClose(id)}>
                    <IconX size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <ProjectsList machine={machine} current={current} onPick={onPick} />
        )}
      </div>
      <Dock />
    </section>
  );
}
