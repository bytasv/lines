import { useEffect } from 'react';
import { knownSessionGroups, useStore } from '../store';
import { switchDevice } from '../ws';
import { useDevices } from './devices';
import { machineActivity } from './format';
import { linkedMachineHealth, unlinkedMachineHealth, type MachineHealth } from './machineHealth';
import { sessionsOnMachine } from './machines';
import { SHARING_ENABLED } from './shares';
import { rememberDeviceId, rememberedDeviceId, type Device } from './storage';

/**
 * The machines to choose between, and what each is doing: what the desktop's
 * rail, the documentation header's switcher and the phone's machine list all
 * draw. One rule for a machine's health and one for its counts, so no two of
 * them can disagree about a machine.
 */
export function useMachineList(): {
  /** Null until the list has loaded, and always in a build without machines to pair. */
  devices: Device[] | null;
  refresh: () => Promise<void>;
  /**
   * The machine the UI is pointed at. From the store rather than storage, so a
   * switch re-renders; the remembered id covers the moment before the first link
   * is up and has named one.
   */
  activeId: string | null;
  healthOf: (device: Device) => MachineHealth;
  activityOf: (device: Device) => { running: number; actionable: number } | null;
  /**
   * Make a machine the one the UI is on. A change of view, not a disconnection:
   * `switchDevice` keeps the machine being left linked and arms its idle timer.
   */
  pick: (id: string) => void;
} {
  const devices = useDevices((s) => s.devices);
  const refresh = useDevices((s) => s.refresh);
  const machines = useStore((s) => s.machines);
  const sessions = useStore((s) => s.sessions);
  const sessionGroups = useStore((s) => s.sessionGroups);
  const guestLayouts = useStore((s) => s.guestLayouts);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const activeId = primaryDeviceId ?? rememberedDeviceId();

  useEffect(() => {
    if (SHARING_ENABLED) void refresh();
  }, [refresh]);

  /**
   * From that machine's own slice when a link is held and from the relay's
   * presence report when not — the rule `useSessionMachineHealth` follows.
   * Reading the banner scalars instead would answer for the primary machine on
   * every row, which is the one question a machine list exists to ask.
   */
  const healthOf = (device: Device): MachineHealth => {
    const slice = machines[device.id];
    return slice?.connectionStatus === 'connected'
      ? linkedMachineHealth({
          bridgeAttached: !slice.machineOffline,
          worker: slice.worker,
          storage: slice.storage,
        })
      : unlinkedMachineHealth(device);
  };

  /**
   * What is happening on a machine, counted from the sessions the client already
   * holds for it.
   *
   * Null unless there is a live link: without one the client holds none of that
   * machine's sessions, and a zero would read as "nothing running there" rather
   * than "not connected". Null for a shared machine as well — a guest holds only
   * what was shared with them, so a count would describe their slice while
   * reading as the machine's total.
   */
  const activityOf = (device: Device): { running: number; actionable: number } | null => {
    const slice = machines[device.id];
    if (!slice?.bootstrapped || slice.view.access) return null;
    return machineActivity(
      Object.values(sessionsOnMachine(sessions, sessionMachine, device.id)),
      knownSessionGroups({ sessionGroups, guestLayouts, machines }),
    );
  };

  const pick = (id: string) => {
    if (id === activeId) return;
    rememberDeviceId(id);
    switchDevice(id);
  };

  return { devices, refresh, activeId, healthOf, activityOf, pick };
}
