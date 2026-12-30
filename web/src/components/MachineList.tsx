import { useEffect, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { lastSeenLabel } from '../lib/machineHealth';
import { SHARING_ENABLED } from '../lib/shares';
import type { Device } from '../lib/storage';
import { useMachineList } from '../lib/useMachineList';
import { useStore } from '../store';
import { MachineChip, machineState, useThisMachine } from './MachineState';
import { Count, OnlineDot, PHONE_PALETTE, PhoneBar, PhoneIconButton } from './PhoneBar';
import { HeaderActions } from './ProjectTabs';
import { AssetsRow } from './assets/PhoneAssets';
import { useAssetsEnabled } from '../lib/gen';
import { SettingsModal } from './SettingsModal';
import { UsageIndicator } from './UsageIndicator';
import styles from './Phone.module.css';

/**
 * A phone's bottom layer: what the desktop's rail holds. The machines, plan usage,
 * and a card with the account and the app's own controls where the composer sits
 * over a session.
 */
export function MachineList() {
  const { devices, refresh, activeId, healthOf, activityOf } = useMachineList();
  const inFront = useStore((s) => s.phoneView === 'machines');
  const openMachine = useStore((s) => s.openMachine);
  const here = useThisMachine();
  // One row is lit, for what the layer over this one shows.
  const assetsEnabled = useAssetsEnabled();
  const assets = useStore((s) => s.assetsOpen) && assetsEnabled;
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Mounted for as long as the app is, so it asks again whenever it is looked at.
  useEffect(() => {
    if (inFront && SHARING_ENABLED) void refresh();
  }, [inFront, refresh]);

  /** What is going on there, or since when nothing can be. */
  const wordsFor = (device: Device): string => {
    const health = healthOf(device);
    const quiet = health.state === 'unknown' && !device.online;
    if (health.state === 'offline' || quiet) return `Offline, ${lastSeenLabel(device.lastSeenAt)}`;
    const running = health.state === 'online' ? (activityOf(device)?.running ?? 0) : 0;
    return running > 0 ? `${running} running` : health.label.charAt(0).toUpperCase() + health.label.slice(1);
  };

  return (
    <>
      <PhoneBar corner title="Machines">
        {SHARING_ENABLED && (
          <PhoneIconButton label="Add or manage machines" onClick={() => setSettingsOpen(true)}>
            <IconPlus size={18} />
          </PhoneIconButton>
        )}
      </PhoneBar>
      <div className={`${PHONE_PALETTE} ${styles.scroll}`}>
        {devices?.length ? (
          devices.map((device) => {
            const state = healthOf(device).state;
            const owner = device.shared ? (device.ownerProfile?.name ?? device.ownerProfile?.email) : null;
            return (
              <MachineRow
                key={device.id}
                device={device}
                name={device.name}
                on={state === 'online' || state === 'degraded'}
                words={owner ? `${wordsFor(device)} · shared by ${owner}` : wordsFor(device)}
                waiting={activityOf(device)?.actionable ?? 0}
                selected={device.id === activeId && !assets}
                onClick={() => openMachine(device.id)}
              />
            );
          })
        ) : (
          // No list to draw from (a local window with no cloud, or not loaded yet):
          // the machine in front of the user is still one to go back to.
          <MachineRow
            name="This machine"
            on={here.on}
            words={machineState(here)}
            waiting={0}
            selected={!assets}
            onClick={() => {
              useStore.getState().setAssetsOpen(false);
              useStore.getState().setPhoneView('sessions');
            }}
          />
        )}
        <AssetsRow />
        <UsageIndicator placement="cards" />
      </div>
      <div className={`${PHONE_PALETTE} ${styles.dock} ${styles.foot}`}>
        <HeaderActions placement="foot" />
      </div>
      {SHARING_ENABLED && (
        <SettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} initialSection="devices" />
      )}
    </>
  );
}

function MachineRow({
  device,
  name,
  on,
  words,
  waiting,
  selected,
  onClick,
}: {
  device?: Device;
  name: string;
  on: boolean;
  words: string;
  /** Sessions there that need the user, on the machine in front too: its list is behind this one. */
  waiting: number;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton
      className={styles.row}
      data-selected={selected || undefined}
      aria-current={selected || undefined}
      onClick={onClick}
    >
      <MachineChip device={device} off={!on} />
      <span className={styles.rowText}>
        <span className={styles.rowName}>{name}</span>
        <span className={styles.rowMeta}>
          <OnlineDot on={on} />
          {words}
        </span>
      </span>
      <Count n={waiting} />
    </UnstyledButton>
  );
}
