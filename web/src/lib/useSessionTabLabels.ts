import { useEffect } from 'react';
import { isLinesSession, type SessionMeta, type SessionTabRef } from '@lines/shared';
import { useStore } from '../store';
import { useDevices } from './devices';
import { inProject } from './machines';
import { isAssetTab, tabFile } from './sessionTabs';
import { SHARING_ENABLED } from './shares';

export function baseName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

/**
 * What an open session is labelled with besides its name: its project, its
 * machine, and whether that machine can be reached. For the desktop's tab strip
 * and the phone's session bar and open sessions.
 *
 * Also keeps each tab's cached labels current, so one whose machine later becomes
 * unreachable is still drawn with its last name and project. One of them is
 * mounted at every width, so that never lapses.
 */
export function useSessionTabLabels(): {
  projectLabelOf: (session: SessionMeta) => string;
  machineNameOf: (deviceId: string | undefined) => string | null;
  /** There is more than one machine, so a label has to say which. */
  showMachine: boolean;
  offlineOf: (tab: SessionTabRef) => boolean;
  /** Why it cannot be reached, in words. Null while it can. */
  awayOf: (tab: SessionTabRef) => 'Offline' | 'Not connected' | null;
} {
  const tabs = useStore((s) => s.sessionTabs);
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const machines = useStore((s) => s.machines);
  const projects = useStore((s) => s.projects);
  const projectKeys = useStore((s) => s.projectKeys);
  const primary = useStore((s) => s.primaryDeviceId ?? '');
  const noteSessionTabLabels = useStore((s) => s.noteSessionTabLabels);
  const devices = useDevices((s) => s.devices);

  // By its own machine's projects, as `alertTarget` reads them: the globals
  // describe the one on screen, and a session left on another would be labelled
  // with its bare folder.
  const projectLabelOf = (session: SessionMeta): string => {
    // The coordinator belongs to no project, and its own folder says nothing.
    if (isLinesSession(session)) return '';
    const deviceId = sessionMachine[session.id] ?? primary;
    const view = deviceId === primary ? undefined : machines[deviceId]?.view;
    const keys = view?.projectKeys ?? projectKeys;
    const owner = (view?.projects ?? projects).find((p) => inProject(session, keys, p));
    return baseName(owner?.path ?? session.cwd);
  };
  const machineNameOf = (deviceId: string | undefined): string | null =>
    deviceId ? (devices?.find((d) => d.id === deviceId)?.name ?? null) : null;

  useEffect(() => {
    for (const tab of tabs) {
      const session = sessions[tab.id];
      if (!session) continue;
      const deviceId = sessionMachine[tab.id];
      noteSessionTabLabels(tab.id, {
        name: session.name,
        project: projectLabelOf(session),
        ...(deviceId !== undefined ? { deviceId } : {}),
        // Undefined too: it may have left its group.
        groupId: session.archived ? undefined : session.groupId,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, sessions, sessionMachine, machines, primary, projects, projectKeys]);

  const offlineOf = (tab: SessionTabRef): boolean => {
    // The library is on the server, whatever is off.
    if (isAssetTab(tab)) return false;
    // A file tab is reachable while its machine is; there is no session to miss.
    if (!tabFile(tab) && !sessions[tab.id]) return true;
    const deviceId = tabFile(tab) ? tab.deviceId : (sessionMachine[tab.id] ?? tab.deviceId);
    const slice = deviceId !== undefined ? machines[deviceId] : undefined;
    return !!slice && (slice.connectionStatus !== 'connected' || slice.machineOffline);
  };

  // A machine this browser holds no link to is not known to be off: the list says.
  const awayOf = (tab: SessionTabRef): 'Offline' | 'Not connected' | null => {
    if (!offlineOf(tab)) return null;
    const deviceId = sessionMachine[tab.id] ?? tab.deviceId;
    const off = (deviceId !== undefined && machines[deviceId]?.machineOffline) || devices?.find((d) => d.id === deviceId)?.online === false;
    return off ? 'Offline' : 'Not connected';
  };

  return {
    projectLabelOf,
    machineNameOf,
    showMachine: SHARING_ENABLED && (devices?.length ?? 0) > 1,
    offlineOf,
    awayOf,
  };
}
