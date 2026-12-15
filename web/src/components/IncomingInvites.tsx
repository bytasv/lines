import { useCallback, useEffect, useState } from 'react';
import { Alert, Avatar, Button, Dialog, Group, Stack, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { PRESET_COPY, SHARING_ENABLED, pendingInvites, type PendingInvite } from '../lib/shares';
import { acceptInvite } from '../lib/join';
import { peekJoinGrant } from '../lib/e2ee';
import { invitesToAnnounce, pruneDismissed } from '../lib/joinLink';

const POLL_MS = 60_000;
/** Invite codes the user dismissed here, so a "Not now" is not asked again on every poll. */
const DISMISSED_KEY = 'lines.dismissedInvites';

function readDismissed(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}

function writeDismissed(codes: string[]): void {
  localStorage.setItem(DISMISSED_KEY, JSON.stringify(codes));
}

/**
 * Invitations addressed to this account, raised inside the running app.
 *
 * The connect screen already lists them, but only an account with no machine
 * ever sees that screen — a desktop user always has their own. So this asks,
 * one at a time, wherever the user is.
 *
 * Accepting claims the share. The grant the owner's machine admits a guest on
 * is in the invite link's fragment and nowhere else (storage never holds it),
 * so unless this window already has it — the link was opened here, or through
 * the desktop app's `lines://` link — the machine then asks for the link, and
 * the copy says so up front.
 */
export function IncomingInvites() {
  const [pending, setPending] = useState<PendingInvite[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set(readDismissed()));
  /** Accepted in this page's life: not raised again while storage catches up. */
  const [handled, setHandled] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const poll = useCallback(() => {
    if (document.visibilityState !== 'visible') return;
    // Silent on failure: an extra affordance, never worth an error of its own.
    pendingInvites()
      .then(({ invites }) => {
        setPending(invites);
        // Forget dismissals for invites no longer pending, so the list stays small.
        const kept = pruneDismissed(readDismissed(), invites);
        writeDismissed(kept);
        setDismissed(new Set(kept));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!SHARING_ENABLED) return;
    poll();
    const timer = window.setInterval(poll, POLL_MS);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [poll]);

  const invite = invitesToAnnounce(pending, dismissed, handled)[0] ?? null;
  // Different invite on screen: its own error, if any.
  const code = invite?.code ?? null;
  useEffect(() => setError(null), [code]);

  if (!SHARING_ENABLED || !invite) return null;

  const who = invite.owner?.name ?? invite.owner?.email ?? 'Someone';
  const what = invite.scope === 'session' ? 'a session' : 'their machine';
  const holdsGrant = peekJoinGrant()?.code === invite.code;

  const dismiss = () => {
    const next = [...dismissed, invite.code];
    writeDismissed(next);
    setDismissed(new Set(next));
  };

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(invite.code);
      setHandled((prev) => new Set(prev).add(invite.code));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog opened position={{ bottom: 20, right: 20 }} size="lg" radius="md" withBorder shadow="md">
      <Stack gap="sm">
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <Avatar src={invite.owner?.imageUrl ?? undefined} radius="xl" size={32}>
            {who.slice(0, 1).toUpperCase()}
          </Avatar>
          <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
            <Text size="sm" fw={500}>
              {who} shared {what}
              {invite.machineName ? ` on ${invite.machineName}` : ''} with you
            </Text>
            {invite.preset && (
              <Text size="xs" c="dimmed">
                {PRESET_COPY[invite.preset].label} · {PRESET_COPY[invite.preset].detail}
              </Text>
            )}
            {!holdsGrant && (
              <Text size="xs" c="dimmed">
                To connect you’ll also need the invite link. Ask {invite.owner ? who : 'them'} for it, or
                click it on this computer.
              </Text>
            )}
          </Stack>
        </Group>
        {error && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} variant="light">
            {error}
          </Alert>
        )}
        <Group justify="flex-end" gap="xs">
          <Button size="xs" variant="subtle" color="gray" onClick={dismiss} disabled={busy}>
            Not now
          </Button>
          <Button size="xs" onClick={() => void accept()} loading={busy}>
            Accept
          </Button>
        </Group>
      </Stack>
    </Dialog>
  );
}
