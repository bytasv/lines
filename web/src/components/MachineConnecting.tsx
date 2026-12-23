import { useEffect, useState, type ReactNode } from 'react';
import { Button, UnstyledButton } from '@mantine/core';
import { useDevices } from '../lib/devices';
import { lastSeenLabel } from '../lib/machineHealth';
import { stepText } from '../lib/splashSteps';
import { useStore } from '../store';
import { MachineChip } from './MachineState';
import { OnlineDot, PHONE_PALETTE, PhoneBar } from './PhoneBar';
import styles from './Phone.module.css';

/** After this long, a link that is not up is worth explaining rather than waiting for. */
const SLOW_MS = 6000;

/**
 * A phone's sessions layer. While another machine is being opened, that machine's
 * bar and how far it has got stand over `children`, the list of the one the app is
 * still on: it is moved to once it has answered, so there is never a list without
 * its sessions, nor a new session started on one machine in another's project.
 */
export function MachineConnecting({ children }: { children: ReactNode }) {
  const opening = useStore((s) => s.phoneOpening);
  return (
    <>
      <div className={styles.through} inert={!!opening}>
        {children}
      </div>
      {opening && <Connecting key={opening.deviceId} deviceId={opening.deviceId} since={opening.since} />}
    </>
  );
}

function Connecting({ deviceId, since }: { deviceId: string; since: number }) {
  const device = useDevices((s) => s.devices?.find((d) => d.id === deviceId));
  const linked = useStore((s) => s.machines[deviceId]?.connectionStatus === 'connected');
  // Either the relay's word or the list's: a link to the relay is up for a moment
  // before it says that nobody is behind it.
  const away = useStore((s) => s.machines[deviceId]?.machineOffline === true) || device?.online === false;
  const showLayer = useStore((s) => s.showLayer);
  const helpOpening = useStore((s) => s.helpOpening);
  const [slow, setSlow] = useState(() => Date.now() - since >= SLOW_MS);
  useEffect(() => {
    if (slow) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, since + SLOW_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [slow, since]);

  const name = device?.name ?? 'this machine';
  const step = linked && !away ? 1 : 0;
  return (
    <div className={`${PHONE_PALETTE} ${styles.cover}`}>
      <PhoneBar
        lead={
          <UnstyledButton
            className={`${styles.lead} ${styles.glyph}`}
            aria-label="Machines"
            onClick={() => showLayer(0)}
          >
            <MachineChip device={device} off={away} />
          </UnstyledButton>
        }
        title={device?.name ?? 'Machine'}
        meta={
          <>
            <OnlineDot on={!away} />
            {away ? 'Offline' : 'Connecting'}
          </>
        }
      />
      <div className={styles.steps} data-stuck={away || undefined}>
        <span className={styles.stepsLine} aria-hidden>
          {[0, 1].map((i) => (
            <span key={i} data-now={i === step || undefined} data-done={i < step || undefined} />
          ))}
        </span>
        <span className={styles.stepsSaid} role="status">
          {away ? `${name} is offline` : stepText(step === 0 ? 'connect' : 'load', name)}
        </span>
        <span>
          {away ? `${sentence(lastSeenLabel(device?.lastSeenAt ?? null))}. Its sessions show here once it is back.` : `Step ${step + 1} of 2`}
        </span>
        {slow && (
          <Button variant="default" size="compact-sm" mt="md" onClick={helpOpening}>
            Connection help
          </Button>
        )}
      </div>
    </div>
  );
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
