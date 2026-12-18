/**
 * Clerk is optional: without a publishable key the app runs in single-user
 * local mode (no sign-in gate, no token on the socket) — matching a bridge
 * started without CLERK_SECRET_KEY / with BRIDGE_AUTH_DISABLED=1.
 */
// Never in the desktop app's local window (lib/localShell.ts), whatever the build
// environment held: it runs with the cloud down, Clerk included. Read inline, not
// imported, so this module stays free of the store import cycle.
export const CLERK_PUBLISHABLE_KEY: string | undefined =
  import.meta.env.VITE_LINES_LOCAL_SHELL === '1' ? undefined : import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
export const CLERK_ENABLED = Boolean(CLERK_PUBLISHABLE_KEY);

/**
 * Current user's display label (name→email), set by the authed root once Clerk
 * resolves. Read synchronously so components need no Clerk hook — null in
 * local no-auth mode, where there is no owner to attribute a workflow to.
 */
let ownerName: string | null = null;
export function setOwnerName(name: string | null): void {
  ownerName = name;
}
export function getOwnerName(): string | null {
  return ownerName;
}

/** Current user's Clerk id, used to tag steps this user publishes. Null in no-auth mode. */
let ownerId: string | null = null;
export function setOwnerId(id: string | null): void {
  ownerId = id;
}

/**
 * The owner id the bridge itself stamps onto everything it stores, learned from
 * `hello`. Preferred over the Clerk id because it is the one that ends up in
 * `StepDef.ownerId`: the bridge uses `ctx.userId`, which is the literal `local`
 * with bridge auth off — and the browser's Clerk id is `''` when Clerk is
 * disabled in the web build. Stamping refs with the browser's guess is what made
 * a ref point at an owner no step was ever saved under.
 */
let bridgeOwnerId: string | null = null;
export function setBridgeOwnerId(id: string | null): void {
  bridgeOwnerId = id;
}
export function getOwnerId(): string | null {
  return bridgeOwnerId ?? ownerId;
}

/**
 * Current user's Clerk avatar, for attributing their own prompts.
 *
 * The bridge cannot supply this: it records an actor for the owner but has no
 * Clerk lookup for itself, so `name` and `imageUrl` arrive null and the client is
 * the only place that knows them. Without this, your own messages render as
 * initials while everyone else's show a picture.
 */
let ownerImageUrl: string | null = null;
export function setOwnerImageUrl(url: string | null): void {
  ownerImageUrl = url;
}
export function getOwnerImageUrl(): string | null {
  return ownerImageUrl;
}

/** The Clerk JWT template Lines signs Kubi tokens with (aud, verified email, name), for the Design pane. */
export const KUBI_TOKEN_TEMPLATE = 'kubi';

let kubiTokenProvider: (() => Promise<string | null>) | null = null;
/** Registered once signed in (main.tsx `AuthedConnect`); unset without Clerk. */
export function setKubiTokenProvider(provider: (() => Promise<string | null>) | null): void {
  kubiTokenProvider = provider;
}

/**
 * A fresh token for Kubi's Design pane (its API trades it for Kubi's own session), or why not.
 * `none`: Lines runs without a sign-in (local single-user), and the frame uses Kubi's own session.
 */
export async function mintKubiToken(): Promise<{ token: string } | { none: true } | { error: string }> {
  if (!CLERK_ENABLED || !kubiTokenProvider) return { none: true };
  try {
    const token = await kubiTokenProvider();
    return token ? { token } : { error: 'Sign in to Lines again to use Design.' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return /template/i.test(message)
      ? { error: `Lines' Clerk instance has no "${KUBI_TOKEN_TEMPLATE}" JWT template, which Design signs in to Kubi with.` }
      : { error: `Lines could not sign you in to Kubi: ${message}` };
  }
}
