import { useRef, useState, type ReactNode } from 'react';
import { Box, Button, Group, Popover, Stack, Text } from '@mantine/core';
import { isProjectColor, isProjectIcon, isSafeMachineLogo, MACHINE_LOGO_MAX } from '@lines/shared';
import { useDevices } from '../lib/devices';
import { setDeviceAppearance, type Device, type DeviceAppearancePatch } from '../lib/storage';
import { AppearancePicker, GLYPHS } from './ProjectAppearance';

/** Two letters for a machine's button: the initials of its first two words, else its first two letters. */
export function machineInitials(name: string): string {
  const words = name.split(/[\s\-_.']+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const word = words[0] ?? name;
  return (word.slice(0, 1).toUpperCase() + word.slice(1, 2).toLowerCase()) || '?';
}

/** The machine's colour when it is one of the shared set, for `data-color`. */
export function machineColor(device: Pick<Device, 'color'>): string | undefined {
  return isProjectColor(device.color) ? device.color : undefined;
}

/**
 * What a machine's rail button shows: its custom logo, else its icon, else its
 * initials. The logo is untrusted SVG from storage, so it only ever goes through
 * `<img>` (no scripts, no external loads) and is re-checked here as well.
 */
export function MachineGlyph({ device, size = 18 }: { device: Pick<Device, 'name' | 'icon' | 'logoSvg'>; size?: number }) {
  if (device.logoSvg && isSafeMachineLogo(device.logoSvg)) {
    return (
      <img
        src={`data:image/svg+xml;utf8,${encodeURIComponent(device.logoSvg)}`}
        alt=""
        width={size + 4}
        height={size + 4}
        draggable={false}
        style={{ display: 'block', objectFit: 'contain' }}
      />
    );
  }
  if (isProjectIcon(device.icon)) {
    const Glyph = GLYPHS[device.icon];
    return <Glyph size={size} stroke={2} />;
  }
  return <>{machineInitials(device.name)}</>;
}

/** Apply a change at once in the shared list, save it, then re-read storage. */
async function saveAppearance(id: string, patch: DeviceAppearancePatch): Promise<void> {
  useDevices.setState((s) => ({
    devices: s.devices?.map((d) => (d.id === id ? { ...d, ...patch } : d)) ?? null,
  }));
  try {
    await setDeviceAppearance(id, patch);
  } finally {
    await useDevices.getState().refresh();
  }
}

/**
 * "Icon & colour…" for a machine the user owns: the projects' icon grid and
 * swatches, plus a custom SVG logo. Saved on the machine's record in storage,
 * so every browser and every guest it is shared with sees the same button.
 */
export function MachineAppearancePopover({
  device,
  opened,
  onClose,
  position = 'right-start',
  children,
}: {
  device: Device;
  opened: boolean;
  onClose: () => void;
  position?: 'right-start' | 'bottom-end' | 'bottom-start';
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const icon = isProjectIcon(device.icon) ? device.icon : null;
  const color = isProjectColor(device.color) ? device.color : null;

  const save = (patch: DeviceAppearancePatch) => {
    setError(null);
    saveAppearance(device.id, patch).catch((err: unknown) =>
      setError(err instanceof Error ? err.message : String(err)),
    );
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MACHINE_LOGO_MAX) {
      setError(`That file is too big: a logo may be up to ${MACHINE_LOGO_MAX / 1024} KB.`);
      return;
    }
    const text = (await file.text()).trim();
    if (!isSafeMachineLogo(text)) {
      setError('Not usable: the file must be a plain SVG, without scripts or links to other files.');
      return;
    }
    save({ logoSvg: text });
  };

  return (
    <Popover
      opened={opened}
      onChange={(o) => !o && onClose()}
      position={position}
      withArrow
      shadow="md"
      width={252}
    >
      <Popover.Target>{children}</Popover.Target>
      <Popover.Dropdown onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Stack gap="xs">
          <AppearancePicker icon={icon} color={color} defaultIcon={null} onChange={save} />
          <Text size="xs" fw={700} c="dimmed" tt="uppercase" mt={4}>
            Custom SVG
          </Text>
          <Group gap={8} wrap="nowrap">
            <Box className="lines-rail-button" data-color={color ?? undefined} style={{ flex: 'none' }}>
              <MachineGlyph device={device} />
            </Box>
            <Button size="compact-xs" variant="default" onClick={() => fileRef.current?.click()}>
              {device.logoSvg ? 'Replace…' : 'Upload…'}
            </Button>
            {device.logoSvg && (
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => save({ logoSvg: null })}>
                Remove
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".svg,image/svg+xml"
              hidden
              onChange={(e) => {
                void onFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
          </Group>
          {error && (
            <Text size="xs" c="red.4">
              {error}
            </Text>
          )}
          <Group justify="space-between" mt={4}>
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              disabled={!device.icon && !device.color && !device.logoSvg}
              onClick={() => save({ icon: null, color: null, logoSvg: null })}
            >
              Reset to initials
            </Button>
            <Button size="compact-xs" variant="default" onClick={onClose}>
              Done
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
