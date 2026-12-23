import { IconDeviceDesktop } from '@tabler/icons-react';
import { useDevices } from '../lib/devices';
import { LOCAL_SHELL } from '../lib/localShell';
import { linkedMachineHealth } from '../lib/machineHealth';
import type { Device } from '../lib/storage';
import { useStore } from '../store';
import { MachineGlyph, machineColor } from './MachineAppearance';
import styles from './Phone.module.css';

/** A machine's button off the desktop's rail, a size down. Without one to draw, a plain computer. */
export function MachineChip({ device, off }: { device?: Device | null; off?: boolean }) {
  return (
    <span
      className={`lines-rail-button ${styles.chip}`}
      data-color={device ? machineColor(device) : undefined}
      data-off={off || undefined}
    >
      {device ? <MachineGlyph device={device} size={16} /> : <IconDeviceDesktop size={16} />}
    </span>
  );
}

/** The machine the UI is on, as far as its own link can tell. */
export function useThisMachine(): { device: Device | null; on: boolean; linked: boolean; label: string } {
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const device = useDevices((s) => s.devices?.find((d) => d.id === primaryDeviceId) ?? null);
  const linked = useStore((s) => s.connectionStatus === 'connected');
  const machineOffline = useStore((s) => s.machineOffline);
  const worker = useStore((s) => s.workerStatus);
  const storage = useStore((s) => s.storageStatus);
  // The local window ignores `machineOffline`: it is the relay's word, and that
  // window has no relay.
  const health = linkedMachineHealth({ bridgeAttached: LOCAL_SHELL || !machineOffline, worker, storage });
  return { device, linked, on: linked && health.state !== 'offline', label: health.label };
}

/** Its state in words, for the line under its name. */
export function machineState({ linked, label }: { linked: boolean; label: string }): string {
  return linked ? label.charAt(0).toUpperCase() + label.slice(1) : 'Reconnecting…';
}
