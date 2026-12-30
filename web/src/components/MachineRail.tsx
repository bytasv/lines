import { useState } from 'react';
import { Box, Stack, Text, Tooltip } from '@mantine/core';
import { IconDeviceDesktop, IconPlus } from '@tabler/icons-react';
import { LOCAL_SHELL } from '../lib/localShell';
import { useStore } from '../store';
import { lastSeenLabel } from '../lib/machineHealth';
import { SHARING_ENABLED } from '../lib/shares';
import { useMachineList } from '../lib/useMachineList';
import { RailAssets } from './assets/RailAssets';
import { useAssetsEnabled } from '../lib/gen';
import { InboxButton } from './InboxButton';
import { MachineAppearancePopover, MachineGlyph, machineColor } from './MachineAppearance';
import { HeaderActions } from './ProjectTabs';
import { SettingsModal } from './SettingsModal';
import { SyncIndicator } from './SyncIndicator';
import { UsageIndicator } from './UsageIndicator';

/**
 * The desktop shell's left edge: the Lines mark on top, which opens the inbox, one
 * button per machine, and the app's own controls (docs, theme, settings, account) at the
 * bottom.
 *
 * Replaces the header's machine switcher. Every machine is one click away, and
 * each carries at most one badge, always in the same corner: amber with a count
 * when sessions there need you, red "!" when the machine itself does (offline,
 * or its worker not answering). An online machine with nothing waiting shows
 * nothing. The machine in front of the user never shows a count — its sessions
 * are already listed beside the rail.
 */
export function MachineRail() {
  const { devices, activeId, healthOf, activityOf, pick } = useMachineList();
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The owned machine whose "Icon & colour…" is open (right-click on its button). */
  const [appearanceFor, setAppearanceFor] = useState<string | null>(null);
  const connection = useStore((s) => s.connectionStatus);
  const machineOffline = useStore((s) => s.machineOffline);
  // One marker, for what the side panel shows: Assets takes it from the machine.
  const assetsEnabled = useAssetsEnabled();
  const assets = useStore((s) => s.assetsOpen && !s.projectsHidden) && assetsEnabled;
  const setAssetsOpen = useStore((s) => s.setAssetsOpen);
  const thisLinkDown = connection !== 'connected' || (!LOCAL_SHELL && machineOffline);

  return (
    <nav className="lines-rail" data-assets={assets || undefined} aria-label="Machines">
      <InboxButton placement="rail" />
      <Box className="lines-rail-divider" />
      {(!SHARING_ENABLED || !devices || devices.length === 0) && (
        // No machine list to draw from (a local window with no cloud, or the list
        // not loaded yet): the rail still shows the machine in front of the user.
        <Stack gap={12} align="center" style={{ flex: 'none' }}>
          <Tooltip
            position="right"
            withArrow
            openDelay={250}
            label={
              <Stack gap={2}>
                <Text size="xs" fw={600}>
                  This machine · this view
                </Text>
                <Text size="xs" c={thisLinkDown ? 'red.4' : 'dimmed'}>
                  {thisLinkDown ? 'Not connected' : 'Online'}
                </Text>
              </Stack>
            }
          >
            <button
              type="button"
              className="lines-rail-machine"
              data-active
              aria-current="true"
              aria-label={`This machine — ${thisLinkDown ? 'not connected' : 'online'}`}
              onClick={() => setAssetsOpen(false)}
            >
              <span className="lines-rail-pill" />
              <span className="lines-rail-button">
                <IconDeviceDesktop size={20} />
                {thisLinkDown && (
                  <span className="lines-rail-badge" data-tone="problem">
                    !
                  </span>
                )}
              </span>
              <span className="lines-rail-name">This machine</span>
            </button>
          </Tooltip>
          {SHARING_ENABLED && (
            <Tooltip label="Add or manage machines" position="right" withArrow openDelay={250}>
              <button
                type="button"
                className="lines-rail-machine"
                aria-label="Add or manage machines"
                onClick={() => setSettingsOpen(true)}
              >
                <span
                  className="lines-rail-button"
                  style={{ background: 'transparent', border: '1px dashed var(--mantine-color-default-border)' }}
                >
                  <IconPlus size={20} />
                </span>
              </button>
            </Tooltip>
          )}
        </Stack>
      )}
      {SHARING_ENABLED && devices && devices.length > 0 && (
        <Stack gap={12} align="center" className="lines-rail-machines">
          {devices.map((device) => {
            const active = device.id === activeId;
            const health = healthOf(device);
            const activity = activityOf(device);
            const problem = health.state === 'offline' || health.state === 'degraded';
            const needsYou = activity?.actionable ?? 0;
            // The badge leaves out the machine in front of the user: its sessions
            // are listed beside the rail. The tooltip still counts them.
            const badgeCount = active ? 0 : needsYou;
            const owner = device.shared ? (device.ownerProfile?.name ?? device.ownerProfile?.email ?? null) : null;
            const ownerFirst = owner ? (owner.includes('@') ? owner : owner.split(' ')[0]) : null;
            const status = [
              health.label.charAt(0).toUpperCase() + health.label.slice(1),
              !problem && activity && activity.running > 0 ? `${activity.running} running` : null,
              !problem && needsYou > 0 ? `${needsYou} need${needsYou === 1 ? 's' : ''} you` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const seen = health.state === 'offline' ? lastSeenLabel(device.lastSeenAt) : null;
            const editing = appearanceFor === device.id;
            const button = (
              <Tooltip
                key={device.id}
                disabled={editing}
                position="right"
                withArrow
                openDelay={250}
                multiline
                maw={280}
                label={
                  <Stack gap={2}>
                    <Text size="xs" fw={600}>
                      {device.name}
                      {active ? ' · this view' : ''}
                      {owner ? ` · shared by ${owner}` : ''}
                    </Text>
                    <Text size="xs" c={problem ? 'red.4' : 'dimmed'}>
                      {status}
                    </Text>
                    {seen && (
                      <Text size="xs" c="dimmed">
                        {seen.startsWith('seen ') ? `Last ${seen}` : seen.charAt(0).toUpperCase() + seen.slice(1)}
                      </Text>
                    )}
                    {ownerFirst && (
                      <Text size="xs" c="dimmed">
                        Sessions here run on {ownerFirst}’s machine, as {ownerFirst}
                      </Text>
                    )}
                  </Stack>
                }
              >
                <button
                  type="button"
                  className="lines-rail-machine"
                  data-active={active || undefined}
                  data-offline={health.state === 'offline' || undefined}
                  aria-current={active ? 'true' : undefined}
                  aria-label={`${device.name} — ${status}`}
                  onClick={() => {
                    // Its sessions are listed again, whichever machine it is.
                    setAssetsOpen(false);
                    pick(device.id);
                  }}
                  onContextMenu={
                    device.shared
                      ? undefined
                      : (e) => {
                          // The owner's own machine: right-click sets its look.
                          // A guest sees the owner's choice and cannot change it.
                          e.preventDefault();
                          setAppearanceFor(device.id);
                        }
                  }
                >
                  <span className="lines-rail-pill" />
                  <span className="lines-rail-button" data-color={machineColor(device)}>
                    <MachineGlyph device={device} size={20} />
                    {problem ? (
                      <span className="lines-rail-badge" data-tone="problem">
                        !
                      </span>
                    ) : badgeCount > 0 ? (
                      <span className="lines-rail-badge" data-tone="attention">
                        {badgeCount > 9 ? '9+' : badgeCount}
                      </span>
                    ) : null}
                  </span>
                  <span className="lines-rail-name">{device.name}</span>
                </button>
              </Tooltip>
            );
            return device.shared ? (
              button
            ) : (
              <MachineAppearancePopover
                key={device.id}
                device={device}
                opened={editing}
                onClose={() => setAppearanceFor(null)}
              >
                {button}
              </MachineAppearancePopover>
            );
          })}
          <Tooltip label="Add or manage machines" position="right" withArrow openDelay={250}>
            <button
              type="button"
              className="lines-rail-machine"
              aria-label="Add or manage machines"
              onClick={() => setSettingsOpen(true)}
            >
              <span
                className="lines-rail-button"
                style={{ background: 'transparent', border: '1px dashed var(--mantine-color-default-border)' }}
              >
                <IconPlus size={20} />
              </span>
            </button>
          </Tooltip>
        </Stack>
      )}
      <Box style={{ flex: 1 }} />
      {/* The asset library, then plan usage, one trigger for every signed-in provider, then cloud sync,
          above the app's own controls; each one's details open beside the rail.
          Usage renders nothing with no provider signed in, sync nothing for a
          guest or before the first status. */}
      <Stack gap={6} align="center" style={{ flex: 'none' }}>
        <RailAssets />
        <UsageIndicator />
        <SyncIndicator placement="rail" />
        <HeaderActions placement="rail" />
      </Stack>
      {SHARING_ENABLED && (
        <SettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} initialSection="devices" />
      )}
    </nav>
  );
}
