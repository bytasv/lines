import { Button, CopyButton, Drawer, Group, Modal, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useEffect, useState } from 'react';
import { send } from '../ws';
import styles from './UsageIndicator.module.css';

type Status = { version: string; reason: string; requestId?: string };

export function AntigravitySetup({ status, onClose }: { status: Status; onClose: () => void }) {
  const phone = useMediaQuery('(max-width: 48em)');
  const needsInstall = !status.version || status.reason.startsWith('Install');
  const [install, setInstall] = useState(needsInstall);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const connected = !status.reason;
  useEffect(() => {
    if (!pending) return;
    if (pending === status.requestId) {
      setPending('');
      setError(install && !needsInstall ? '' : status.reason);
      setInstall(needsInstall);
      return;
    }
    const timer = setTimeout(() => {
      setPending('');
      setError('Check the connection to the computer running Lines and try again.');
    }, 35000);
    return () => clearTimeout(timer);
  }, [pending, status, install, needsInstall]);

  function check() {
    const requestId = crypto.randomUUID();
    setError('');
    if (send({ type: 'checkAntigravity', requestId })) setPending(requestId);
    else setError('Reconnect to Lines and try again.');
  }

  const command = install ? 'agy --version' : 'agy login';
  const title = connected ? 'Antigravity connected' : install ? 'Install or update Antigravity' : 'Sign in to Antigravity';
  const button = { className: styles.compact, size: 'compact-xs' };
  const body = <Stack gap="sm" className={phone ? 'lines-safe-bottom' : undefined}>
    <Text fw={600} ta="center" role="status">{title}</Text>
    {connected ? <Text size="sm" ta="center">You’re signed in with Google.</Text> : <>
      <Text size="sm" ta="center">{install ? <>On the computer running Lines, follow the <a href="https://antigravity.google/cli" target="_blank" rel="noreferrer">official installation instructions</a>. Check that the CLI is version 1.6.7 or later.</> :
        'Run this command in Terminal on the computer running Lines. Approve access with Google in your browser, then return here.'}</Text>
      <Group justify="space-between">
        <code>{command}</code>
        <CopyButton value={command}>{({ copied, copy }) =>
          <Button {...button} variant="default" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}
        </CopyButton>
      </Group>
      {error && <Text role="alert" size="xs" ta="center">{error}</Text>}
    </>}
    <Group justify="center">
      {!connected && !install && <Button {...button} variant="default" disabled={!!pending}
        onClick={() => { setInstall(true); setError(''); }}>Back</Button>}
      <Button {...button} data-autofocus loading={!!pending} onClick={connected ? onClose : check}>
        {connected ? 'Done' : install ? 'Continue to sign in' : 'Check connection'}
      </Button>
    </Group>
  </Stack>;
  return phone ?
    <Drawer opened onClose={onClose} aria-label={title} position="bottom" size="auto"
      classNames={{ content: 'lines-mobile-sheet', inner: 'lines-mobile-sheet-inner' }}>{body}</Drawer> :
    <Modal opened centered onClose={onClose} aria-label={title} size={360}>{body}</Modal>;
}
