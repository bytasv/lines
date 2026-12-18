// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { useId, useState } from 'react';
import { Anchor, Button, Group, NativeSelect, Paper, Progress, Stack, Text, TextInput } from '@mantine/core';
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
import { useStepResolver } from '../../lib/useStepResolver';
import { send } from '../../ws';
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
    <Paper
      withBorder
      radius="md"
      p="sm"
      className="lines-transcript-column"
      mt={8}
      mb={6}
      style={{ maxHeight: '42vh', overflowY: 'auto', overflowWrap: 'anywhere', flexShrink: 0 }}
    >
      <Stack gap="xs">
        {!state.started && (
          <>
            {!studio && (
              <Group gap="xs">
                <Text size="sm" fw={650}>
                  Run settings
                </Text>
                <Text size="xs" c="dimmed">
                  {pins.map((p) => p.id + ' ' + p.version).join(' · ')}
                </Text>
              </Group>
            )}
            {pins.flatMap((p) =>
              (p.inputs ?? []).map((field) => {
                const key = p.id + '.' + field.name;
                const values = draft[key] ?? field.initial ?? [];
                if (!field.options)
                  return (
                    <TextInput
                      key={key}
                      size="xs"
                      label={field.label}
                      value={values[0] ?? ''}
                      onChange={(event) => input(key, [event.currentTarget.value])}
                    />
                  );
                return (
                  <WorkflowChoices
                    key={key}
                    multi
                    header={p.id === STUDIO_ID ? 'Video Studio' : undefined}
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
                  Describe your idea for the Desk Crew cut-paper robots. You can change the length in chat.
                </Text>
              </Group>
            )}
          </>
        )}
        {status && (
          <Text size="xs" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {status}
          </Text>
        )}
        {request && pin && (
          <Stack gap={5}>
            <PackageInfo pin={pin} />
            <Text size="sm" fw={600}>
              Run {pin.id} {pin.version} / {request.tool} on this machine?
            </Text>
            <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
              {request.entry} · SHA-256 {pin.digest}
            </Text>
            <Text size="xs">
              This command runs outside the sandbox with your account’s access to files and the network. Only
              approve code you trust.
            </Text>
            <Group>
              <Button
                size="compact-sm"
                color="orange"
                onClick={() => send({ ...command, action: 'native', token: request.token })}
              >
                Allow once
              </Button>
              <Button
                size="compact-sm"
                variant="subtle"
                onClick={() => send({ ...command, action: 'cancel' })}
              >
                Deny
              </Button>
            </Group>
          </Stack>
        )}
        {!!run?.artifacts?.length && <Deliveries items={run.artifacts} key={run.artifacts.at(-1)?.id} />}
        {run?.preview && state.stepIndex === 1 && waiting && (
          <Text size="xs" c="dimmed">
            Reply to change the shots, movement, timing or sound. Approval renders the latest preview at full
            resolution.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
