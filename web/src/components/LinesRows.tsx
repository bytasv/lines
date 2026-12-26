import { useEffect, useMemo, useState } from 'react';
import { Divider, Group, Text, UnstyledButton } from '@mantine/core';
import type {
  LinesEventData,
  MessageVia,
  ParallelOverlapData,
  PermissionRequestData,
  StepPromptInfo,
} from '@lines/shared';
import { LINES_WAKES_MAX } from '@lines/shared';
import { answerTo, answerWords } from '../lib/inbox';
import { linesOn, sortItOut, viaLabel } from '../lib/lines';
import { useStore } from '../store';
import { send } from '../ws';
import styles from './LinesRows.module.css';
import { Markdown } from './Markdown';
import { PermissionPrompt } from './PermissionPrompt';
import { PlanAsk } from './PlanAsk';
import { SessionChip } from './SessionChip';
import { StepPromptHeader } from './StepPromptHeader';

/** A message the user did not type here: the coordinator's own, or theirs passed on. No bubble, so it is not taken for theirs. */
export function ViaMessage({
  via,
  text,
  step,
  full,
}: {
  via: MessageVia;
  text: string;
  /** It started a workflow, whose instructions fold away as they do in a bubble. */
  step?: StepPromptInfo;
  full?: string;
}) {
  return (
    <div className={styles.via} data-testid="lines-message">
      <span className={styles.who}>{viaLabel(via)}</span>
      {step && <StepPromptHeader step={step} text={full ?? text} />}
      <Markdown text={text} />
    </div>
  );
}

/** What opened a turn of the coordinator's own: the sessions it was waiting for. */
export function WatchRow({ sessionIds }: { sessionIds: string[] }) {
  return (
    <Group gap={6} fz="xs" c="dimmed" className="md-body" mt="sm" data-testid="lines-watch">
      <span>Done waiting for</span>
      {sessionIds.map((id) => (
        <SessionChip key={id} sessionId={id} fallback="a session that is gone" />
      ))}
    </Group>
  );
}

/** Another session's open card, to answer here. Once it is answered, how. */
function RequestRow({ sessionId, requestId }: { sessionId: string; requestId: string }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const events = useStore((s) => s.transcripts[sessionId]);
  const loaded = useStore((s) => s.transcriptLoaded[sessionId] === true);
  const linked = useStore(
    (s) => s.machines[s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '']?.connectionStatus === 'connected',
  );
  useEffect(() => {
    if (session && !loaded && linked) send({ type: 'loadTranscript', sessionId, page: {} });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, !session, loaded, linked]);
  const asked = useMemo(
    () =>
      events?.find((e) => {
        const data = e.data as PermissionRequestData;
        return e.kind === 'permission' && data.requestId === requestId && !data.resolution;
      })?.data as PermissionRequestData | undefined,
    [events, requestId],
  );
  const answer = answerTo(events, requestId);
  const said = answer && asked ? answerWords(asked, answer) : null;
  return (
    <div className={styles.request} data-testid="lines-request">
      <Group gap={6} fz="xs" c="dimmed" className="md-body">
        <SessionChip sessionId={sessionId} fallback="A session that is gone" />
        <span>{said ?? (session && !answer ? 'waits for you' : 'No longer asked')}</span>
      </Group>
      {session && asked && !answer && (
        // Its own card: the answer goes to that session.
        asked.toolName === 'ExitPlanMode' ? (
          <PlanAsk sessionId={sessionId} data={asked} />
        ) : (
          <PermissionPrompt sessionId={sessionId} data={asked} docked={{ more: 0 }} />
        )
      )}
    </div>
  );
}

export function LinesEventRow({ data }: { data: LinesEventData }) {
  switch (data.type) {
    case 'note':
      return (
        <div className={styles.note} data-testid="lines-note">
          <span className={styles.dot} />
          <Markdown text={data.text} />
        </div>
      );
    case 'fresh':
      return <Divider my="xs" label="Lines started over here, and no longer remembers what is above" labelPosition="center" data-testid="lines-fresh" />;
    case 'request':
      return <RequestRow sessionId={data.sessionId} requestId={data.requestId} />;
    case 'paused':
      return (
        <Text size="xs" c="dimmed" ta="center" data-testid="lines-paused">
          Lines has gone on by itself {LINES_WAKES_MAX} times. It waits for a word from you.
        </Text>
      );
  }
}

/** On an overlap: hands it to the coordinator, as a message of the user's own. Only where there is one, so never for a guest. */
export function SortItOut({ sessionId, data }: { sessionId: string; data: ParallelOverlapData }) {
  const lines = useStore((s) => linesOn(s.sessions, s.sessionMachine, s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '')?.id ?? null);
  const here = useStore((s) => s.sessions[sessionId]);
  const other = useStore((s) => s.sessions[data.siblingId]);
  const [asked, setAsked] = useState(false);
  if (!lines || !here || !other || here.role || other.role) return null;
  return (
    <UnstyledButton
      className={styles.sort}
      disabled={asked}
      onClick={() => {
        if (!send({ type: 'prompt', sessionId: lines, text: sortItOut(data.files, here, other), attachments: [], onScreen: { sessionId } })) return;
        setAsked(true);
        useStore.getState().showSession(lines);
      }}
    >
      {asked ? 'Lines is on it' : 'Let Lines sort it out'}
    </UnstyledButton>
  );
}
