# Session collaboration

## Purpose

Invite another signed-in user into one session, or onto a whole machine, so they can prompt the
same running agent — with live presence (who is watching, who is typing) and attribution (whose
prompt is whose) — without ever getting their own copy of the host's data.

This inverts the app's original single-owner assumption: a browser reached a machine only when
`hub.ownerId === userId`, and the bridge resolved every connection to its own isolated
`UserContext`. Four things had to hold for that inversion to be safe:

- **A guest reaches the host's running session, not a copy.** Transcripts and turns are
  host-local; only `SessionMeta` syncs to Postgres. A guest connection resolves to the *host's*
  `UserContext` — never mints one of their own — or the transcript they see would be empty.
- **Access is a capability set, not a boolean.** A guest runs code on the host's machine, as the
  host's OS user, on the host's Anthropic token. Every grant carries a `ShareCaps` flag set,
  defaulting to the most restrictive preset (`view`).
- **A denial is enforced by the compiler, not by review.** `MESSAGE_AUTHZ` classifies every
  `ClientMessage['type']` in an exhaustive `Record`; a message type added later without a
  classification fails to compile.
- **The host's machine admits a guest, not the relay.** Admission used to rest on the relay's
  attestation alone, so whoever controlled the relay could attest a machine-wide, full-access
  grant for anyone, against any machine it brokered — remote code execution everywhere. The
  host's bridge now mints every grant itself and admits a guest only on one, over a channel
  encrypted end to end against the machine key in the invite link; the relay can narrow a grant,
  never give one (see Host-issued guest grants).

Four share presets cover the UI (`view`, `prompt`, `collaborator`, `full`); the capability flags exist
underneath so a finer grant can ship later with no migration. Invites work by email (claimable
only by that address's *verified* Clerk email, so it works before the invitee even has an
account) or by a single-use link. Either way the link carries the machine's grant in its fragment,
so creating an invite needs that machine online. No email is sent: an email invite reaches the
invitee only when they sign in and the pairing screen finds it, or when the owner passes the link
on themselves — and since the grant travels only in the link, the invitee needs the link itself
to get in.
Delivery is proposed, not built — see
[invite-email-delivery](../../proposals/invite-email-delivery.md).

## Entry points

- Share button in the session header (`web/src/components/SessionView.tsx`) — owner only, hosted
  builds only (`SHARING_ENABLED`), opens `ShareModal` in session scope
- Share action on a machine row in Settings → Machines (`web/src/components/DevicesSection.tsx`)
  — owner-only (hidden on a `shared: true` row), opens the same `ShareModal` with no `session`
  prop, so it starts in machine scope. The reachable-from-two-places design is deliberate: the
  session-header button is easy to miss for someone who wants to hand over a whole machine rather
  than one conversation.
- `web/src/components/ShareModal.tsx` — presets, invite by email/link, member list, revoke; scope
  toggle only renders when a `session` was passed in. Asks the machine to mint a grant before it
  creates the invite, and tells the machine about every preset change and revoke
- `web/src/components/JoinPage.tsx` — `/join/:code`, the redeem flow including sign-up; takes the
  machine's grant out of the link's fragment
- The pairing screen's "You've been invited" card (`web/src/components/ConnectMachine.tsx`) —
  discovers a pending invite by the caller's verified email, for someone who signs in without
  the link; it can claim the invite, but the machine admits them only if this tab opened the
  link first
- `web/src/components/IncomingInvites.tsx` — the invite popup, mounted once in the signed-in app
  shell (inside the device gate). Polls `GET /v1/shares/pending` on mount, on focus and every
  minute; shows one invite at a time with Accept and Not now. Dismissals are kept in localStorage
  and pruned to the invites still pending
- `web/src/components/JoinWithLink.tsx` — paste an invite link. Used by Settings → Machines'
  "Join with invite link" panel, the switcher's "Join a shared machine…" item, and the pairing
  screen. A pasted link is the only grant route from an installed PWA and from a machine the
  user is already connected to
- The desktop app's `lines://join/…` link opens `/join/:code` in the app window (see
  [desktop-app](desktop-app.md)); `JoinPage` offers "Open in the desktop app" in a browser tab
  that holds the grant
- `mintGuestGrant` / `updateGuestGrant` / `revokeGuestGrant` — owner-only client messages, handled
  in `server/src/index.ts`
- `{ type: 'guestGrant', tokens }` — a guest channel's first sealed frame, consumed by the channel
  gate (`server/src/e2eeChannel.ts`) before anything reaches `handleConnection`
- `POST /v1/shares/invite`, `GET /v1/shares`, `GET /v1/shares/pending`,
  `GET /v1/shares/invite/:code`, `POST /v1/shares/claim`, `PATCH`/`DELETE /v1/shares/:kind/:id`,
  `GET /v1/contacts`, `DELETE /v1/contacts/:email`, `DELETE /v1/contacts`
  (`storage/src/index.ts`)
- Settings → Collaborators (`web/src/components/CollaboratorsSection.tsx`) — the address book
  behind the share modal's email field: list, forget one, clear all
- `POST /v1/devices/authorize` — the relay's grant oracle, shared-secret gated, called only by
  the relay
- Every `ClientMessage` a guest can send — gated by `MESSAGE_AUTHZ` before any handler runs
  (`server/src/index.ts` `handleMessage`)
- `{ type: 'presence', sessionId, viewing, focused }` — sent by `web/src/lib/presence.ts`'s
  `usePresence` hook (debounced, plus a heartbeat)

## Files

- `server/src/guestGrants.ts` — the grants this machine minted (`~/.lines-app/guest-grants.json`,
  `0600`, token hashes only): mint, redeem, update, revoke, reconcile, `combineGrants`,
  `guestAccessFor`
- `server/src/pushNotifier.ts` — a guest's Web Push rows (`push-guest-subscriptions.json`), scoped
  to the reach their socket was admitted with and dropped with their grant; see
  [web-push-notifications](web-push-notifications.md)
- `server/src/e2eeChannel.ts` — the guest path of `SecureChannel`: handshake with any client
  key, then `admitGuest` on the first sealed frame (the owner path belongs to
  [end-to-end-encryption](end-to-end-encryption.md))
- `server/src/guestWorkflows.ts` — `guestLibrary` (which workflows a guest's `hello` carries),
  `clampPermissionMode`, `prepareInlineWorkflow` (validates a guest's own workflow before it runs),
  `permissionAnswerFor`, `guestCwdAllowed`
- `shared/types.ts` — `ShareCaps`, `NO_SHARE_CAPS`, `SharePreset`, `ShareScope`,
  `SHARE_PRESETS`/`capsForPreset`/`parseShareCaps`/`presetOfCaps`, `ShareProfile`, `Actor`,
  `SocketAccess`/`OWNER_ACCESS`, `MessageAuthz`/`MESSAGE_AUTHZ`/`authorizeMessage`,
  `PresenceViewer`, the `hello.access` block, `SessionMeta.turnActor`, `QueuedPrompt.actor`,
  `QueuedPrompt.editedAt`/`editedBy`, `PermissionRequestData.resolvedActor`, the `presence`
  client/server messages, `ClientMessage.interjectQueued`, `InterjectData`; the `guestGrant`,
  `mintGuestGrant`/`updateGuestGrant`/`revokeGuestGrant` client messages and the
  `guestGrantMinted` answer; `APP_PROTOCOL_VERSION` 6
- `storage/prisma/schema.prisma` — `DeviceMember`, `SessionShare`, `ShareInvite`, `UserProfile`,
  `ShareContact` (the collaborator address book), `Device.online`; `grantId` on the first three
  (migration `20261006020000_share_grant_ids`)
- `storage/src/shares.ts` — `authorizeDevice` (the relay's oracle body), `profileOf`,
  `revokeGrantsForDevice`, `revokeGrantsForGrantee`, `capsJson`, `normalizeEmail`,
  `recordShareContact`, `forgetShareContact`
- `storage/src/presence.ts` — `presenceOf` (the `Device.online` freshness gate)
- `storage/src/index.ts` — the `/v1/shares/*` and `/v1/devices/authorize`/`presence` routes;
  `cacheProfile`/`verifiedEmails` (Clerk lookups); the unpair/revoke grant cascade; the
  `/v1/contacts` routes and the contact upsert on invite-mint and on claim; the invite's
  `grantId`, copied onto the grant row on claim, and `GET /v1/shares`'s `grantTracking`
- `relay/src/authorize.ts` — `authorizeClient` (a grant, `null`, or `'unreachable'`) and
  `reauthorizeGuests` (the sweep), both testable without a socket
- `relay/src/index.ts` — `handleClient`'s owner-fast-path/guest-grant branch,
  `COLLAB_MIN_PROTOCOL`, the single-flight `GUEST_REAUTH_MS` sweep, `reportPresence`
- `relay/src/mux.ts` — `Channel.grant`, `openChannel`'s grant param (and its stripping of a
  guest's token), `guestChannels`, `dropChannel`, the guest `auth`-frame drop in `fromClient`
- `relay/src/protocol.ts` — `AttestedGrant` on the `open` frame
- `server/src/relayClient.ts` — the bridge-side `AttestedGrant`/`AttestedIdentity` duplicate
  (deliberately not shared with `relay/`)
- `server/src/index.ts` — `handleConnection`'s guest-vs-owner resolution, `buildHello`, the
  `handleMessage` authz gate, `conns` (carries `access`+`connId`, and a guest's `grantIds`), the
  `presence` case; the `mintGuestGrant`/`updateGuestGrant`/`revokeGuestGrant` cases,
  `closeGuestSockets`, the `reconcileGrants` interval
- `server/src/sync.ts` — `liveGrants`, the grant ids and live memberships storage still lists for this device
- `server/src/userContext.ts` — `sockets: Map<BrowserLink, SocketAccess>`, `sessionIdOf`,
  `mayReceive` (the scoped broadcast fan-out), `PresenceTracker`
- `server/src/presence.ts` — `PresenceTracker`
- `server/src/userRegistry.ts` — `UserRegistry.peek` (never mints a context)
- `server/src/workspacePaths.ts` — `workspaceRoots`/`resolveWorkspacePath` clamped to a guest's
  granted session cwds; the `~/.claude/plans` auto-approve exception narrowed to owner-only
- `server/src/fileRoutes.ts` — every route takes `access` (a guest's `file`/`media` reads stay clamped
  to their session cwds; only the owner reaches other paths); `syncLog` is owner-only; an
  attachment is served only from a session in the connection's reach
- `server/src/sessions.ts` — `userPrompt`/`prompt` take an `actor`; `QueuedPrompt.actor`;
  `resolvePermission`/`logResolution` take an actor for `resolvedActor`; `editQueued` (rewrite a
  queued prompt in place — author or owner only, never clears `queuePaused`); `interjectQueued`
  (release one queued item into the running turn); `userPrompt` steers a send into the running
  turn by default and queues only on request (`queue: true`) or when it cannot steer safely — see
  [turn-interjection](turn-interjection.md)
- `server/src/workflows.ts` — `startIfPending`/`iterateIfWaiting`/`runStep`/`runStepSafely` take
  an actor (a workflow-attached session intercepts a prompt *before* `userPrompt` ever runs)
- `web/src/lib/shares.ts` — the HTTP client for every `/v1/shares/*` route, `PRESET_COPY`,
  `ShareContact`, `listContacts`/`forgetContact`/`clearContacts` (the `/v1/contacts` routes),
  `leaveShare` (a guest giving up a machine shared with them); `joinUrlWithGrant`,
  `rememberInviteGrant`/`takeInviteGrant` (invite code → grant id, so cancelling an invite can end
  its grant)
- `web/src/lib/e2ee.ts` — the guest half of an invite link: `takeJoinGrantFromUrl`,
  `pendingJoinGrantDevice`, `peekJoinGrant`, `adoptJoinGrant`, `guestGrantTokens`
- `web/src/lib/join.ts` — `acceptInvite(code)` and `joinFromLink(grant)`: the one sequence every
  entry point uses (claim, bind the stashed grant to the machine, remember and switch, refresh)
- `web/src/lib/joinLink.ts` — pure link handling: `parseJoinLinkAt` (https, bare `/join` paths,
  `lines://`), `desktopJoinUrl`, and the popup's invite dedup and dismissal pruning
- `web/src/ws.ts` — `mintGuestGrant` (request and point-to-point answer), the grant sent as the
  first sealed frame after `e2eeConfirm`, `MachineLink.guest` (no auth relay on a guest link)
- `web/src/lib/plaintextFrames.ts` — drops a plaintext app frame on a pinned link, which a guest
  link is (see [end-to-end-encryption](end-to-end-encryption.md))
- `web/src/lib/can.ts` — `useCan`, `useIsGuest`, `useIsGuestOnSession`, `useInScope`,
  `useClaudeLoginNeeded`, `useCanBrowseFolders` (guest UI narrowing, all reading the same `access`
  the bridge enforces;
  `useCanBrowseFolders` also folds in `useIsLocalMachine` and the desktop shell's own-window case —
  see [hosted-machine-access](hosted-machine-access.md) and [desktop-app](desktop-app.md))
- `web/src/lib/identityRule.ts` — `resolveIdentity` (pure), `personMeta`, the person palette
- `web/src/lib/identity.ts` — `useIdentityResolver` (binds the pure rule to the store + Clerk)
- `web/src/lib/presence.ts` — `usePresence`, `usePeers`
- `web/src/components/PresenceStack.tsx`, `PromptAuthor.tsx` — the avatar surfaces
- `web/src/components/QueuedMessages.tsx` — per-item author, the "waiting for X" badge in the card header, the edit
  affordance (`QueuedEditor`, a `MentionInput` mount) and its "edited" badge
- `web/src/components/PermissionPrompt.tsx` — the resolved-card "approved by X" badge; no
  "Always allow" or "Allow as read" for a guest (`useIsGuestOnSession`)
- `web/src/components/CollaboratorsSection.tsx` — Settings pane over the same
  `/v1/contacts` client; list, forget one, clear all
- `web/src/components/DevicesSection.tsx` — the Share action on an owned machine row, second
  `ShareModal` entry point (machine scope, no `session` prop); the Leave action on a `shared: true`
  row, the one destructive action a guest can take on someone else's machine

## Symbols

- `ShareCaps` — the flag set: `prompt`, `promptNeedsApproval`, `readFiles`, `interrupt`,
  `approvePermissions`, `manageWorkflow`, `setModel`, `setPermissionMode`, `manageSessions`
  (archive/unarchive/complete), `deleteSessions`, `createSessions` (machine scope only). Only the
  `full` preset grants `setPermissionMode`, `manageSessions` and `deleteSessions`
- `parseShareCaps(value)` — reads a stored JSON blob back into `ShareCaps`, **failing closed**:
  anything missing, malformed, or not literally `true` is denied. The load-bearing case is a
  capability added after a grant was written — an old row must not silently acquire it
- `MESSAGE_AUTHZ: Record<ClientMessage['type'], MessageAuthz>` — every message classified as
  `owner`, `connection` (heartbeat/token relay, any connection may send it), `cap` (any grant
  holding it), `session` (session-scoped, `cap: null` means any grant including View only), or
  `machine` (machine-scope grants only)
- `authorizeMessage(msg, access)` — the one gate `handleMessage` consults before its switch; a
  denial names the missing capability rather than a bare "unauthorized"
- `SessionManager.editQueued(sessionId, queuedId, patch, editor)` — rewrites a queued prompt's
  text/mentions/draft/attachments in place; refuses an item that is not the editor's own unless
  they are the machine owner, and never touches `queuePaused` or the item's queue position
- `authorizeDevice(prisma, deviceId, userId)` — owner (fast, no share tables) → machine member →
  session shares (several intersect to the *narrowest*, never the union); a stale grant (the
  device was unpaired and re-claimed) is refused
- `normalizeEmail(value)` — trim + lowercase, shared by `ShareInvite.inviteeEmail` and
  `ShareContact.email` so the two can never disagree about what "the same address" means;
  blank normalizes to `null`, never `''`
- `recordShareContact(prisma, ownerId, email, userId?)` — upserts the address book row on invite
  mint and on claim; never fatal (catches and warns, like `cacheProfile`), and only ever fills
  `userId` in, never clears a name a prior claim earned
- `forgetShareContact(prisma, ownerId, email)` — hard delete, scoped by `ownerId`, so two
  accounts holding the same address never affect each other's list
- `revokeGrantsForGrantee(prisma, deviceId, userId, at?)` — tombstones the `DeviceMember`/
  `SessionShare` rows *one grantee* holds on a device; `userId` is in every where clause, unlike
  `revokeGrantsForDevice`, so the widest thing it can ever touch is the caller's own access. Never
  touches the `Device` row or an unclaimed invite (those are the owner's to withdraw)
- `leaveShare(deviceId)` (`web/src/lib/shares.ts`) — the client call behind `revokeGrantsForGrantee`,
  via `DELETE /v1/shares/self/:id`
- `authorizeClient` (relay) → `ClientAuthorization`: a grant; `null`, storage's no or an answer
  that grants nothing (no `allowed: true`, an owner-shaped answer for a non-owner, a session grant
  with no sessions); or `'unreachable'`, no answer at all (network error, timeout, any non-200, an
  unreadable body). The gate refuses on both of the last two — deliberately stricter than the
  device `verifyDevice`, because an initial grant has no link to protect — and the sweep keeps
  them apart
- `reauthorizeGuests(hubs, authorize)` (relay) — re-asks for every live guest channel and closes
  one whose grant is gone or changed; `'unreachable'` leaves a channel exactly as it is
- `PresenceTracker` — keyed by connection, not user, so two tabs of one person are two viewers;
  never touches `SessionMeta`
- `resolveIdentity(ctx, userId, profile)` — pure attribution rule: resolves what "no actor"
  means first (the session's host — them, or you), then the record's own attested profile, then
  the host's cached profile, then a presence-learned one, then Clerk for yourself, then a stable
  shortened id. Never blank, never keyed on the name (so two unnamed people can't collapse to
  one colour)
- `Actor` — `{ userId, name, imageUrl }`, taken from the connection's attested identity, never a
  message body
- `GuestGrantRecord` — `{ id, tokenHash, hostUserId, scope, sessionIds?, caps, guestUserId,
  createdAt, claimBy }`: `caps` is the ceiling the owner minted it with (or last moved it to),
  `guestUserId` is null until the first redeem binds it
- `mintGuestGrant(input)` → `{ id, token }` — a 256-bit random token, returned once; only its
  sha256 is stored
- `redeemGuestGrant(token, guestUserId)` — the grant a token redeems for this caller, binding an
  unbound one to them; a grant bound to someone else redeems nothing
- `updateGuestGrants` / `revokeGuestGrants(hostUserId, match)` — move the ceiling of, or end, the
  host's grants matching a `GrantMatch` (`grantId`, `guestUserId`, `sessionId`: `null` = the
  machine grant); a match naming neither a grant nor a guest matches nothing. Both return what
  changed, so the sockets admitted on it can be closed
- `reconcileGuestGrants(hostUserId, live)` — drops the host's grants storage no longer lists,
  sparing any younger than `GRANT_RECONCILE_GRACE_MS` (10 minutes) and any bound grant whose guest
  still holds a live share of matching scope; only ever removes
- `combineGrants(grants)` — what several grants for one guest add up to: the widest
- `guestAccessFor(grant, attested)` — the grant intersected with the relay's attestation, or null
  when nothing is left
- `GRANT_CLAIM_TTL_MS` — 7 days, an unredeemed grant's lifetime (the invite's own); a redeemed one
  lasts until revoked
- `closeGuestSockets(ctx, grantIds, reason)` (`server/src/index.ts`) — closes `1008` every guest
  socket admitted on any of those grants, and drops their guest push rows (`dropGuestGrants`)
- `PushNotifier.registerGuest` / `dropGuestGrants` / `guestMayPush` (`server/src/pushNotifier.ts`) —
  a guest's Web Push row, pushed only for sessions inside its reach
- `StorageSyncClient.liveGrants(deviceId)` — the grant ids behind this device's live shares and
  invites, plus the guests holding a live machine or session share, or null for "cannot say" (no token, an error, or a storage server without
  `grantTracking`)
- `takeJoinGrantFromUrl(code)` / `parseJoinLink(input)` / `stashJoinGrant(grant)` /
  `pendingJoinGrantDevice()` / `adoptJoinGrant(deviceId, code?)` / `guestGrantTokens(deviceId)`
  (`web/src/lib/e2ee.ts`) — stash the link's grant (from the URL or pasted), name its machine,
  bind it once the claim names the same machine, and read the tokens a link presents
- `mintGuestGrant(deviceId, share)` (`web/src/ws.ts`) — asks one of the user's machines for a
  grant, dialling it and waiting up to 10s for its `hello` if it is not connected; 15s for the
  answer
- `joinUrlWithGrant(code, deviceId, grant)` — `/join/<code>#grant=…&key=…&device=…`
- `permissionAnswerFor(access, msg)` — the `alwaysAllow`/`allowAsRead` extras a permission answer
  may carry: the owner's only
- `guestCwdAllowed(ctx, access, cwd)` — whether a guest may start a session in `cwd`: inside one
  of the host's open project roots, symlinks resolved; the owner anywhere

## Data flow

### Minting and claiming a grant

`POST /v1/shares/invite` verifies the caller owns the device (and, for a session share, the
session) before minting a code. `POST /v1/shares/claim` is a compare-and-set on
`claimedBy: null` in the same transaction that writes the `DeviceMember`/`SessionShare` row, so a
replayed code 409s rather than minting a second grant. An email-bound invite is checked against
the claimer's *verified* Clerk emails — unverified never matches, or anyone could add the
invitee's address to their own account and claim in their place. The invite also stores the
machine's `grantId` when the client sends one (shape-checked, an opaque id, never the token), and
the claim copies it onto the `DeviceMember`/`SessionShare` row; re-claiming a revoked grant points
the row at the newer grant, the one the guest now holds a token for.

### Host-issued guest grants

Storage's grant decides whether the relay lets a guest through; it no longer decides whether the
host's machine lets them in. That takes the machine's own grant, which it mints, keeps and redeems
itself, so a relay that merely *says* someone is a guest gets nowhere.

1. **Minting.** `ShareModal` asks the machine first — `mintGuestGrant(deviceId, { scope,
   sessionId?, preset })` over the owner's own encrypted link (`web/src/ws.ts`; a machine that is
   not connected is dialled and given 10s to say `hello`). The bridge's handler is owner-only in
   `MESSAGE_AUTHZ` and refuses when the bridge has no relay identity (nobody else could ever reach
   it), when the socket's context is the single-tenant `'local'` one (the relay names a host by
   account), on a malformed preset or scope, and for a session that is not on this machine.
   Otherwise it records `capsForPreset(preset, scope)` as the grant's ceiling and answers
   `guestGrantMinted { grantId, token, bridgeKey }` to that socket alone — point to point, like
   `fileResponse`, so the token never goes near the store.
2. **The invite.** Only then does `createInvite` run, carrying `grantId`. If it fails, the modal
   sends `revokeGuestGrant { grantId }` rather than leave a redeemable grant nobody was handed. The
   link is `joinUrlWithGrant`: `/join/<code>#grant=<token>&key=<machine key>&device=<deviceId>`.
   A fragment never reaches a server, so storage (which holds the invite) and the relay (which
   carries the channel) see none of it. The modal remembers code → grant id
   (`rememberInviteGrant`) so cancelling the invite from this browser ends the grant too.
3. **Joining.** `JoinPage` stashes the fragment in sessionStorage beside the code
   (`takeJoinGrantFromUrl`) and strips it from the address bar at once, since the sign-in round
   trip drops it. Once `claimInvite` names the machine, `adoptJoinGrant(deviceId, code)` takes it
   up — only for the machine the link itself named (the claim and the device list are storage's
   word, so they must agree with the link), only for that invite's code, and never over a
   *different* key already pinned for that machine: a link is no way to repoint the key of a
   machine this browser already talks to, its own least of all. Adopting appends the token to that
   device's list (`lines.guestGrants`; several per device, since a host may share two sessions
   with one person) and pins the key exactly as an enrollment would. An invite this account
   already claimed — from another browser, or before site data was cleared — fails the claim;
   `JoinPage` then adopts the grant anyway when the device list shows that machine as shared with
   them. The pairing screen's invitation card adopts after its own claim, which works only if this
   tab opened the link first. A link that cannot be opened (an installed PWA) can be pasted
   instead, into the guest gate or the pairing screen; it takes the same path from there.
4. **Connecting.** A link holding tokens is a guest link from the moment it opens (and, once
   `hello` arrives, a link whose `hello` carries `access`), and a guest link never relays the
   user's Clerk token. The browser runs the ordinary handshake against the pinned machine key; the
   bridge accepts any client key on a channel the relay labelled a guest's, since the guest checks
   *its* key against the link, which is what keeps the relay out of the middle. Right after
   `e2eeConfirm` — the moment there is a session to seal with, so nothing written in between can
   overtake it — the browser sends `{type:'guestGrant', tokens}` as its first sealed frame. The
   channel gate redeems each token (at most 32) for the user the relay names. One that no longer
   redeems is skipped; with none left, grants for two hosts, or any other first frame, the channel
   is refused before the bridge sees it. So is a plaintext frame, a second handshake, or an
   enrollment attempt on a guest channel.
5. **Admitting.** `handleConnection` refuses (`1008`) a guest channel with no grants, or with
   grants for a different host than the relay's attestation names. The host's context is the
   grant's `hostUserId`, and the guest's access is `guestAccessFor(combineGrants(grants),
   attestation)`: everything the grants allow, narrowed by what the relay says storage holds
   today. Nothing left is `1008` too. The connection remembers its `grantIds`.
6. **Changing and ending.** A preset change in `ShareModal` updates storage and sends
   `updateGuestGrant`: narrowing already applies through the relay's attestation, but a *wider*
   preset stops at the minted ceiling until the machine moves it. A revoke sends
   `revokeGuestGrant` first, whatever storage then answers, since the machine is the side that
   admits the guest and it ends the grant at once. Either way `closeGuestSockets` closes every
   socket admitted on a moved or ended grant; a moved one comes straight back under the new
   ceiling. When the machine's link is down the modal says so — storage has the change, the
   machine not yet.
7. **Reconciling.** Every 60s (`GRANT_RECONCILE_MS`) a relaying bridge asks storage, for each
   account context holding a token, which grant ids still back a live share or invite on this
   device (`liveGrants`, from `GET /v1/shares`), drops the rest (`reconcileGuestGrants`) and
   closes their sockets. A bound grant stays while its guest still holds a live share of matching
   scope, because a re-claim moves storage's single grant id to the new grant while the guest's
   browser still holds the old token. That catches a share revoked from a phone while this machine slept, and
   an invite cancelled from another browser. It only ever removes. A storage server that does not
   say `grantTracking: true`, or any error, means "cannot say" and touches nothing, and a grant
   younger than 10 minutes is spared, because the browser mints it before the invite exists in
   storage.

### Leaving a shared machine

Every `/v1/shares/*` revocation route is owner-scoped by construction — a grantee can revoke
nothing, since the owner is the one paying with their machine's access. `DELETE
/v1/shares/:kind/:id` gains one exception rather than a new route: a `kind === 'self'` branch,
where `id` is the deviceId and the grantee is always `userIdOf(req)`, never a request parameter. A
dedicated `/v1/shares/self/:id` path was rejected — it would collide with this route's `:kind`
param and depend on registration order — so the branch lives inside the existing handler instead.
It calls `revokeGrantsForGrantee`, tombstones (never deletes, matching every other revocation
here), answers `200` when anything matched and `404` otherwise (the same opaque-failure shape as
every other grant route), and never touches the `Device` row — this removes a grant, not a
machine, so the owner can share it again.

On the client, `DevicesSection`'s Leave action mirrors its Revoke action's shape: `leaveShare(id)`,
then `disconnectMachine(id)` (the link to a shared machine is held open in the background and
would otherwise keep retrying a grant that no longer exists), then `forgetDeviceId()` if the
machine being left was the active one, then a list reload. With the row gone and the remembered id
cleared, `DeviceGate` re-derives `chosen` and falls back to `ChooseMachine`.

### The collaborator address book

Recorded at the two moments an owner learns a real address, and nowhere else — the book is not
derived from `listShares()`, because a claimed-then-revoked grant or an expired unclaimed invite
must still be offered back. `POST /v1/shares/invite` upserts a `ShareContact` when `inviteeEmail`
is set (a link-only invite records nothing yet — there is no address until someone claims it).
`POST /v1/shares/claim` upserts one on the invite's *owner*, keyed by `invite.inviteeEmail` when
present, otherwise the claimer's primary email just cached into `UserProfile` — this is what lets
a link invite still populate the book, and the only path that has a `userId` to attach. Both
writes are non-fatal, matching `cacheProfile`: a lagging migration or a slow write must not fail
an otherwise-valid invite or claim. `ShareModal` reads `GET /v1/contacts` alongside `GET
/v1/shares` and fails that half soft — a contacts fetch that errors leaves the suggestion list
empty rather than blanking the grant list.

### The relay gate

`handleClient`'s owner path (`hub.ownerId === userId`) is byte-for-byte unchanged and never
consults storage. Anyone else calls `authorizeClient`, which POSTs
`{ deviceId, userId }` to `/v1/devices/authorize` and gets back `{ allowed, ownerId, scope, caps,
sessionIds?, profile, viewer }` — `profile` is the host's identity for the guest's UI, `viewer` is
the *caller's own* identity, resolved server-side so presence/attribution can't be spoofed. A
`null` answer and an `'unreachable'` one are both refused (logged `not-owner-no-grant` and
`storage-unreachable`): a new connection has nothing to protect yet, so an outage blocking it is
the correct trade. A grant additionally requires the bridge to speak `COLLAB_MIN_PROTOCOL`, now
6 (`RELAY_COLLAB_MIN_PROTOCOL`): a bridge older than 2 silently drops the unknown `grant` field and
would serve the guest as the owner, and one older than 6 admits a guest on the relay's word alone,
so the version check runs before the grant lookup. An older bridge keeps serving its owner; only
sharing waits for the update. That check (`DeviceHub.guestNeedsNewerBridge`) applies only while a
bridge is attached — with none, there is nothing to be too old, and refusing a guest for it would
be indistinguishable from a revoked grant instead of the offline state `openChannel` already
sends. The grant rides the `open` frame's optional fields, which is what lets this ship without a
`RELAY_PROTOCOL_VERSION` bump; the `open` frame's `token` is `null` on a guest channel, and a
guest's in-channel `auth` refresh is dropped (see
[hosted-machine-access](hosted-machine-access.md#clerk-tokens-on-the-bridge)).

`reauthorizeGuests` re-checks every live guest channel on `GUEST_REAUTH_MS` (60s) and closes one
whose grant narrowed or vanished — but only on an answer. `'unreachable'` leaves the channel
exactly as it is, the same asymmetry the device re-verify applies: a revoke landing late is
recoverable, a mass disconnect during a storage blip is not. One sweep runs at a time, since a
hanging storage costs a timeout per guest and overlapping runs would pile onto the service that is
struggling. Owner channels keep the existing 300s device re-verify.

A guest channel is dropped, not replayed, when its device's bridge re-attaches
(`DeviceHub.attachAgent`). The new bridge's `hello` — and with it its app protocol — has not
arrived yet at replay time, so a bridge too old to understand `grant` would silently serve the
guest as the owner, exactly what the version check above exists to prevent. Closing the guest's
socket makes its browser reconnect and re-run the whole `/client` gate once the new bridge's
protocol is known. Owner channels are unaffected — they carry no grant to lose.

### The bridge resolves a guest to the host's context

`handleConnection` takes the host from the grant this machine minted — the relay's
`grant.hostUserId` must agree with it, and can no longer pick a context on its own — and calls
`registry.get(hostUserId)`, never `registry.get(guestUserId)`. A guest connection never sets
`ctx.clerkToken` and never calls `syncNow()`, or the host's sessions would sync into the guest's
account. Its token no longer reaches the bridge in the first place (the relay strips it and a
guest link relays none), and `setClerkToken` would refuse one whose subject is not the host anyway.
The relay's `onToken` handler still uses `registry.peek()` (never mints) instead of
`registry.get()`, so a push for anyone without a context here creates nothing.

`buildHello` gives a guest their sessions (scope-filtered), the machine's health, and
`access: { scope, caps, sessionIds?, ownerProfile, deviceId }` — and nothing account-wide:
`recipes`, `auth`, `settings`, `guardAllowlist` are all empty/omitted for a guest, and so
are `workflows`/`steps` except as described below. `usage`/`openaiUsage` are the one account-side
exception at machine scope, and only as the plan windows (see below). `projects`/`projectKeys` are the one exception, and only at machine
scope: a machine share lends the whole machine, and sessions are created inside its projects, so
that scope gets the host's real list, live (see below). A machine-scope guest who may create
sessions likewise gets the host's workflow library read-only (`guestLibrary`), in `hello` and in
later `workflows`/`sharedWorkflows` broadcasts, so they can start a session with one; any other
guest gets only the workflows (and the step versions those pin) attached to sessions they can see,
so the stepper renders. Step-library broadcasts stay owner-only. A session share has no folder of its own
and still gets none; the client derives its tabs from the shared sessions' own `cwd` instead (see
[multi-machine-client](multi-machine-client.md)).

Unpublished [film workflows](video-studio.md#account-visibility) and their runs
stay out of guest libraries and session lists. If the owner selects one in a
blank session, the bridge removes that session from guest clients. The owner's
session stays intact. The same restriction applies to transcript access,
session search, attachments and notifications.

### The authz gate and scoped broadcast

`handleMessage` builds one `Actor` per connection (present for the owner too, not only guests —
see Attribution below) and calls `authorizeMessage(msg, access)` before its switch. A denial
replies `{type:'error', sessionId, message}` on the originating socket and logs one
`[share] denied …` line.

Three guest checks sit inside handlers, because one table row cannot carry them. `createSession`
refuses, before anything is created, a `cwd` outside the host's open project roots
(`guestCwdAllowed`, symlinks resolved on both sides — otherwise `/` or the host's home would do
just as well) and any new work tree (cutting one runs git and writes a checkout on the host's
disk, which is the owner's call). `permissionResponse` keeps a guest's click to the one-off
answer: `permissionAnswerFor` drops `alwaysAllow` and `allowAsRead`, which write the host's
allowlist rather than answer the card, and the card hides both buttons from a guest.

`UserContext.sockets` is `Map<BrowserLink, SocketAccess>`, not a `Set`. `broadcast` derives
`sessionIdOf(msg)` and calls `mayReceive(msg, sessionId, access)` per socket: a session-bearing
message reaches only sockets whose scope covers it; an account-wide message (no session id)
reaches the owner only, except `workerStatus`/`storageStatus` — a guest whose turns are about to
fail needs to know why, and neither carries anything private — and, at machine scope only,
`projects`/`projectKeys`, so opening or closing a project reaches a machine guest live rather than
waiting for their next `hello`. The same scope also gets the host's plan usage windows, cut down to
`guestUsage` (no credits or reset credits), in `hello` and in later `usage`/`openaiUsage` broadcasts.

### Presence

`usePresence` sends `{type:'presence', sessionId, viewing, focused}` on a 250ms settle plus a
25s heartbeat, and an explicit `viewing: false` on unmount. `PresenceTracker.signal` is keyed by
connection id; moving to another session removes the connection from the old one in the same
call, so switching sessions leaves no ghost viewer behind. The broadcast (`{type:'presence',
sessionId, viewers}`) is session-bearing, so the existing scoped fan-out delivers it to exactly
that session's viewers — no new routing needed.

### Attribution

An `Actor` is built for *every* connection, owner included — the earlier design (actor only for
guests, "no actor" inferred as "the host") let the same message render as two different people
depending on who read it. `Actor.name`/`imageUrl` are null for the owner (the bridge has no Clerk
lookup for its own owner); the client fills those in from its own Clerk session.

The actor threads through `SessionManager.prompt`/`userPrompt` into the persisted `'user'`
transcript event and `SessionMeta.turnActor`. A workflow-attached session intercepts a prompt at
`startIfPending`/`iterateIfWaiting` *before* `userPrompt` ever runs — since most sessions run a
workflow, both had to take the actor too, or almost no prompt would ever be attributed. A
released queued prompt (`QueuedPrompt.actor`) credits the person who wrote it, not the owner who
released it.

A queued-but-unsent prompt can be edited in place before it flushes — the author may fix their own,
and the owner may edit anything in their queue (the review case: a guest's `promptNeedsApproval`
prompt, before it runs on the owner's machine as them). An edit by someone other than the author
stamps `QueuedPrompt.editedAt`/`editedBy` rather than passing silently, and the item still flushes
attributed to the original author, never the editor. `editQueued` is authorized at the `prompt`
cap, not the `interrupt` cap `cancelQueued` uses — rewriting your own not-yet-sent prompt is the
same authority as writing it, and a `prompt`-preset guest (the one whose prompts land paused) has
`prompt` but not `interrupt`. Editing never clears `queuePaused`: only an explicit send resumes a
paused queue, so an owner's edit of a pending prompt must not double as approving it.

This is a structurally different operation from [session-rewind](session-rewind.md)'s Edit
action, despite both landing text back in the composer: `editQueued` rewrites a prompt that has
not sent yet and is authorized at `prompt`; rewind's Edit discards an *already-sent* prompt
(and every reply and prompt after it) and is authorized at `interrupt`, the same cap as
`compactContext`. Neither generalizes to the other.

On the client, `resolveIdentity` is the single source every surface (presence avatars, prompt
bubbles, the queued-message list, the resolved-permission badge, the sidebar's turn-actor chip)
resolves a person through — so they can never disagree about who somebody is.

## Dependencies

- Clerk, for verified emails (invite binding) and each user's own name/avatar/id
- [hosted-machine-access](hosted-machine-access.md) — the device-verify/pairing machinery this
  extends; the relay's owner fast path is unchanged by this feature
- [multi-machine-client](multi-machine-client.md) — holding a shared machine's link alongside
  your own, and the session-row/composer differentiation for a remote session
- `web/src/lib/agents.ts` — `personMeta`'s palette is deliberately disjoint from `agentMeta`'s
  (asserted by a test reading both files as source)

## Tests

- `storage/src/shares.test.ts` — capability parsing (fail-closed), preset round-trips,
  `normalizeEmail`, and (opt-in on `STORAGE_TEST_DATABASE_URL`) the full grant matrix:
  owner/member/session-share/revoked/stale grant, intersection over union for overlapping
  session shares, unpair cascading to every grant, `revokeGrantsForGrantee` (a guest leaving ends
  only their own access — `authorizeDevice` then denies them, the owner's other guests stay
  allowed, the `Device` row survives, and a non-grantee's leave matches nothing), and the address
  book: mint/claim recording a contact, a repeat mint touching one row instead of duplicating, a
  revoked grant leaving the contact behind, a claim's `userId` surviving a later email-only mint,
  and `forgetShareContact` scoped by owner
- `storage/src/devices.presence.test.ts` — `presenceOf`'s freshness gate (the relay-crash case);
  the `/v1/devices/presence` route (opt-in)
- `relay/src/clientAuthorize.test.ts` — `authorizeClient`: every shape of non-answer (an outage, a
  401 from a wrong relay secret, a storage that never answers, a non-JSON body) is
  `'unreachable'`, never a grant; the `/client` socket gate with a junk/absent token; the sweep: an
  outage, or a lookup that throws, leaves every guest connected, storage's no closes the channel,
  a narrowed grant closes it and an unchanged one is left alone
- `server/src/guestGrants.test.ts` — only the token's hash is stored; the first account to redeem
  owns the grant and a forwarded link stops there; a token nobody minted redeems nothing; an
  unredeemed link expires with its invite, a redeemed one does not; revoking ends exactly the
  matching grants of that host, a match naming nobody revokes nothing, an unredeemed grant is
  revoked by id; a preset change moves the ceiling; `guestAccessFor` (a relay attesting a
  machine-wide full grant still gets only the view-only session minted, a narrowed share narrows,
  approval holds when either side asks, sessions named by one side only are unreachable, an
  owner-shaped attestation is no access); `combineGrants`; reconciliation drops a grant storage no
  longer lists once past the grace period, spares a fresh one, and never touches another host's
- `server/src/e2eeChannel.test.ts` (guest path) — a guest channel is never handed over on the
  relay's word alone; it handshakes with a key this machine never enrolled and must then present
  the grant; a token this machine did not mint, the right token for someone else, or any sealed
  frame before the grant ends the channel; a guest channel cannot enrol; frames after the grant
  that arrive before the bridge listens are kept, in order; a token that no longer redeems is
  skipped when another still does; a second handshake cannot take over an admitted guest channel
- `server/src/sync.grants.test.ts` — `liveGrantIds` returns the ids of live shares and invites on
  this device only; an older storage server that records no grant ids, an error, or no token is
  "cannot say", not "no shares"
- `server/src/fileRoutes.test.ts` (attachment) — a session-scope guest reads its own sessions'
  attachments and no others'
- `relay/src/mux.test.ts` / `relay/src/redaction.test.ts` — a guest's token never reaches the
  bridge, on open, refresh or re-attach, nor a log
- `server/src/plaintextFrames.test.ts` — a plaintext app frame on a pinned link (a guest link is
  one) is refused whatever the handshake state
- `relay/src/agentHeartbeat.test.ts` — presence reports on attach/detach; a takeover never reports
  the live bridge offline
- `server/src/messageAuthz.test.ts` — the owner passes every message; a capability-less guest
  passes only `connection` and `cap: null` session reads; every never-grantable message stays
  owner-only at every preset/scope; a session-scoped guest cannot reach a sibling session;
  `editQueued` is allowed at the `prompt` preset and denied at `view`, the deliberate divergence
  from `cancelQueued`'s `interrupt`; a refreshed token on a guest link passes the gate (it is
  socket-level traffic) but never becomes the host context's token
- `server/src/sessions.queue.test.ts` — `editQueued`: text/mentions/draft replaced without moving
  the item or its `ts`; a mention-less draft is not persisted; editing never clears `queuePaused`;
  an edit by someone other than the author stamps `editedAt`/`editedBy`; attachment add/remove
  deltas (unlink on disk, `[...kept, ...staged]` ordering, a url outside the item's own refs is
  ignored); author-only / owner / no-actor-is-owner-only authority; an unknown id is refused
  leaving the queue untouched; emptying text with no attachments left is refused. Also covers
  `cancelQueued`'s attachment cleanup, previously untested
- `server/src/guestAccess.test.ts` — file-read clamp to granted session cwds, `~/.claude/plans`
  denied to a guest, traversal refused, `find` refuses a whole request rather than a partial
  result, `syncLog` owner-only; a guest's "Always allow" and "Allow as read" are dropped; a guest
  session starts inside an open project at any depth, never in the host's home, the filesystem
  root, a project's sibling or through a symlink out of a project; a guest's token never becomes
  the host's storage credential
- `server/src/broadcastScope.test.ts` — `sessionIdOf` (including the `sessionUpsert` nested-id
  case), `mayReceive` for every message shape at every scope
- `server/src/presence.test.ts` — ghost-free session switching, two-tab independence, an
  identical heartbeat producing no broadcast
- `server/src/attribution.test.ts` / `attribution.identity.test.ts` — the actor is unconditional
  (not owner-conditional); every human-prompt entry point (`startIfPending`, `iterateIfWaiting`,
  `userPrompt`) is passed the actor; `resolveIdentity`'s fallback chain, including the "own
  avatar with no attested profile" and "recorded id resolves identically for any reader" cases

## Business rules

- A guest's grouping of tabs in their own strip is their own: it is never written to the host, and the
  host's groups are not changed by it. The owner's sidebar layout is the only grouping a guest is sent.
- Four presets: `view` (read only), `prompt` (queues paused for owner release, always with
  `readFiles`), `collaborator` (prompt/interrupt/approve/model/workflow, plus `createSessions` at
  machine scope), `full` (collaborator plus `setPermissionMode`, archive/unarchive/complete via
  `manageSessions`, and `deleteSession` via `deleteSessions`). Below `full`, a guest cannot change
  a session's permission mode — it is the guard around every other capability — and the
  denial names the "Full access" preset. `full` also gives Design access to the owner's Kubi
  document (see kubi-design-pane); the document's membership follows the grant. A grant written before `manageSessions`/`deleteSessions`
  existed parses them as false.
- A guest without `setPermissionMode` cannot pick a mode at session creation either: the
  requested mode (and each inline workflow step's mode) is clamped to the host's
  new-session default, so a client-sent `bypassPermissions` cannot walk around the cap.
- A guest holding `manageWorkflow` runs their own workflow on the host's machine by sending it
  inline with `createSession` (`workflowDef`): it must be self-contained (no step refs), passes
  the editor's validation, and is stored on the session as a snapshot; it never enters the host's
  library, and authoring the host's library stays owner-only. Its refs are resolved to their exact
  pinned versions only, and the guest's browser refuses to send it while their own machine holds
  any of it back as unverified; the host refuses a definition still carrying an `untrusted` mark
  as a backstop, since it cannot vouch for content another machine has not.
- Never grantable at any preset: settings, the guard allowlist, project/worktree management,
  login/logout, device unpair, workflow/step/recipe authoring, `installUpdate`,
  `pickFolder`, minting, moving or revoking guest grants, and trusting synced content or a
  signing machine. Seeing the project list (below) is not management — opening, closing, widening
  a root, or creating/removing a worktree all still need `owner` regardless of preset.
- A machine-scope grant's `hello` carries the host's real `projects`/`projectKeys`, and later
  `projects`/`projectKeys` broadcasts reach it too, so the guest's project tabs track the host's
  live. A session share still gets neither — it has no folder of its own to browse.
- A machine-scope guest also sees the host's plan usage windows read only, shown only when the host has
  a reading; the host's credits, reset credits, spend, account email and disconnect never leave the
  host's machine. A session share sees no usage.
- A machine-scope guest's sidebar matches the owner's: each session sits under its own project tab,
  with no Shared-with-me group. Only a session-scope guest gets Shared-with-me.
- A machine-scope grant covers every session on the machine and outranks a session share on the
  same machine.
- Several session shares on one machine intersect to the *narrowest* set of capabilities, never
  the union — a view-only session must never inherit a collaborator session's caps.
- Revoking a share, or unpairing/deleting the device, tombstones every `DeviceMember`/
  `SessionShare`/unclaimed `ShareInvite` on that device in one transaction. A device id is
  re-registerable, so a grant that outlived its device would attach to whoever claims that id
  next.
- Every grant-revocation route is owner-scoped — a grantee can revoke nothing — with one
  exception: `DELETE /v1/shares/self/:id` (the `kind === 'self'` branch on the existing route)
  lets a guest tombstone their own grants on a machine, via `revokeGrantsForGrantee`, which is
  `userId`-scoped in every where clause so it can never widen past the caller's own access; it
  never touches the `Device` row or another guest's grant. Reached from Settings → Machines'
  Leave action.
- A guest never gets a `UserContext` of their own on the host's machine, and never sets
  `clerkToken` or triggers `syncNow` — the host's sessions must never be pushed to Postgres under
  the guest's identity. Nor does the guest's Clerk token reach the host's machine at all: the
  relay strips it from `open`, keeps none for a re-push and drops a guest's in-channel refresh,
  and a guest link sends none.
- A guest's file access is clamped to the cwds of the sessions their grant covers, never the
  host's whole project list; the `~/.claude/plans` auto-approve exception is owner-only. An
  attachment is served only for a session in the grant's reach, judged from where the file really
  lands, so a link from one session's folder into another's carries no read across.
- A guest starts sessions only inside one of the host's open project roots (symlinks resolved on
  both sides) and never in a new work tree. A guest's permission answer is the one-off approval:
  `alwaysAllow` and `allowAsRead` are the host's settings and are dropped.
- Revoking from the share modal ends the grant on the machine at once and closes the guest's
  sockets there. Failing that, the relay's sweep closes an open guest channel within
  `GUEST_REAUTH_MS` (60s) of storage's no, and the machine's reconciliation drops the grant within
  `GRANT_RECONCILE_MS` (60s) of being online with its owner's token — which is what covers a revoke
  made while the machine slept, or an unredeemed invite cancelled from another browser.
- A guest is admitted only on a grant the host's own bridge minted, presented as the first sealed
  frame of a channel encrypted against the machine key in the invite link. The relay's
  attestation only narrows it (`guestAccessFor`): every capability must be allowed by both,
  approval-before-prompting holds if either side asks, session scope on either side means session
  scope over the sessions both name (and never `createSessions`), and nothing left means no
  channel. The relay can take access away; it can no longer give it.
- The grant token is 256 random bits, stored on the machine only as a hash, and travels only in
  the invite link's fragment and inside the encrypted channel — never through storage, which keeps
  only the grant id, and never through the relay in the clear.
- An unredeemed grant expires with its invite (`GRANT_CLAIM_TTL_MS`, 7 days). The first account to
  redeem it binds it, so a forwarded link stops there, as the invite claim in storage does; a
  redeemed grant lasts until it is revoked.
- Several grants for one guest on one machine (two session shares, or a session and then the
  machine) combine to the widest — machine scope if any has it, every session any names, a
  capability if any gives it, approval-before-prompting only if every grant asks. That union is
  then intersected with the relay's attestation, which storage computes as the narrowest, so a
  guest never gets more than storage currently allows.
- Creating an invite needs the machine online, relaying, and opened through the owner's account
  (the single-tenant `'local'` context cannot share). The machine mints first; an invite whose
  creation then fails has its grant revoked. A preset change or revoke is sent to the machine as
  well as storage, and when the machine's link is down the modal says the change has not reached
  it yet.
- `adoptJoinGrant` binds a grant only to the machine the link named and only for that invite's
  code, and never replaces a different key already pinned for that machine. A refusal is an error
  shown to the user, not a silent no-op.
- The invite popup and the pairing screen's invitation card only claim the invite. The grant
  exists only in the link's fragment, never in storage or the relay, so the popup adds no way to
  get it: without a grant held in this browser the machine refuses, and the copy says to ask for
  the link or click it on this computer. Opening the link on the same computer (or via the desktop
  app's `lines://` link) is what makes the popup connect at once.
- Reconciliation only ever removes grants, and a bound grant survives while its guest holds a live
  share of matching scope: storage tracks one grant id per membership row, so a re-claim moves that
  id away from the token the guest still holds. It acts only on a storage answer carrying
  `grantTracking: true`, treats any failure as "cannot say", and spares grants younger than
  `GRANT_RECONCILE_GRACE_MS` (10 minutes), since an invite reaches storage only after its grant is
  minted.
- A share made before host-issued grants has no token behind it, so once the host's bridge speaks
  protocol 6 that guest is refused — told to open the invite link again — until the owner sends a
  new invite. A guest client older than protocol 6 sends plaintext and is refused the same way.
- A `promptNeedsApproval` guest's prompt lands `queuePaused: true` on the owner's existing queue
  — no new state machine; the owner's own next send resumes it.
- A queued prompt may be edited in place before it flushes: the author may edit their own, and the
  machine owner may edit any item, but no one else. `editQueued` is authorized at the `prompt` cap
  — deliberately not `cancelQueued`'s `interrupt` — so a `prompt`-preset guest can still fix their
  own pending prompt. Editing never clears `queuePaused` or reorders the queue; an edit by someone
  other than the author is recorded (`editedAt`/`editedBy`), but the released prompt is still
  attributed to the author, not the editor.
- A queued prompt may also be released early, into the turn that is already running ("Send now" —
  see [turn-interjection](turn-interjection.md)), also authorized at `prompt`. Same attribution
  rule as an ordinary flush: it runs as the item's author, not whoever pressed the button. A
  `promptNeedsApproval` guest cannot use it on their own item — only the owner can release it,
  same as an ordinary approval.
- Presence and attribution identity always come from the connection's attested identity, never
  from a client-supplied message field.
- A historical row (or the owner's own prompt) with no recorded actor is attributed to the
  session's host — a pure read-side reinterpretation, not a migration.
- `switchProvider` sits at `cap: 'interrupt'` in `MESSAGE_AUTHZ`, the most destructive cap the
  table has, beside `compactContext`/`rewindSession` — it is strictly more destructive than
  either, dropping the conversation, changing the model, and injecting a turn. What the table
  cannot express (one row, one cap) is that it also needs the `setModel` cap, and that a guest
  whose prompts are held for review (`promptNeedsApproval`) must be refused outright, since the
  seed prompt it injects bypasses `userPrompt`'s approval staging. Both are the first lines of
  `SessionManager.switchProvider` — the same documented pattern `interjectQueued` already uses
  for the check this table cannot carry. See
  [cross-provider-model-switching](cross-provider-model-switching.md).
- A guest may register a device for Web Push on the machine, and gets alerts only for sessions
  their grant reaches (every session for a machine share, its own list for a session share). The
  rows are dropped when the grant is revoked, changed or reconciled away, so a revoked guest stops
  getting pushes. A guest cannot register an endpoint the host's allowlist refuses, and at most
  five devices per guest are kept.
- The collaborator address book (`ShareContact`) is decoupled from grant state on purpose:
  revoking a share, letting an invite expire unclaimed, or the invite being claimed-then-revoked
  never removes the remembered address — that is exactly the case the book exists to survive.
  Removing a contact (one, or all) is a hard delete, not a tombstone; it only clears a
  suggestion and never touches a grant.

## Architectural rules

- `MESSAGE_AUTHZ` is an exhaustive `Record` keyed on `ClientMessage['type']` specifically so a
  message type added later without a classification is a **compile** error, not a review gap. Do
  not weaken it to a partial map or a lookup with a fallback.
- `SocketAccess` lives on the `sockets` Map's value, never on `BrowserLink` — that interface is a
  deliberately minimal structural contract (see `browserLink.test.ts`).
- The relay's owner fast path never touches storage; latency and failure surface for the
  overwhelmingly common case are unchanged by this feature.
- The relay holds no database credentials and no notion of capabilities — it forwards the grant
  storage attested without interpreting it (the sweep only compares it with storage's fresh
  answer). The one app message it parses is a guest's frame type, to drop a token refresh (see
  [hosted-machine-access](hosted-machine-access.md)).
- Admission is the host bridge's decision, not the relay's: a guest channel reaches
  `handleConnection` only through the channel gate's `admitGuest`, and `handleConnection` checks
  the grants again (the second lock on the guest door, as the pinned-key check is on the owner's).
  The relay's attestation stays in the path only to narrow, which is what keeps a revoke or a
  narrowed preset in storage effective without the machine being told.
- Grants live in `~/.lines-app/guest-grants.json` (`0600`) as token hashes, so the file holds
  nothing anyone could present. The store is injectable (`GuestGrantStore`), like the signer
  store, so the policy is tested from a temp directory rather than `~/.lines-app`.
- Storage keeps grant ids, never tokens, and nothing it says can create or widen a grant.
  `liveGrants` reads `GET /v1/shares` unsigned and soft-failing for exactly that reason: an
  answer can only drop grants, and a failure must not raise the storage-outage banner.
- `guestGrantMinted` is handled point to point in `ws.ts`, like `fileResponse`, and never reaches
  the store; besides the machine's hash, the token rests only in the invite link and in the
  guest's `lines.guestGrants`.
- A guest channel's refusal text deliberately avoids the phrase "end-to-end encrypted channel":
  the client arms its owner-enrollment gate on that phrase, and a guest has nothing to enrol —
  they need the link.
- `SecureChannel` handles inbound frames one at a time. Opening a sealed frame is asynchronous,
  and two in flight could finish out of order, letting a guest's later frame overtake the grant
  it must lead with.
- One handshake per channel, and no enrollment on a guest channel: a guest channel accepts any
  client key, so a second `e2eeHello` would let the relay swap itself in as the admitted guest,
  holding the guest's grant and none of their keys.
- `parseShareCaps` denies by default on anything not an explicit `true`; a permissive default
  (spreading the stored blob over `NO_SHARE_CAPS`) would let a capability added later be
  silently inherited by every existing grant.
- Presence is bridge-local and ephemeral by design — it never rides `SessionMeta`, so it never
  writes to Postgres and needs no relay or storage support at all: every viewer of a session,
  owner and guest alike, is already on the same host `UserContext`.
- `resolvedActor` sits alongside `resolvedBy`, never folded into it: `resolvedBy` is
  provenance-of-decision (user vs. workflow-advance vs. recovery), a different question from
  which person clicked.
- A peer's prompt bubble stays right-aligned like the owner's — see
  [transcript-rendering](transcript-rendering.md#peer-attribution) — because agent output is
  already flush-left by convention; authorship is carried by avatar/colour, not by side.
- `personMeta`'s palette is deliberately disjoint from `agentMeta`'s, so a human can never be
  mistaken for an agent at a glance.

## Residual risks

- **Which account a guest is stays the relay's word.** The token proves the caller holds the link,
  not which account they signed in with: the bridge binds an unredeemed grant to the user id the
  relay names, and presence and attribution show the relay-attested profile. A relay could
  mislabel who is speaking — but not admit anyone, nor widen what a grant allows.
- **An unredeemed link is the credential.** Whoever opens it first gets the grant; binding stops a
  forwarded link only at the second account.
- **Revocation the machine was not told about** — a share revoked from a phone while the machine
  slept, an invite cancelled from another browser — used to leave its grant redeemable for as long
  as it lived. It is now reconciled from storage's grant ids within a minute of the machine being
  back with its owner's token, and the relay refuses the guest on storage's word in the meantime.
  Against a storage server that records no grant ids, such a grant lives until it expires
  unredeemed or the owner revokes it with the machine connected.

## Related decisions

- [hosted-machine-access](hosted-machine-access.md) — the `/client` gate this feature makes
  membership-based instead of ownership-only, and the device-verify machinery the grant oracle
  sits beside.
- [end-to-end-encryption](end-to-end-encryption.md) — the handshake a guest channel now runs too,
  against the machine key from the invite link rather than an enrolled one.
- [multi-machine-client](multi-machine-client.md) — holding a shared machine's link, and the
  session-row/composer visual differentiation for a session that is not on the primary machine.
- [transcript-rendering](transcript-rendering.md) — the bubble convention attribution builds on.
- [permissions-and-plan-mode](permissions-and-plan-mode.md) — `resolvedActor` alongside
  `resolvedBy`.
- [cloud-sync-sessions](cloud-sync-sessions.md) — why a guest connection must never sync.
- [web-push-notifications](web-push-notifications.md) — guest push rows, scoped to the grant that
  registered them and dropped with it.
- [turn-interjection](turn-interjection.md) — releasing a queued item into the turn already
  running, built on this feature's queue, `MESSAGE_AUTHZ`, and attribution.
- [cross-provider-model-switching](cross-provider-model-switching.md) — `switchProvider`'s
  `MESSAGE_AUTHZ` row and the second authz check the table cannot express.
- [invite-email-delivery](../../proposals/invite-email-delivery.md) — proposal: actually sending
  the email for an email invite, with its privacy row and abuse controls.
