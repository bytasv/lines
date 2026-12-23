// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { useId, useState } from 'react';
import { Anchor, Button, Group, NativeSelect, Progress, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import {
  STUDIO_AUTO_DURATION,
  STUDIO_DURATION_INPUT,
  STUDIO_DURATIONS,
  STUDIO_ID,
  isStudio,
  type RunArtifact,
  type SessionMeta,
  type WorkflowDef,
} from '@lines/shared';
import { useIsGuestOnSession } from '../../lib/can';
import { useMediaUrl } from '../../lib/files';
import { useIsPhone } from '../../lib/layout';
import { useStepResolver } from '../../lib/useStepResolver';
import { send } from '../../ws';
import { AskCard, AskFooter, AskHeader, askStyles } from '../AskCard';
import cs from '../Composer.module.css';
import { PackageInfo } from './PackageEditor';
import { WorkflowChoices } from './WorkflowChoices';

const dimensions: Record<string, string> = {
  landscape: 'Landscape · 1920 × 1080',
  vertical: 'Vertical · 1080 × 1920',
  square: 'Square · 1080 × 1080',
};
const durations = [
  { value: '', label: 'Auto · ' + STUDIO_AUTO_DURATION + 's' },
  ...STUDIO_DURATIONS.map((value) => ({ value, label: value + ' seconds' })),
];

function Artifact({ file }: { file: RunArtifact }) {
  const film = file.kind === 'preview' || file.kind === 'master';
  const [attempt, setAttempt] = useState(0);
  const title =
    file.kind === 'bundle'
      ? 'Download all · ZIP'
      : file.kind === 'source'
        ? 'Editable source · ZIP'
        : file.name;
  return (
    <Stack gap={4} miw={150} style={{ flex: film ? '1 1 190px' : undefined, maxWidth: film ? 360 : '100%' }}>
      <Transfer file={file} title={title} film={film} key={attempt} retry={() => setAttempt(attempt + 1)} />
    </Stack>
  );
}
function Transfer({
  file,
  film,
  title,
  retry,
}: {
  file: RunArtifact;
  film: boolean;
  title: string;
  retry: () => void;
}) {
  const { url, error, progress } = useMediaUrl(
    file.id,
    film ? 'video/mp4' : file.name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
  );
  if (error)
    return (
      <Text size="xs">
        {error}{' '}
        <Anchor component="button" size="xs" onClick={retry}>
          Retry
        </Anchor>
      </Text>
    );
  if (!url)
    return (
      <>
        <Text size="xs">Loading {title}</Text>
        <Progress size="xs" value={100 * progress} />
      </>
    );
  return (
    <>
      {film && (
        <video
          controls
          playsInline
          preload="metadata"
          src={url}
          aria-label={file.name}
          style={{ width: '100%', height: 'min(22vh, 220px)', background: '#191a19', borderRadius: 8 }}
        />
      )}
      <Anchor download={file.name.split('/').pop()} href={url} size="xs" style={{ overflowWrap: 'anywhere' }}>
        {title}
      </Anchor>
    </>
  );
}

function Deliveries({ items }: { items: RunArtifact[] }) {
  const batches = [...new Set(items.map((a) => a.step + '-' + a.revision))].reverse();
  const [selected, select] = useState(batches[0]);
  const files = items.filter((a) => a.step + '-' + a.revision === selected);
  const [collapsed, toggle] = useState(false);
  return (
    <Stack gap={8}>
      <Group gap={6}>
        {batches.map((key) => {
          const file = items.find((a) => a.step + '-' + a.revision === key)!;
          const name =
            file.kind === 'preview'
              ? 'Previews'
              : file.kind === 'master'
                ? 'Masters'
                : 'Step ' + (file.step + 1);
          return (
            <Button
              key={key}
              size="compact-xs"
              variant={key === selected ? 'light' : 'subtle'}
              onClick={() => {
                select(key);
                toggle(false);
              }}
            >
              {name} · v{file.revision}
            </Button>
          );
        })}
        <Anchor component="button" size="xs" onClick={() => toggle(!collapsed)}>
          {collapsed ? 'Show files' : 'Hide files'}
        </Anchor>
      </Group>
      {files[0]?.changes && (
        <Text size="xs" c="dimmed">
          {files[0].changes}
        </Text>
      )}
      {!collapsed && (
        <Group gap="sm" align="start">
          {files.map((f) => (
            <Artifact key={f.id} file={f} />
          ))}
        </Group>
      )}
    </Stack>
  );
}

export function PackagePanel({ session, workflow }: { session: SessionMeta; workflow: WorkflowDef }) {
  const durationId = useId();
  const { resolveStepContent } = useStepResolver();
  const guest = useIsGuestOnSession(session.id);
  const phone = useIsPhone();
  const state = session.workflow!;
  const run = state.packageRun;
  const [draft, setDraft] = useState(run?.inputs ?? {});
  if (guest || session.readOnly) return null;
  const pins = [
    ...new Map(
      [
        ...(workflow.packages ?? []),
        ...workflow.steps.flatMap((step) => resolveStepContent(step)?.packages ?? []),
      ].map((p) => [p.id, p]),
    ).values(),
  ];
  if (!pins.length && !run?.artifacts?.length) return null;
  const studio = isStudio(workflow);
  const request = run?.nativeRequest;
  const pin = pins.find((p) => p.digest === request?.digest);
  const waiting = state.stepStatuses[state.stepIndex] === 'waiting-approval';
  const command = { type: 'workflowPackageControl' as const, sessionId: session.id };
  const input = (key: string, values: string[]) => {
    const inputs = { ...draft, [key]: values };
    if (!values.length) delete inputs[key];
    setDraft(inputs);
    send({ ...command, action: 'inputs', inputs });
  };
  const status = session.status === 'error' && run?.status === session.errorMessage ? undefined : run?.status;
  if (state.started && !run?.artifacts?.length && !status && !request) return null;
  return (
    <div className="lines-transcript-column" style={{ marginBlock: '8px 6px', flexShrink: 0 }}>
      <AskCard phone={phone} testId="package-panel" className={askStyles.scroll}>
        {!state.started && (
          <>
            {!studio && (
              <AskHeader
                mark="none"
                wrap
                title="Run settings"
                aside={pins.map((p) => p.id + ' ' + p.version).join(' · ')}
              />
            )}
            {pins.flatMap((p) =>
              (p.inputs ?? []).map((field) => {
                const key = p.id + '.' + field.name;
                const values = draft[key] ?? field.initial ?? [];
                if (!field.options)
                  return (
                    <div key={key} className={askStyles.qSection}>
                      <div className={askStyles.slot}>
                        <TextInput
                          size="xs"
                          label={field.label}
                          value={values[0] ?? ''}
                          onChange={(event) => input(key, [event.currentTarget.value])}
                        />
                      </div>
                    </div>
                  );
                return (
                  <WorkflowChoices
                    key={key}
                    multi
                    header={p.id === STUDIO_ID ? workflow.name : undefined}
                    question={p.id === STUDIO_ID ? 'Which video formats should I render?' : field.label}
                    options={field.options.map((value) => ({
                      value,
                      label: p.id === STUDIO_ID ? dimensions[value] : value,
                    }))}
                    selected={values}
                    onPick={(value) => {
                      const next = values.includes(value)
                        ? values.filter((v) => v !== value)
                        : [...values, value];
                      if (next.length) input(key, next);
                    }}
                  />
                );
              }),
            )}
            {studio && (
              <div className={askStyles.slot}>
                <Group gap="xs">
                  <Text component="label" size="xs" fw={600} htmlFor={durationId}>
                    Duration
                  </Text>
                  <NativeSelect
                    id={durationId}
                    size="xs"
                    data={durations}
                    value={draft[STUDIO_DURATION_INPUT]?.[0] ?? ''}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      input(STUDIO_DURATION_INPUT, value ? [value] : []);
                    }}
                  />
                  <Text size="xs" c="dimmed" style={{ flex: '1 1 240px' }}>
                    Describe your video idea. You can change the length in chat.
                  </Text>
                </Group>
              </div>
            )}
          </>
        )}
        {status && (
          <div className={askStyles.slot}>
            <Text size="xs" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {status}
            </Text>
          </div>
        )}
        {request && pin && (
          <>
            <AskHeader mark="none" wrap title={`Run ${pin.id} ${pin.version} / ${request.tool} on this machine?`} />
            <div className={askStyles.slot}>
              <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
                {request.entry} · SHA-256 {pin.digest}
              </Text>
              <PackageInfo pin={pin} />
            </div>
            <div className={`${askStyles.note} ${askStyles.warn}`}>
              ⚠ This command runs outside the sandbox with your account’s access to files and the network. Only
              approve code you trust.
            </div>
            <AskFooter>
              <UnstyledButton className={cs.ghostButton} onClick={() => send({ ...command, action: 'cancel' })}>
                Deny
              </UnstyledButton>
              <UnstyledButton
                className={`${cs.primaryButton} ${askStyles.riskButton}`}
                onClick={() => send({ ...command, action: 'native', token: request.token })}
              >
                Allow once
              </UnstyledButton>
            </AskFooter>
          </>
        )}
        {!!run?.artifacts?.length && (
          <div className={askStyles.slot}>
            <Deliveries items={run.artifacts} key={run.artifacts.at(-1)?.id} />
          </div>
        )}
        {run?.preview && state.stepIndex === 1 && waiting && (
          <div className={askStyles.note}>
            Reply to change the shots, movement, timing or sound. Approval renders the latest preview at full
            resolution.
          </div>
        )}
      </AskCard>
    </div>
  );
}
