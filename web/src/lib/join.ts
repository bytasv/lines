/**
 * Taking up an invite: the one sequence behind every way in — `/join`, a pasted
 * link, an emailed invitation accepted from a prompt, and the desktop app's
 * `lines://join/…` link (which the shell turns into `/join`).
 *
 * The grant itself never leaves this browser: storage is told only the invite
 * code (the claim), and the grant from the link's fragment is bound to the
 * machine here, through the same device and pin checks whichever way it came.
 */
import { claimInvite } from './shares';
import { useDevices } from './devices';
import { rememberDeviceId } from './storage';
import { switchDevice } from '../ws';
import { adoptJoinGrant, peekJoinGrant, stashJoinGrant, type PendingJoinGrant } from './e2ee';

/**
 * Bind the grant stashed for `code`, if there is one, to the machine the claim
 * named. Throws when there is one and it cannot be taken up: a link naming a
 * different machine than the invite, or a different key than the one this
 * browser already trusts for that machine. With no grant stashed for this
 * invite it does nothing — the machine then refuses, and its gate asks for the
 * link.
 */
function takeUpGrant(deviceId: string, code: string): void {
  const pending = peekJoinGrant();
  if (!pending || pending.code !== code) return;
  if (pending.device !== deviceId) {
    throw new Error('That link is for a different machine than the invitation names.');
  }
  if (!adoptJoinGrant(deviceId, code)) {
    throw new Error('That link names a different key for this machine than the one this browser already trusts.');
  }
}

/**
 * Claim an invite by its code, take up its grant if this browser holds it, and
 * point the app at the machine. Resolves to that machine's id.
 *
 * An invite this account already claimed (another browser, or site data
 * cleared since) is a share it already holds, and what this browser lacks is
 * only the grant: when the stashed grant names a machine shared with this
 * account, it is taken up instead of failing on a spent invite.
 */
export async function acceptInvite(code: string): Promise<string> {
  let deviceId: string;
  try {
    ({ deviceId } = await claimInvite(code));
  } catch (err) {
    const pending = peekJoinGrant();
    if (!pending || pending.code !== code) throw err;
    await useDevices.getState().refresh();
    const held = (useDevices.getState().devices ?? []).some((d) => d.id === pending.device && d.shared);
    if (!held) throw err;
    deviceId = pending.device;
  }
  takeUpGrant(deviceId, code);
  rememberDeviceId(deviceId);
  // Awaited, so the device gate sees the new machine in the list before it is
  // selected — the same path "Use this" in Settings takes.
  await useDevices.getState().refresh();
  switchDevice(deviceId);
  return deviceId;
}

/** A pasted or handed-over link: stashed exactly as opening it would have, then accepted. */
export function joinFromLink(parsed: PendingJoinGrant): Promise<string> {
  stashJoinGrant(parsed);
  return acceptInvite(parsed.code);
}
