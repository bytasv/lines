import { useMemo } from 'react';
import { knownSessionGroups, useStore } from '../store';
import { waitingCount } from './phoneLayers';

/** How many sessions wait on the user, on any machine this browser holds: see `waitingCount`. */
export function useWaitingCount({
  among,
  outside,
  except,
}: {
  among?: readonly string[];
  outside?: readonly string[];
  except?: string | null;
}): number {
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const machines = useStore((s) => s.machines);
  const primary = useStore((s) => s.primaryDeviceId ?? '');
  const sessionGroups = useStore((s) => s.sessionGroups);
  const guestLayouts = useStore((s) => s.guestLayouts);
  return useMemo(
    () =>
      waitingCount({
        sessions,
        groups: knownSessionGroups({ sessionGroups, guestLayouts }),
        isShared: (id) => !!machines[sessionMachine[id] ?? primary]?.view.access,
        among,
        outside,
        except,
      }),
    [sessions, sessionMachine, machines, primary, sessionGroups, guestLayouts, among, outside, except],
  );
}
