import { useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { SHARING_ENABLED } from '../lib/shares';
import { parseJoinLink } from '../lib/e2ee';
import { joinFromLink } from '../lib/join';

/**
 * Paste an invite link to join the machine it shares.
 *
 * For a link the user cannot open here — an installed PWA has no way to open a
 * URL into its own context, and a link clicked elsewhere opens the system
 * browser, whose storage is not this window's. The grant in the link's fragment
 * exists nowhere else, so pasting it does what opening `/join` would have:
 * claim the invite, then take up its grant through the same checks.
 *
 * `expectedDevice` refuses a link for any other machine before anything is
 * claimed.
 */
export function JoinWithLink({
  onJoined,
  expectedDevice,
  hint = 'Have an invite link? Paste it here.',
}: {
  onJoined?: (deviceId: string) => void;
  expectedDevice?: string;
  hint?: string;
}) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!SHARING_ENABLED) return null;

  const submit = async () => {
    if (busy || !link.trim()) return;
    setError(null);
    const parsed = parseJoinLink(link);
    // The input holds a bearer secret: gone as soon as it has been read.
    setLink('');
    if (!parsed) {
      setError('That isn’t a Lines invite link.');
      return;
    }
    if (expectedDevice && parsed.device !== expectedDevice) {
      setError('That link is for a different machine.');
      return;
    }
    setBusy(true);
    try {
      const deviceId = await joinFromLink(parsed);
      setBusy(false);
      onJoined?.(deviceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <Stack gap={6}>
      {hint && (
        <Text size="sm" c="dimmed">
          {hint}
        </Text>
      )}
      <Group gap="xs" wrap="nowrap">
        <TextInput
          placeholder="https://…/join/…"
          value={link}
          onChange={(e) => setLink(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
          style={{ flex: 1 }}
        />
        <Button onClick={() => void submit()} disabled={!link.trim() || busy} loading={busy}>
          Join
        </Button>
      </Group>
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={16} />} variant="light">
          {error}
        </Alert>
      )}
    </Stack>
  );
}
