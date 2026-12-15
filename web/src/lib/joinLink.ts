/**
 * Invite links, as text: reading one, and writing the desktop app's form of it.
 *
 * Free of `import.meta.env` and the DOM, so it can be unit tested (see
 * server/src/joinLink.test.ts). Everything here handles a bearer secret — the
 * grant in the fragment — so nothing here logs its input.
 */

/** An invite's grant: what the link's fragment carries beside the invite code. */
export interface PendingJoinGrant {
  /** The invite it came with, so a stash from one link is never spent on another. */
  code: string;
  /** The machine it is for, as the owner's link named it. */
  device: string;
  token: string;
  bridgeKey: string;
}

/**
 * The URL schemes the desktop app registers. `lines-dev` is a dev checkout's
 * (`npm run dev`), so a dev build never takes the installed app's links.
 */
export const DESKTOP_SCHEMES = ['lines', 'lines-dev'] as const;
export type DesktopScheme = (typeof DESKTOP_SCHEMES)[number];

/** The grant half of an invite link's fragment, or null unless all of it is there. */
export function readGrantFragment(hash: URLSearchParams): Omit<PendingJoinGrant, 'code'> | null {
  const token = hash.get('grant');
  const bridgeKey = hash.get('key');
  const device = hash.get('device');
  return token && bridgeKey && device ? { device, token, bridgeKey } : null;
}

/** The fragment an invite link carries: the grant, the machine key, and which machine. */
export function grantFragment(deviceId: string, grant: { token: string; bridgeKey: string }): string {
  return new URLSearchParams({ grant: grant.token, key: grant.bridgeKey, device: deviceId }).toString();
}

/**
 * An invite link, pasted or handed over: `https://…/join/<code>#…`, a bare
 * `/join/<code>#…` (resolved against `base`), or the desktop form
 * `lines://join/<code>#…`. Null unless it carries the code and the whole grant.
 */
export function parseJoinLinkAt(input: string, base: string): PendingJoinGrant | null {
  let url: URL;
  try {
    url = new URL(input.trim(), base);
  } catch {
    return null;
  }
  const scheme = url.protocol.replace(/:$/, '');
  // `lines://join/<code>` parses with `join` as the host and the code as the path.
  const path = (DESKTOP_SCHEMES as readonly string[]).includes(scheme)
    ? url.host === 'join'
      ? `/join${url.pathname}`
      : null
    : url.protocol === 'https:' || url.protocol === 'http:'
      ? url.pathname
      : null;
  if (!path) return null;
  const match = /^\/join\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  const grant = readGrantFragment(new URLSearchParams(url.hash.replace(/^#/, '')));
  if (!grant) return null;
  let code: string;
  try {
    code = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return { code, ...grant };
}

/**
 * The same invite as a link that opens the desktop app rather than a browser
 * tab — whose storage is not the app window's, so a grant taken up there never
 * reaches the app. The grant still rides only in the fragment.
 */
export function desktopJoinUrl(grant: PendingJoinGrant, scheme: DesktopScheme = 'lines'): string {
  return `${scheme}://join/${encodeURIComponent(grant.code)}#${grantFragment(grant.device, grant)}`;
}

/**
 * The invites worth raising a prompt for: not dismissed here, and not already
 * raised in this page's life. Order kept.
 */
export function invitesToAnnounce<T extends { code: string }>(
  invites: readonly T[],
  dismissed: ReadonlySet<string>,
  shown: ReadonlySet<string>,
): T[] {
  return invites.filter((i) => !dismissed.has(i.code) && !shown.has(i.code));
}

/**
 * Dismissed codes worth keeping: only those still pending, so the list cannot
 * grow without bound as invites are claimed, revoked or expire.
 */
export function pruneDismissed(dismissed: readonly string[], pending: readonly { code: string }[]): string[] {
  const live = new Set(pending.map((i) => i.code));
  return dismissed.filter((code) => live.has(code));
}
