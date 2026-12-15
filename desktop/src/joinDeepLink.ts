/**
 * `lines://join/<code>#grant=…&key=…&device=…`: an invite link that opens this
 * app instead of a browser tab, whose storage is not the app window's.
 *
 * Pure, so it can be tested without Electron (server/src/joinLink.test.ts).
 * The fragment is a bearer secret — the grant the owner's machine minted for
 * the invitee — so neither the input nor the result may ever be logged; the
 * rejection reasons below never quote either.
 */

/** Invite codes are base64url (storage's `inviteCode`). */
const CODE = /^[A-Za-z0-9_-]{1,128}$/;

export type JoinDeepLinkResult = { ok: true; url: string } | { ok: false; reason: string };

/**
 * The app's own `/join/<code>#…` page for a `<scheme>://join/<code>#…` link, or
 * why the link was refused. Only the three grant parameters are carried over;
 * anything else in the fragment or a query is dropped.
 */
export function joinDeepLinkTarget(raw: string, appOrigin: string, scheme: string): JoinDeepLinkResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'not a URL' };
  }
  if (url.protocol !== `${scheme}:`) return { ok: false, reason: 'wrong scheme' };
  if (url.host !== 'join') return { ok: false, reason: 'not a join link' };
  const match = /^\/([^/]+)\/?$/.exec(url.pathname);
  if (!match || !CODE.test(match[1])) return { ok: false, reason: 'bad invite code' };
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const grant = hash.get('grant');
  const key = hash.get('key');
  const device = hash.get('device');
  if (!grant || !key || !device) return { ok: false, reason: 'grant missing from the link' };
  let origin: string;
  try {
    origin = new URL(appOrigin).origin;
  } catch {
    return { ok: false, reason: 'no app origin' };
  }
  if (origin === 'null' || !/^https?:$/.test(new URL(origin).protocol)) {
    return { ok: false, reason: 'no app origin' };
  }
  const fragment = new URLSearchParams({ grant, key, device }).toString();
  return { ok: true, url: `${origin}/join/${match[1]}#${fragment}` };
}

/** The first argument that is a link in this app's scheme — how Windows and Linux hand one to a second instance. */
export function deepLinkFromArgv(argv: readonly string[], scheme: string): string | null {
  return argv.find((arg) => arg.startsWith(`${scheme}://`)) ?? null;
}
