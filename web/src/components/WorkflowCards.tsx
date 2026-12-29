import { useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Anchor, Group, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconCheck, IconSearch } from '@tabler/icons-react';
import type { StepContent, WorkflowDef } from '@lines/shared';
import { MOD } from '../lib/platform';
import { useStepResolver } from '../lib/useStepResolver';
import { Keycap } from './AskCard';
import { PressTooltip as Tooltip } from './PressTooltip';
import { UntrustedBadge } from './workflow/UntrustedReview';
import styles from './WorkflowCards.module.css';

type Cols = Record<string, number>;
// Size the rows to their container, which can share a wide window with the editor.
const GRID_COLS: Cols = { base: 1, '320px': 2, '560px': 3 };
/** The recent row carries the Chat card too; the connection cards line up with it. */
export const RECENT_COLS: Cols = { base: 1, '320px': 2, '720px': 4 };

function ago(ms: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * How a session starts: a Chat card and the workflows worth offering first, or
 * every workflow with a search. Holds no choice of its own: the new-session view
 * attaches what is picked, the new-session offer in a chat keeps it for its answer.
 */
export function WorkflowCards({
  own,
  foreign,
  shown,
  lastRun,
  selectedId,
  browsing,
  onBrowsing,
  onChat,
  onPick,
  onSettings,
  changed = 0,
  resolveWorkflow,
  isDisabled,
  label,
  chatNote,
  recentCols = RECENT_COLS,
  browseHeight,
}: {
  own: WorkflowDef[];
  foreign: WorkflowDef[];
  /** The cards beside Chat, in order. */
  shown: WorkflowDef[];
  lastRun: ReadonlyMap<string, number | undefined>;
  /** Null: Chat. */
  selectedId: string | null;
  browsing: boolean;
  onBrowsing: (browsing: boolean) => void;
  onChat: () => void;
  onPick: (e: ReactMouseEvent, def: WorkflowDef) => void;
  /** Puts a button for the steps' settings on every workflow's card. */
  onSettings?: (def: WorkflowDef) => void;
  /** How many steps of the selected workflow this run has changed. */
  changed?: number;
  /** The def as it would run (an own workflow inlined), for the step flow. */
  resolveWorkflow?: (id: string) => WorkflowDef | undefined;
  isDisabled?: (def: WorkflowDef) => boolean;
  label: string;
  chatNote: string;
  recentCols?: Cols;
  /** Cap on the browse grid, which then scrolls by itself. */
  browseHeight?: number;
}) {
  const [query, setQuery] = useState('');
  const card = (def: WorkflowDef) => (
    <WorkflowCard
      key={def.id}
      def={def}
      flow={resolveWorkflow?.(def.id) ?? def}
      selected={def.id === selectedId}
      disabled={isDisabled?.(def)}
      lastRunAt={lastRun.get(def.id)}
      foreign={foreign.some((w) => w.id === def.id)}
      changed={def.id === selectedId ? changed : 0}
      onClick={(e) => onPick(e, def)}
      onSettings={onSettings && (() => onSettings(def))}
    />
  );

  if (!browsing) {
    return (
      <Stack gap={12}>
        <Group justify="space-between">
          <Text className={styles.sectionLabel}>{label}</Text>
          {own.length + foreign.length > 0 && (
            <Anchor component="button" type="button" className={styles.browse} onClick={() => onBrowsing(true)}>
              Browse all workflows →
            </Anchor>
          )}
        </Group>
        <SimpleGrid type="container" cols={recentCols} spacing={10}>
          <ChatCard note={chatNote} selected={!selectedId} onClick={onChat} />
          {shown.map(card)}
        </SimpleGrid>
      </Stack>
    );
  }

  const q = query.trim().toLowerCase();
  const matches = (w: WorkflowDef) => !q || w.name.toLowerCase().includes(q);
  const groups = [
    { title: 'Yours', defs: own.filter(matches) },
    { title: 'Shared by others', defs: foreign.filter(matches) },
  ].filter((g) => g.defs.length > 0);
  return (
    <Stack gap={14}>
      <Group justify="space-between" wrap="nowrap">
        <TextInput
          size="xs"
          placeholder="Search workflows"
          leftSection={<IconSearch size={14} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          style={{ flex: 1, minWidth: 0, maxWidth: 320 }}
          autoFocus
        />
        <Anchor component="button" type="button" size="xs" onClick={() => onBrowsing(false)}>
          ← Workflows
        </Anchor>
      </Group>
      <Stack gap={14} className={browseHeight ? styles.browseScroll : undefined} mah={browseHeight}>
        {groups.map((g) => (
          <Stack key={g.title} gap={14}>
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">
              {g.title}
            </Text>
            <SimpleGrid type="container" cols={GRID_COLS} spacing={10}>
              {g.defs.map(card)}
            </SimpleGrid>
          </Stack>
        ))}
        {groups.length === 0 && (
          <Text size="sm" c="dimmed">
            No workflow matches “{query.trim()}”.
          </Text>
        )}
      </Stack>
    </Stack>
  );
}

/** The selected card's ring and check: drawn over the card so hover never touches them. */
function SelectedMark() {
  return (
    <>
      <span className={styles.ring} aria-hidden />
      <span className={styles.check} aria-hidden>
        <IconCheck size={12} stroke={3.2} />
      </span>
    </>
  );
}

/** No workflow: a plain chat, on the settings `note` names. */
function ChatCard({ note, selected, onClick }: { note: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={styles.card}
      data-selected={selected || undefined}
      aria-pressed={selected}
      onClick={onClick}
    >
      <div className={`${styles.thumb} ${styles.chatThumb}`}>
        <div className={styles.bubble}>
          <span className={styles.bubbleDot} />
          <span className={styles.bubbleDot} />
          <span className={styles.bubbleDot} />
        </div>
      </div>
      <div className={styles.meta}>
        <Text fz={12} fw={600} truncate>
          Chat
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {note}
        </Text>
      </div>
      {selected && <SelectedMark />}
    </button>
  );
}

function WorkflowCard({
  def,
  flow,
  selected,
  disabled,
  lastRunAt,
  foreign,
  changed,
  onClick,
  onSettings,
}: {
  def: WorkflowDef;
  /** The def as it would run (an own workflow inlined), for the step flow. */
  flow: WorkflowDef;
  selected: boolean;
  disabled?: boolean;
  lastRunAt?: number;
  foreign: boolean;
  changed: number;
  onClick: (e: ReactMouseEvent) => void;
  onSettings?: () => void;
}) {
  // R2 down or misconfigured, or a URL the CSP refuses: fall back to the steps.
  const [broken, setBroken] = useState<string | null>(null);
  const cover = def.images?.[0];
  const n = def.steps.length;
  const name = def.name || 'Untitled workflow';
  const settable = !!onSettings && !disabled;
  const card = (
    <button
      type="button"
      className={styles.card}
      data-selected={selected || undefined}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
    >
      <div className={styles.thumb}>
        {cover && broken !== cover ? (
          <img src={cover} alt="" className={styles.cover} onError={() => setBroken(cover)} />
        ) : (
          <StepFlowThumb def={flow} />
        )}
      </div>
      <div className={styles.meta}>
        <Group gap={6} wrap="nowrap">
          <Text fz={12} fw={600} truncate style={{ flex: 1, minWidth: 0 }}>
            {name}
          </Text>
          <UntrustedBadge mark={def.untrusted} ownerName={def.ownerName} />
        </Group>
        <Text size="xs" c="dimmed" truncate className={settable ? styles.beside : undefined}>
          {n} step{n === 1 ? '' : 's'}
          {changed > 0 ? (
            <>
              {' · '}
              <span className={styles.changed}>{changed} changed</span>
            </>
          ) : lastRunAt !== undefined ? ` · ${ago(lastRunAt)}` : foreign && def.ownerName ? ` · by ${def.ownerName}` : ''}
        </Text>
      </div>
      {selected && <SelectedMark />}
    </button>
  );
  if (!settable) return card;
  // Over the card, beside it in the markup: a button cannot hold a button.
  return (
    <div className={styles.cell} data-selected={selected || undefined} data-wide-key={MOD.length > 1 || undefined}>
      {card}
      <Tooltip label="Models, effort and goals per step" withArrow openDelay={300}>
        <UnstyledButton className={styles.settings} aria-label={`Step settings of ${name}`} onClick={onSettings}>
          <span className={styles.hint} aria-hidden>
            <Keycap>{MOD}</Keycap>
            click
          </span>
          <IconAdjustmentsHorizontal size={14} className={styles.settingsIcon} />
        </UnstyledButton>
      </Tooltip>
    </div>
  );
}

/**
 * A workflow drawn as its steps: a horizontal chain of numbered dots, each with
 * its name. A chain wider than the card runs off the right edge under a fade.
 */
function StepFlowThumb({ def }: { def: WorkflowDef }) {
  const { resolveStepContent } = useStepResolver();
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflows(el.scrollWidth > el.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [def.steps.length]);
  return (
    <div ref={ref} className={styles.flow} data-overflow={overflows || undefined}>
      <div className={styles.chain}>
        {def.steps.map((step, i) => {
          const content: StepContent | undefined = resolveStepContent(step);
          const name = content?.name ?? 'Pinned step';
          return (
            <div key={i} className={styles.step} title={name}>
              <div className={styles.rail}>
                <span className={styles.railLine} data-off={i === 0 || undefined} />
                <span className={styles.stepNum}>{i + 1}</span>
                <span className={styles.railLine} data-off={i === def.steps.length - 1 || undefined} />
              </div>
              <span className={styles.stepName}>{name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
