import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Badge, Button, Code, Collapse, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  IconChevronDown,
  IconChevronUp,
  IconClockPlay,
  IconPlayerStopFilled,
  IconTerminal2,
  type Icon,
} from '@tabler/icons-react';
import type { BackgroundTaskInfo, SessionMeta } from '@lines/shared';
import { agentMeta } from '../lib/agents';
import { useCanOnSession } from '../lib/can';
import { formatDuration } from '../lib/format';
import { backgroundTaskOrigins, type BackgroundTaskOrigin } from '../lib/transcript';
import { useStore } from '../store';
import { send } from '../ws';
import cs from './Composer.module.css';
import styles from './BackgroundTasks.module.css';

/** "<1m" / "3m" / "1h 5m": the row ticks every 30s, so seconds would lie. */
function elapsedLabel(ms: number): string {
  return ms < 60_000 ? '<1m' : formatDuration(ms).replace(/ \d+s$/, '');
}

/** A subagent as its transcript card names it, Bash as a terminal, anything else by its SDK task type. */
function taskKind(origin: BackgroundTaskOrigin): { label: string; icon: Icon } {
  if (origin.kind === 'Bash') return { label: 'Bash', icon: IconTerminal2 };
  if (origin.subagentType || origin.kind === 'Agent') return agentMeta(origin.subagentType);
  return { label: origin.kind, icon: IconClockPlay };
}

/** A press leaves focus in the prompt: while dictating, Enter there is what sends. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

/**
 * Background tasks still running after their turn, as the top row of the
 * composer's card (or the voice dock's). This is the live truth about work that
 * outlived the turn: which tasks exist comes from the session's meta, so a page
 * reload rebuilds it, while the transcript's own task rows are only a record.
 */
export function BackgroundTasks({ session, className }: { session: SessionMeta; className?: string }) {
  const tasks = session.backgroundTasks;
  if (!tasks?.length) return null;
  return <TasksRow sessionId={session.id} tasks={tasks} className={className} />;
}

/**
 * One task is the row itself. Several are a line that opens into a list. Kind,
 * start and details come from loaded transcript events (backgroundTaskOrigins)
 * and are missing while a task's start is still paging in. Every stop is hidden
 * from a guest without `interrupt`.
 */
function TasksRow({
  sessionId,
  tasks,
  className,
}: {
  sessionId: string;
  tasks: BackgroundTaskInfo[];
  className?: string;
}) {
  const canStop = useCanOnSession(sessionId, 'interrupt');
  const events = useStore((s) => s.transcripts[sessionId]);
  const [expanded, setExpanded] = useState(false);
  // Minute granularity is all the rows show.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const idsKey = tasks.map((t) => t.id).join();
  const origins = useMemo(
    () => backgroundTaskOrigins(events ?? [], tasks),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on ids; type is fixed per id
    [events, idsKey],
  );
  const originOf = (task: BackgroundTaskInfo): BackgroundTaskOrigin => origins.get(task.id) ?? { kind: task.type };
  const starts = tasks.map((t) => originOf(t).startedAt);
  // Only with every start known: a task still paging in is likely the oldest.
  const longest = starts.every((ts) => ts !== undefined)
    ? elapsedLabel(Math.max(0, now - Math.min(...(starts as number[]))))
    : null;
  const row = (task: BackgroundTaskInfo, alone: boolean) => (
    <TaskRow
      key={task.id}
      sessionId={sessionId}
      task={task}
      origin={originOf(task)}
      now={now}
      canStop={canStop}
      alone={alone}
    />
  );

  return (
    // Not announced: the voice dock around it is a live region, and the elapsed time ticks.
    <div
      className={`${cs.palette} ${styles.root}${className ? ` ${className}` : ''}`}
      aria-live="off"
      data-testid="background-tasks"
    >
      {tasks.length === 1 ? (
        row(tasks[0], true)
      ) : (
        <>
          <div className={styles.line}>
            <UnstyledButton
              className={`${styles.open} lines-touch-target`}
              aria-expanded={expanded}
              onMouseDown={keepFocus}
              onClick={() => setExpanded((e) => !e)}
            >
              <span className={styles.who}>
                <span className={styles.dot} aria-hidden />
                <span className={styles.title}>{tasks.length} background tasks</span>
              </span>
              <span className={styles.detail}>{!expanded && tasks.map((t) => t.description).join(', ')}</span>
              {!expanded && longest && <span className={styles.meta}>{longest}</span>}
              <span className={styles.chevron} aria-hidden>
                {expanded ? <IconChevronDown size={13} /> : <IconChevronUp size={13} />}
              </span>
            </UnstyledButton>
            {canStop && (
              <UnstyledButton
                className={`${cs.ghostButton} lines-touch-target`}
                onMouseDown={keepFocus}
                onClick={() => send({ type: 'stopBackgroundTasks', sessionId })}
              >
                <IconPlayerStopFilled size={12} />
                Stop all
              </UnstyledButton>
            )}
          </div>
          <Collapse expanded={expanded} transitionDuration={150}>
            <div className={styles.list}>{tasks.map((t) => row(t, false))}</div>
          </Collapse>
        </>
      )}
    </div>
  );
}

/** One task with its details popover: `alone` it is the composer's row, otherwise a line of the list. */
function TaskRow({
  sessionId,
  task,
  origin,
  now,
  canStop,
  alone,
}: {
  sessionId: string;
  task: BackgroundTaskInfo;
  origin: BackgroundTaskOrigin;
  now: number;
  canStop: boolean;
  alone: boolean;
}) {
  const [opened, setOpened] = useState(false);
  // Esc closes the details and nothing else: unclaimed, it would also discard a
  // running dictation (Composer listens on the window, in the bubble phase).
  useEffect(() => {
    if (!opened) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpened(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [opened]);

  const elapsed = origin.startedAt != null ? elapsedLabel(Math.max(0, now - origin.startedAt)) : null;
  const stop = () => send({ type: 'stopBackgroundTasks', sessionId, taskId: task.id });
  const known = origin.runs != null || origin.reason != null || origin.seq != null;
  const kind = taskKind(origin);
  const meta = elapsed ? `${kind.label} · ${elapsed}` : kind.label;

  return (
    <div className={alone ? styles.line : styles.row}>
      <Popover
        opened={opened}
        onChange={setOpened}
        width="min(360px, calc(100vw - 2rem))"
        position="top"
        withArrow
        shadow="md"
      >
        <Popover.Target>
          <UnstyledButton
            className={`${styles.open} lines-touch-target`}
            aria-label={`Details for ${task.description}`}
            onMouseDown={keepFocus}
            onClick={() => setOpened((o) => !o)}
          >
            {alone ? (
              <span className={styles.who}>
                <span className={styles.dot} aria-hidden />
                <span className={styles.title}>{task.description}</span>
              </span>
            ) : (
              <>
                <span className={styles.kind} aria-hidden>
                  <kind.icon size={13} />
                </span>
                <span className={styles.name}>{task.description}</span>
              </>
            )}
            <span className={styles.meta}>{meta}</span>
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <Stack gap={6}>
            <Group gap={6} wrap="nowrap" align="flex-start">
              <Badge size="xs" variant="light" style={{ flexShrink: 0 }}>
                {origin.kind}
              </Badge>
              <Text size="xs" fw={600} lineClamp={2} style={{ flex: 1, minWidth: 0 }}>
                {task.description}
              </Text>
            </Group>
            {elapsed && (
              <Text size="xs" c="dimmed">
                started {elapsed} ago
              </Text>
            )}
            {!known && (
              <Text size="xs" c="dimmed">
                Details unavailable — start of this task isn&apos;t loaded yet
              </Text>
            )}
            {origin.runs != null && (
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  Runs
                </Text>
                {origin.kind === 'Bash' ? (
                  <Code block fz="xs" style={{ maxHeight: 120, overflow: 'auto' }}>
                    {origin.runs}
                  </Code>
                ) : (
                  <Text size="xs" lineClamp={4}>
                    {origin.runs}
                  </Text>
                )}
              </Stack>
            )}
            {origin.reason != null && (
              <Stack gap={2}>
                <Text size="xs" c="dimmed">
                  Why
                </Text>
                <Text size="xs" fs="italic" c="dimmed" lineClamp={4}>
                  {origin.reason}
                </Text>
              </Stack>
            )}
            {(origin.seq != null || canStop) && (
              <Group justify="space-between" wrap="nowrap">
                {origin.seq != null ? (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onMouseDown={keepFocus}
                    onClick={() => {
                      useStore.getState().jumpToTranscript(sessionId, origin.seq!, origin.toolUseId);
                      setOpened(false);
                    }}
                  >
                    Show in transcript
                  </Button>
                ) : (
                  <span />
                )}
                {canStop && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="gray"
                    leftSection={<IconPlayerStopFilled size={10} />}
                    onMouseDown={keepFocus}
                    onClick={stop}
                  >
                    Stop
                  </Button>
                )}
              </Group>
            )}
          </Stack>
        </Popover.Dropdown>
      </Popover>
      {canStop &&
        (alone ? (
          <UnstyledButton className={`${cs.ghostButton} lines-touch-target`} onMouseDown={keepFocus} onClick={stop}>
            <IconPlayerStopFilled size={12} />
            Stop
          </UnstyledButton>
        ) : (
          <UnstyledButton
            className={`${styles.stop} lines-touch-target`}
            aria-label={`Stop ${task.description}`}
            onMouseDown={keepFocus}
            onClick={stop}
          >
            <IconPlayerStopFilled size={12} />
          </UnstyledButton>
        ))}
    </div>
  );
}
