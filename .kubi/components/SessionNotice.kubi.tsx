import { Badge, Button, Group } from '@mantine/core';
import { IconAlertTriangle, IconLogin, IconPlayerPlay, IconPlayerSkipForward, IconRefresh } from '@tabler/icons-react';
import { MachineDot } from '../../web/src/components/MachineDot';
import { SessionNotice } from '../../web/src/components/SessionNotice';

// The notices above a session's transcript, with the content SessionView gives them.
export default {
  component: SessionNotice,
  title: 'Session/SessionNotice',
  argTypes: {
    tone: { type: 'enum', options: ['attention', 'error', 'neutral'] },
  },
};

export const Interrupted = {
  args: {
    tone: 'attention',
    icon: <IconPlayerPlay size={14} />,
    actions: <Button size="compact-xs">Continue</Button>,
    children: 'Interrupted when the app closed. The agent can pick up where it left off.',
  },
};

export const Failed = {
  args: {
    tone: 'error',
    icon: <IconAlertTriangle size={14} />,
    actions: (
      <Button size="compact-xs" leftSection={<IconRefresh size={12} />}>
        Retry
      </Button>
    ),
    children: 'The API is overloaded. Try again in a moment.',
  },
};

/** Every action at once, on a message long enough to wrap. */
export const FailedSignIn = {
  args: {
    tone: 'error',
    icon: <IconAlertTriangle size={14} />,
    actions: (
      <>
        <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconPlayerSkipForward size={12} />}>
          Skip step
        </Button>
        <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconRefresh size={12} />}>
          Retry
        </Button>
        <Button size="compact-xs" leftSection={<IconLogin size={12} />}>
          Sign in
        </Button>
      </>
    ),
    children:
      'Your Claude sign-in has expired, so this step could not finish. Sign in again on this machine, then retry the step or skip it to go on with the workflow.',
  },
};

export const OtherMachine = {
  args: {
    tone: 'neutral',
    icon: <MachineDot health={{ state: 'online', color: 'green', label: 'Connected', block: null }} />,
    children: (
      <Group gap="xs">
        <span>Running on Ada’s MacBook Pro</span>
        <Badge size="xs" variant="light" color="gray">
          Can prompt
        </Badge>
      </Group>
    ),
  },
};
