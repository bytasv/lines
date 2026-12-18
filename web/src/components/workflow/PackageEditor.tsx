// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { useRef, useState } from 'react';
import { Badge, Button, Code, Group, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import {
  STUDIO_ID,
  checkManifest,
  isStepRef,
  packagePathOk,
  type PackageFiles,
  type PackageManifest,
  type PackageAction,
  type WorkflowPackage,
} from '@lines/shared';
import { fileRequest } from '../../ws';
import { useStore } from '../../store';

function base64(buffer: ArrayBuffer) {
  const view = new Uint8Array(buffer);
  let result = '';
  for (let i = 0; i < view.length; i += 16384) result += String.fromCharCode(...view.subarray(i, i + 16384));
  return btoa(result);
}
async function inspect(files: File[]) {
  if (files.length > 256 || files.reduce((total, f) => total + f.size, 0) > 4 * 1024 * 1024)
    throw Error('Use up to 256 files and 4 MiB.');
  const entries: PackageFiles = Object.create(null);
  for (const file of files) {
    const name = file.webkitRelativePath.split('/').slice(1).join('/') || file.name;
    if (!packagePathOk(name) || Object.hasOwn(entries, name))
      throw Error('Remove hidden or unsupported file: ' + name);
    entries[name] = base64(await file.arrayBuffer());
  }
  if (!entries['lines.package.json']) throw Error('Choose a folder with lines.package.json at its root.');
  const manifest: PackageManifest = JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(entries['lines.package.json']), (c) => c.charCodeAt(0))),
  );
  checkManifest(manifest, entries);
  if (manifest.id === STUDIO_ID) throw Error('Use a unique package id.');
  return { manifest, entries };
}

export function PackageInfo({ pin }: { pin: WorkflowPackage }) {
  const [files, load] = useState<PackageFiles>();
  const [error, fail] = useState('');
  async function review() {
    try {
      const response = await fileRequest('workflowPackage', {
        packageDigest: pin.digest,
        packageOwner: pin.ownerId,
      });
      if (response.status !== 200) throw Error('Could not fetch the pinned files.');
      load(response.body as PackageFiles);
      fail('');
    } catch (e) {
      fail(String(e));
    }
  }
  return (
    <details>
      <summary style={{ cursor: 'pointer', fontSize: 13 }}>
        {pin.id} · {pin.version} · {pin.digest.slice(0, 10)}
      </summary>
      <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
        SHA-256 {pin.digest}
      </Text>
      {pin.tools.map((tool) => (
        <Text key={tool.name} size="xs">
          {tool.name} · {tool.runtime} · {tool.entry}
          {['node', 'native'].includes(tool.runtime)
            ? ' · Full host access after one-time approval'
            : ' · Isolated'}
        </Text>
      ))}
      {pin.id !== STUDIO_ID && !files && (
        <Button variant="subtle" size="compact-xs" onClick={review}>
          Inspect files
        </Button>
      )}
      {error && (
        <Text c="red" size="xs">
          {error}
        </Text>
      )}
      {files &&
        Object.entries(files).map(([name, data]) => (
          <details key={name}>
            <summary style={{ cursor: 'pointer', fontSize: 12 }}>{name}</summary>
            <Code block mah={220}>
              {/\.(js|json|cjs|mjs|txt|md|css|html|svg|py|sh)$/i.test(name)
                ? new TextDecoder().decode(Uint8Array.from(atob(data.slice(0, 87380)), (c) => c.charCodeAt(0)))
                : pin.files[name]}
            </Code>
            {data.length > 87380 && <Text size="xs">Preview truncated.</Text>}
            <a download={name.split('/').pop()} href={'data:application/octet-stream;base64,' + data}>
              Save file
            </a>
          </details>
        ))}
    </details>
  );
}

export function PackageEditor({
  pins = [],
  inherited = [],
  readOnly,
  change,
  action,
  setAction,
}: {
  pins?: WorkflowPackage[];
  inherited?: WorkflowPackage[];
  readOnly: boolean;
  change: (pins: WorkflowPackage[]) => void;
  action?: PackageAction;
  setAction?: (value?: PackageAction) => void;
}) {
  const folder = useRef<HTMLInputElement>(null);
  const [pending, stage] = useState<Awaited<ReturnType<typeof inspect>>>();
  const [error, fail] = useState('');
  const [busy, working] = useState(false);
  const workflows = useStore((s) => s.workflows);
  const steps = useStore((s) => s.steps);
  const available = [...new Map([...inherited, ...pins].map((p) => [p.id, p])).values()];
  const known = [
    ...new Map(
      [
        ...workflows.flatMap((w) => [
          ...(w.packages ?? []),
          ...w.steps.flatMap((s) => (isStepRef(s) ? [] : (s.packages ?? []))),
        ]),
        ...steps.flatMap((s) => s.packages ?? []),
      ]
        .filter((p) => p.id !== STUDIO_ID && !available.some((other) => other.digest === p.digest))
        .map((p) => [p.digest, p]),
    ).values(),
  ];
  const tools = available.flatMap((p) =>
    p.tools.map((tool) => ({
      value: p.id + '.' + tool.name,
      label: p.id + ' / ' + tool.name + ' · ' + tool.runtime,
    })),
  );
  const add = (pin: WorkflowPackage) => change([...pins.filter((p) => p.id !== pin.id), pin]);
  async function attach() {
    if (!pending) return;
    working(true);
    try {
      const response = await fileRequest('workflowPackage', { packageFiles: pending.entries });
      if (response.status !== 200)
        throw Error((response.body as { error?: string })?.error ?? 'Package import failed.');
      add(response.body as WorkflowPackage);
      stage(undefined);
      fail('');
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  if (readOnly && !pins.length && !action) return null;
  return (
    <Stack gap={6}>
      <Group gap={8}>
        <Text size="xs" fw={600}>
          {setAction ? 'Step packages' : 'Workflow packages'}
        </Text>
        {!readOnly && (
          <>
            <input
              hidden
              ref={folder}
              type="file"
              multiple
              {...{ webkitdirectory: '' }}
              onChange={async (event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                stage(undefined);
                fail('');
                try {
                  stage(await inspect(files));
                } catch (e) {
                  fail(String(e));
                }
              }}
            />
            <Button size="compact-xs" variant="subtle" onClick={() => folder.current?.click()}>
              Import folder
            </Button>
            {!!known.length && (
              <Select
                size="xs"
                placeholder="Reuse a version"
                value={null}
                data={known.map((p) => ({
                  value: p.digest,
                  label: p.id + ' ' + p.version + ' · ' + p.digest.slice(0, 8),
                }))}
                onChange={(value) => {
                  const pin = known.find((p) => p.digest === value);
                  if (pin) add(pin);
                }}
              />
            )}
          </>
        )}
      </Group>
      {error && (
        <Text c="red" size="xs">
          {error}
        </Text>
      )}
      {pending && (
        <Stack gap={5}>
          <Text size="xs">
            {pending.manifest.id} · {pending.manifest.version}
          </Text>
          {pending.manifest.tools.map((tool) => (
            <Badge key={tool.name} color={['native', 'node'].includes(tool.runtime) ? 'orange' : 'gray'}>
              {tool.name} · {tool.runtime}
            </Badge>
          ))}
          <Code block mah={120}>
            {Object.keys(pending.entries).join('\n')}
          </Code>
          <Text size="xs">
            Every listed file goes to your bridge and private sync when enabled. Publishing this workflow or step
            also shares its packages. Remove secrets before attaching.
          </Text>
          <Group>
            <Button size="compact-xs" onClick={attach} loading={busy}>
              Attach this version
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => stage(undefined)}>
              Cancel
            </Button>
          </Group>
        </Stack>
      )}
      {pins.map((pin) => (
        <Group key={pin.digest} gap={6}>
          <PackageInfo pin={pin} />
          {!readOnly && pin.id !== STUDIO_ID && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="red"
              onClick={() => {
                change(pins.filter((p) => p.id !== pin.id));
                if (action?.packageId === pin.id) setAction?.();
              }}
            >
              Remove
            </Button>
          )}
        </Group>
      ))}
      {setAction && (!!tools.length || !!action) && (
        <Group gap="sm" align="end">
          <Select
            label="Tool"
            size="xs"
            readOnly={readOnly}
            placeholder="Agent only"
            clearable
            data={tools}
            value={action ? action.packageId + '.' + action.tool : null}
            onChange={(value) => {
              if (!value) return setAction();
              const [packageId, tool] = value.split('.');
              setAction({ packageId, tool, mode: action?.mode ?? 'transform' });
            }}
          />
          {action && (
            <SegmentedControl
              size="xs"
              readOnly={readOnly}
              value={action.mode}
              data={[
                { value: 'transform', label: 'After agent' },
                { value: 'run', label: 'Tool only' },
              ]}
              onChange={(v) => setAction({ ...action, mode: v === 'run' ? 'run' : 'transform' })}
            />
          )}
        </Group>
      )}
    </Stack>
  );
}
