import { useState, type ReactNode } from 'react';
import { HoverCard, Menu, Stack, Text } from '@mantine/core';
import { IconArrowBackUp, IconClock, IconLoader2, IconTextCaption, IconX } from '@tabler/icons-react';
import { formatSeconds, genUsd, type GenJobInfo } from '@lines/shared';
import { folderPath, placeOfRun } from '../../lib/assets';
import { cancelGen, library, useAsset, useGenStore } from '../../lib/gen';
import { useStore } from '../../store';
import { MakerMark } from '../gen/MakerMark';
import { genProgress, MakingFace, Waveform } from '../gen/media';

/* A generation on its way, wherever the library shows one: how it stands, who asked for it and with what. */

const isMaking = (j: GenJobInfo): boolean => j.state === 'running';
const progressOf = (j: GenJobInfo): number => (isMaking(j) ? genProgress(j.startedAt ?? j.createdAt, j.view.seconds) : 0);

/** Being made, or waiting for its turn. */
export function RunGlyph({ job, size = 13 }: { job: GenJobInfo; size?: number }) {
  return isMaking(job) ? <IconLoader2 size={size} className="lines-gen-turning" aria-hidden /> : <IconClock size={size} aria-hidden />;
}
export const runWords = (j: GenJobInfo): string => (isMaking(j) ? `${Math.round(progressOf(j) * 100)}%` : 'Queued');

/** Who asked for it. */
const askedBy = (j: GenJobInfo): string => (j.requestId ? 'The agent, run by you' : 'You');

function RunFacts({ job }: { job: GenJobInfo }) {
  const folders = useGenStore((s) => s.folders);
  const live = useStore((s) => (job.sessionId ? s.sessions[job.sessionId]?.name : undefined));
  const from = useAsset(job.draft.refs[0]?.id);
  const { view, draft } = job;
  const session = live ?? view.session;
  const going = Math.max(0, Math.floor((Date.now() - ((isMaking(job) && job.startedAt) || job.createdAt)) / 1000));
  const facts: [string, string][] = [
    ['Started by', askedBy(job)],
    ...(session ? [['Session', session] as [string, string]] : []),
    ...(job.workflowStep !== undefined ? [['Workflow', `Step ${job.workflowStep + 1}`] as [string, string]] : []),
    ['Goes to', placeOfRun(job, folders) ? folderPath(folders, placeOfRun(job, folders)) : session ? `Generations › ${session}` : 'Generations'],
    // The model has a line of its own, with its mark.
    ...view.settings.filter(([name]) => name !== 'Model'),
    ...(draft.refs.length ? [['Made from', draft.refs.map((r) => r.name).join(', ')] as [string, string]] : []),
    ['Cost', `about ${genUsd(job.estimateUsd)}`],
  ];
  return (
    <Stack gap={0} data-testid="run-card">
      <div className={view.kind === 'audio' ? undefined : 'lines-gen-hover-face'} style={{ position: 'relative', height: view.kind === 'audio' ? 72 : undefined, overflow: 'hidden', background: 'var(--lines-hover)', display: 'flex', alignItems: 'center', padding: view.kind === 'audio' ? '0 16px' : 0 }}>
        {view.kind === 'audio' ? (
          <Waveform played={progressOf(job)} bars={44} height={34} />
        ) : (
          <MakingFace kind={view.kind} progress={progressOf(job)} from={from} />
        )}
      </div>
      <Stack gap={6} p="9px 12px 10px">
        <Text fz={13} fw={600} lh="18px" c="var(--mantine-color-text)">
          {view.title}
        </Text>
        <Text fz={11.5} lh="15px" c="dimmed" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <RunGlyph job={job} size={12} />
          {isMaking(job) ? `Generating · ${formatSeconds(going)}, usually ${formatSeconds(view.seconds)}` : `Queued · waiting ${formatSeconds(going)}`}
        </Text>
        <Text fz={11.5} lh="15px" c="dimmed">
          <MakerMark inline plain id={view.makerId} name={view.maker} size={11} />
          {view.model}
        </Text>
        {draft.prompt && (
          <Text fz={11.5} lh="16px" lineClamp={4}>
            {draft.prompt}
          </Text>
        )}
        <dl className="lines-gen-run-facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Stack>
    </Stack>
  );
}

/** Its card on resting. `children`: one element, the row or tile. */
export function RunHover({ job, disabled, children }: { job: GenJobInfo; disabled?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <HoverCard position="right-start" offset={{ mainAxis: 14, crossAxis: -6 }} openDelay={300} closeDelay={60} withArrow arrowPosition="side" arrowOffset={15} arrowSize={10} width={264} shadow="md" disabled={disabled} withinPortal onOpen={() => setOpen(true)} onClose={() => setOpen(false)}>
      <HoverCard.Target>{children}</HoverCard.Target>
      <HoverCard.Dropdown p={0} style={{ overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        {open && <RunFacts job={job} />}
      </HoverCard.Dropdown>
    </HoverCard>
  );
}

/** Its right-click menu. */
export function RunMenuItems({ job, onShow }: { job: GenJobInfo; onShow?: () => void }) {
  return (
    <>
      {onShow && (
        <Menu.Item leftSection={<IconArrowBackUp size={14} />} onClick={onShow}>
          Show in chat
        </Menu.Item>
      )}
      {job.draft.prompt && (
        <Menu.Item leftSection={<IconTextCaption size={14} />} onClick={() => library.copyText(job.draft.prompt)}>
          Copy prompt
        </Menu.Item>
      )}
      <Menu.Item leftSection={<IconX size={14} />} onClick={() => void cancelGen(job.id)}>
        Cancel
      </Menu.Item>
    </>
  );
}

/** To the session it runs in, at its place in the chat; undefined where there is none to go to. */
export function showRunOf(job: GenJobInfo): (() => void) | undefined {
  const id = job.sessionId;
  // Read as it is drawn, which it is every moment while anything runs.
  if (!id || !useStore.getState().sessions[id]) return undefined;
  return () => {
    const app = useStore.getState();
    app.showSession(id, { asSession: true });
    app.jumpToTranscript(id, 0, job.id);
  };
}
