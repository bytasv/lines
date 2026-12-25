// First, before any module touches storage or the socket: see lib/captureMode.ts.
import './lib/captureMode';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { createPortal } from 'react-dom';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { ClerkProvider, SignIn, useAuth, useUser } from '@clerk/clerk-react';
import '@mantine/core/styles.css';
import './index.css';
import { theme } from './theme';
import { App } from './App';
import { KubiWorker } from './components/KubiPane';
import { KUBI_WORKER } from './lib/kubiWorker';
import {
  connect,
  connectMachine,
  disconnectMachine,
  reconnectNow,
  send,
  setCachedTokenProvider,
  setTokenProvider,
  switchDevice,
} from './ws';
import { diag, diagSource, noteDesktopWindow } from './lib/diag';
import {
  CLERK_ENABLED,
  CLERK_PUBLISHABLE_KEY,
  KUBI_TOKEN_TEMPLATE,
  setKubiTokenProvider,
  setOwnerId,
  setOwnerImageUrl,
  setOwnerName,
} from './lib/clerk';
import {
  chooseDevice,
  DEVICE_PAIRING_ENABLED,
  forgetDeviceId,
  rememberDeviceId,
  rememberedDeviceId,
  revokeDevice,
  setStorageTokenProvider,
} from './lib/storage';
import { pendingPairCode } from './lib/deviceMemory';
import { useDevices } from './lib/devices';
import { bootDial } from './lib/wake';
import { trackKeyboardInset } from './lib/viewport';
import {
  learnHostDeviceIdFromDevServer,
  stashEnrollCodeFromUrl,
  takeHostDeviceIdFromUrl,
  takePairCodeFromUrl,
} from './lib/e2ee';
import { registerServiceWorker } from './lib/push';
import { reloadOnMissingChunk } from './lib/chunkReload';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConnectMachine, ConnectMachineError } from './components/ConnectMachine';
import { ChooseMachine } from './components/ChooseMachine';
import { ConnectingMachine } from './components/ConnectingMachine';
import { GateShell } from './components/GateShell';
import { IncomingInvites } from './components/IncomingInvites';
import { JoinPage } from './components/JoinPage';
import { LandingPage } from './components/LandingPage';
import { WhatsNew } from './components/WhatsNew';
import { markSeen, pendingWhatsNew, type WhatsNew as WhatsNewNotes } from './lib/whatsNew';
import {
  appMounted,
  awaitApp,
  holdApp,
  settleSplash,
  splashSkippedAtBoot,
  splashSlot,
  SplashStep,
  useSplash,
  useSplashState,
} from './lib/splash';
import { stepText } from './lib/splashSteps';
import { useStore } from './store';
import { LOCAL_SHELL, stashBridgeTokenFromUrl, useAutoReturnToCloud } from './lib/localShell';

// First of all, before anything reads or logs the URL: the desktop app's local
// window carries the bridge's runtime token in its fragment (lib/localShell.ts).
stashBridgeTokenFromUrl();
reloadOnMissingChunk(() => Object.keys(useStore.getState().dirtyFiles).length > 0);
noteDesktopWindow(location.hash);
// First line of every page load: a reload, a PWA relaunch and a discarded tab
// all look alike from inside the connect path, and this is what tells them apart.
diag('boot', {
  source: diagSource(),
  nav: (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? null,
  visible: !document.hidden,
  online: navigator.onLine,
  remembered: rememberedDeviceId(),
});

/**
 * Gate between signing in and opening the socket, in deployments where the agent
 * runs on the user's own machine. There is nothing to connect to until one is
 * paired, and the relay rejects a socket that names no device — so this resolves
 * the device first and only then calls connect().
 *
 * Skipped entirely when VITE_STORAGE_URL is unset: that build talks to a local
 * bridge, which is itself the one and only machine.
 */
function DeviceGate({ children }: { children: React.ReactNode }) {
  // Shared with the Machines settings pane, so revoking the machine in use there
  // puts this gate straight back up instead of leaving a dead app on screen.
  const devices = useDevices((s) => s.devices);
  const error = useDevices((s) => s.error);
  const refresh = useDevices((s) => s.refresh);
  const bootstrapped = useStore((s) => s.bootstrapped);
  /** Set from the connecting screen when the automatic choice is unreachable. */
  const [pickedId, setPickedId] = useState<string | null>(null);
  /**
   * Show the pairing form even though a machine is already chosen. Starts true
   * when the desktop shell handed over a pairing code, so a user who already
   * has machines is still offered the one in front of them.
   */
  const [pairingNew, setPairingNew] = useState(() => pendingPairCode() !== null);
  /** The device count last seen loaded, so the list arriving is not mistaken for a claim. */
  const seenCountRef = useRef<number | null>(null);
  /** The machine dialled before the list landed, if any. A ref: nothing renders from it. */
  const dialedRef = useRef<string | null>(null);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * Hold a link to every machine shared with this user, not just the one in
   * front of them: a shared session has to be visible in the sidebar alongside
   * your own, which means its machine's `hello` has to have arrived.
   *
   * Shares are few by nature, and ws.ts caps the link count and idle-disconnects
   * the ones you are not looking at — each link heartbeats once a second.
   */
  useEffect(() => {
    for (const device of devices ?? []) {
      if (device.shared) void connectMachine(device.id);
    }
  }, [devices]);

  // Leave the pairing form as soon as the account gains a machine, so a
  // successful claim lands in the app instead of sitting on a stale form.
  useEffect(() => {
    const count = devices?.length ?? null;
    if (seenCountRef.current !== null && count !== seenCountRef.current) setPairingNew(false);
    if (count !== null) seenCountRef.current = count;
  }, [devices?.length]);

  /**
   * Which machine this browser drives.
   *
   * A manual pick wins over everything — that is the point of the picker below
   * and of `ConnectingMachine`'s switch list: the heuristic is what chose the
   * unreachable machine.
   *
   * Otherwise the heuristic applies **only once this browser has chosen before**.
   * On a first visit `rememberedDeviceId()` is null and the user picks
   * explicitly, even from a list of one: attaching silently never tells them
   * which computer they are about to run commands on.
   */
  const remembered = rememberedDeviceId();
  const chosen = devices
    ? (pickedId ? devices.find((d) => d.id === pickedId) : null) ??
      (remembered ? chooseDevice(devices) : null)
    : null;

  /**
   * Dial the remembered machine while the device list is still in flight.
   *
   * Cold boot was one serialized chain — Clerk, then the device list, then a
   * token, then the socket — even though the id the socket needs is a
   * localStorage read that is available immediately. This overlaps the socket
   * with the list instead of queueing it behind.
   *
   * `connectMachine`, deliberately not `switchDevice`: `primaryDeviceId` stays
   * unset until the effect below decides, so a wrong guess never becomes the
   * machine the UI is on. That effect then no-ops, because the socket is open.
   *
   * It has to be an effect in here rather than module scope: `setTokenProvider`
   * is assigned during AuthedConnect's render, and child effects are the first
   * thing to run after it.
   */
  useEffect(() => {
    const { dial, drop } = bootDial(remembered, devices, dialedRef.current);
    if (dial || drop) diag('boot-dial', { dial, drop });
    if (dial) {
      dialedRef.current = dial;
      void connectMachine(dial);
    }
    if (drop) {
      // The guess is not in the account's list — revoked, or never this
      // browser's. Left open it retries on 1008 every few seconds, and each
      // retry re-reads the device list.
      dialedRef.current = null;
      disconnectMachine(drop);
    }
  }, [devices, remembered]);

  // Once it has loaded it is the remembered machine, so the pick has done its job.
  // Kept, it beat every later choice: the next refresh of the list went back to it.
  useEffect(() => {
    if (bootstrapped && pickedId) setPickedId(null);
  }, [bootstrapped, pickedId]);

  useEffect(() => {
    if (!chosen) return;
    rememberDeviceId(chosen.id);
    // switchDevice, not setDeviceId: if the previous machine was revoked while
    // its socket was still open, that socket has to be closed before this one is
    // opened, or messages meant for the new machine go to the old one.
    switchDevice(chosen.id);
  }, [chosen]);

  // Only a failure with nothing cached is fatal — a refresh that fails while a
  // machine is already chosen leaves the app running on it.
  if (error && !devices) return <ConnectMachineError error={error} onRetry={() => void refresh()} />;
  if (!devices) return <SplashStep step="machines" text={stepText('machines')} />;
  // Nothing paired at all, or the user asked for the pairing form.
  if (devices.length === 0 || pairingNew) return <ConnectMachine />;
  // Paired, but this browser has never chosen — or chose a machine that has
  // since been revoked, which `chooseDevice` would otherwise paper over.
  if (!chosen) {
    return (
      <ChooseMachine
        devices={devices}
        onPick={(id) => {
          rememberDeviceId(id);
          setPickedId(id);
        }}
        onPairNew={() => setPairingNew(true)}
      />
    );
  }
  // Chosen but not yet heard from: the socket has to open AND deliver `hello`
  // before the store describes anything. Rendering the app in between shows a
  // built-out UI with no sessions in it, behind a red "disconnected" pill.
  if (!bootstrapped) {
    return (
      <ConnectingMachine
        name={chosen.name}
        deviceId={chosen.id}
        shared={!!chosen.shared}
        ownerProfile={chosen.ownerProfile ?? null}
        others={devices.filter((d) => d.id !== chosen.id)}
        onSwitch={setPickedId}
        onPairNew={() => setPairingNew(true)}
        onReconnect={async () => {
          reconnectNow();
          await refresh();
        }}
        onUnpair={async () => {
          await revokeDevice(chosen.id);
          // The same order DevicesSection.revoke uses, for the same reason: clear
          // the remembered choice before refreshing, or the gate briefly
          // re-selects a machine the relay will now refuse. With the row gone
          // `chosen` is null and this falls through to the pairing screen.
          forgetDeviceId();
          await refresh();
          setPickedId(null);
        }}
      />
    );
  }
  return <>{children}</>;
}

/** Rendered only when signed in: register the token source, then open the socket. */
function AuthedConnect() {
  const { getToken } = useAuth();
  const { user } = useUser();
  // Assigned during render, NOT in an effect: React runs child effects before
  // parent ones, so DeviceGate's device fetch and its connect() both fire first.
  // Registered from an effect, the first storage call goes out with no
  // Authorization header (401) and the first socket with no token (1008).
  // These are idempotent module-level assignments, so a re-render is harmless.
  // skipCache: Clerk's own memoised token is what the bridge kept 401ing on —
  // relayAuth's whole job is delivering a token the bridge hasn't seen fail
  // yet, so a cache hit here defeats it. Force a real mint every relay.
  setTokenProvider(() => getToken({ skipCache: true }));
  setCachedTokenProvider(() => getToken());
  setStorageTokenProvider(() => getToken());
  setKubiTokenProvider(() => getToken({ template: KUBI_TOKEN_TEMPLATE, skipCache: true }));
  useEffect(() => {
    // Warm the token so the mint overlaps the rest of boot rather than sitting
    // in front of the first storage call and the socket. Clerk memoises until
    // near expiry, so this is one round trip saved and no token held here.
    void getToken().catch(() => null);
    // With pairing on, DeviceGate owns the connect() call: opening the socket
    // before a device is known guarantees a 1008 and a reconnect loop.
    if (!DEVICE_PAIRING_ENABLED) void connect();
  }, [getToken]);
  useEffect(() => {
    setOwnerName(user?.fullName || user?.username || user?.primaryEmailAddress?.emailAddress || null);
    setOwnerId(user?.id ?? null);
    setOwnerImageUrl(user?.imageUrl ?? null);
  }, [user]);
  if (!DEVICE_PAIRING_ENABLED) return <AppWhenReady />;
  return (
    <DeviceGate>
      <AppWhenReady />
      {/* Inside the gate: with no machine at all, the connect screen lists
          pending invitations itself. */}
      <IncomingInvites />
    </DeviceGate>
  );
}

/** How long the splash may cover the app for each of AppWhenReady's waits. */
const SPLASH_CAP_MS = 6000;

/**
 * The app, behind the boot splash until there is something to show. Two waits,
 * each capped at SPLASH_CAP_MS:
 *
 * - The machine's first `hello`, on the paths with no DeviceGate to wait for it
 *   (no Clerk, or no pairing), so the app comes up with its sessions rather than
 *   empty. Past the cap, a bridge that never answers is for the app's own
 *   connection banner to explain.
 * - The transcript of the session the app opens on, so it comes up showing that
 *   rather than a loader. Past the cap, the session view's own loading state,
 *   with its retry, is the better place to wait.
 *
 * The app itself mounts only once the splash has finished its mark and stands
 * still, out of sight under it. It is the heaviest render boot does, and doing it
 * under the running loop stalled the mark and the fade. The splash then fades,
 * and the app fades in the moment it has gone (see lib/splash.ts).
 *
 * Once per mount: every reconnect's `hello` clears the loaded transcripts, and
 * must not put the splash back over a running app.
 *
 * After an update, the "What's new" card holds the hand-over: it shows over the
 * finished mark while the app mounts unseen beneath, and closing it starts the
 * usual fade (lib/whatsNew.ts, lib/splash.ts `holdApp`).
 */
function AppWhenReady() {
  const status = useStore((s) => s.connectionStatus);
  const bootstrapped = useStore((s) => s.bootstrapped);
  // The session the app opens on while its transcript is not in yet: the same
  // test SessionView uses to show its loader in place of the transcript.
  const opening = useStore((s) => {
    const id = s.selectedSessionId;
    return id && s.sessions[id] && !s.transcriptLoaded[id] && !s.transcripts[id]?.length ? id : null;
  });
  const [lifted, setLifted] = useState(false);
  const waiting = !lifted && (!bootstrapped || opening !== null);
  useEffect(() => {
    if (!waiting) {
      setLifted(true);
      return;
    }
    // Restarted when the wait moves on from `hello` to the transcript.
    const timer = setTimeout(() => setLifted(true), SPLASH_CAP_MS);
    return () => clearTimeout(timer);
  }, [waiting, bootstrapped]);
  // Asked for here, because SessionView, which otherwise asks, is not mounted
  // yet. Re-sent on a reconnect; the reply is merged by seq, so a repeat is inert.
  // The tail page only — SessionView backfills the rest once it mounts.
  useEffect(() => {
    if (lifted || !bootstrapped || !opening) return;
    send({ type: 'loadTranscript', sessionId: opening, page: {} });
  }, [lifted, bootstrapped, opening, status]);
  const step = bootstrapped ? 'open' : status === 'connected' ? 'load' : 'connect';
  useSplash(waiting ? { step, text: stepText(step) } : null);

  const splash = useSplashState();
  // Decided once, at lift, against the first `hello`'s bridge version. In a ref
  // so StrictMode's second run of the effect below reuses the answer. Never for
  // a guest: the host's desktop app is not theirs. Nor in the hidden Design worker, where
  // nobody could close it: it would stand before every design photographed for a phone.
  const news = useRef<{ notes: WhatsNewNotes; bridgeVersion: string | null } | null | undefined>(undefined);
  const releaseHold = useRef<(() => void) | null>(null);
  const [card, setCard] = useState<WhatsNewNotes | null>(null);
  // In the commit that releases the claim above, so the splash's leave stops at
  // `finished` and waits for the app. Never re-run: `waiting` does not come back.
  useLayoutEffect(() => {
    if (waiting) return;
    // Past the cap with no machine heard from, the start has not finished.
    const withdraw = awaitApp(bootstrapped);
    if (news.current === undefined) {
      const { access, bridge } = useStore.getState();
      const bridgeVersion = bridge?.version ?? null;
      const notes = access || KUBI_WORKER ? null : pendingWhatsNew(bridgeVersion);
      news.current = notes && { notes, bridgeVersion };
    }
    const release = news.current ? holdApp() : null;
    releaseHold.current = release;
    setCard(release ? news.current!.notes : null);
    return () => {
      withdraw();
      releaseHold.current = null;
      release?.();
    };
  }, [waiting]);
  const closeCard = useCallback(() => {
    const release = releaseHold.current;
    if (!release) return;
    releaseHold.current = null;
    markSeen(news.current?.bridgeVersion ?? null);
    release();
  }, []);
  // Gone once the splash is, so a later splash (a machine switch) never shows it again.
  useEffect(() => {
    if (splash === 'hidden') setCard(null);
  }, [splash]);
  const slot = splashSlot();
  // Latched: a later splash, for a machine switch, must not unmount a running app.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!waiting && (splash === 'finished' || splash === 'hidden')) setMounted(true);
  }, [waiting, splash]);
  useLayoutEffect(() => {
    if (mounted) appMounted();
  }, [mounted]);
  // One element for good, so following the splash through its fade never
  // re-renders the app under it.
  // The desktop app's hidden Design worker runs only the Design panes (lib/kubiWorker.ts).
  const app = useMemo(() => (KUBI_WORKER ? <KubiWorker /> : <ErrorBoundary title="Lines hit an error"><App /></ErrorBoundary>), []);
  return (
    <>
      {mounted ? app : null}
      {card && slot && createPortal(<WhatsNew news={card} onClose={closeCard} />, slot)}
    </>
  );
}

/**
 * Lets the boot splash go after the first commit if no screen claimed it: the
 * landing page, /welcome, /join. A passive effect runs after every
 * layout effect in the commit, so any claim has landed by then.
 */
function SplashSettle() {
  useEffect(() => settleSplash(), []);
  return null;
}

/**
 * `/` and everything under it. Clerk takes a script fetch and a /v1/client round
 * trip to answer, long enough to read as a blank page, so that window shows the
 * boot splash, unless index.html already judged this a guest and skipped it:
 * then the landing page paints right away, at the same tree position it keeps
 * once Clerk says signed out, so it does not remount. A wrong guess is caught
 * when AuthedConnect claims the splash back.
 */
function Home() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return splashSkippedAtBoot ? <LandingPage /> : <SplashStep step="signin" text={stepText('signin')} />;
  return isSignedIn ? <AuthedConnect /> : <LandingPage />;
}

/** `/sign-in`: Clerk's sign-in, or straight on to the app when already signed in. */
function SignInPage() {
  const { isLoaded, isSignedIn } = useAuth();
  if (isLoaded && isSignedIn) return <Navigate to="/" replace />;
  return (
    <GateShell>
      <SignIn routing="path" path="/sign-in" forceRedirectUrl="/" />
    </GateShell>
  );
}

/**
 * The desktop app's local window: no Clerk, no landing page, no device gate — it
 * is served by this machine for this machine's bridge, which it dials directly.
 * It goes back to the hosted app by itself once the cloud is healthy again.
 */
function LocalShellRoot() {
  useAutoReturnToCloud();
  return <AppWhenReady />;
}

function Root() {
  if (LOCAL_SHELL) return <LocalShellRoot />;
  if (!CLERK_ENABLED) return <AppWhenReady />;
  return (
    // No telemetry: Clerk would post to its own collector, which the deployed CSP
    // does not allow (connect-src names only the relay, storage and Clerk's
    // frontend API), and the page has no business reporting to a third party.
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY!} telemetry={false}>
      <Routes>
        {/* /welcome must render the landing page for BOTH SignedIn and SignedOut —
            it is the only way a signed-in user can re-read it, since every other
            path renders the app for them. Do not wrap this in an auth gate. */}
        <Route path="/welcome" element={<LandingPage />} />
        {/* Outside the auth gate on purpose, as /welcome is: the page renders its
            own signed-out state (which deliberately names nobody) and its own
            sign-in, because the invitee may have no account yet. Routing it
            through the gate would send them to the landing page and lose the
            code. */}
        <Route path="/join/:code" element={<JoinPage />} />
        {/* Where the apex's static marketing page sends its CTAs. It cannot open
            Clerk itself (no keys there by design), so it needs a landing spot on
            this host that is not the landing page again. */}
        <Route path="/sign-in/*" element={<SignInPage />} />
        {/* App mounts its own <Routes> underneath this splat (descendant routes),
            so /docs/* and /session/:id keep resolving against the full path. */}
        <Route
          path="*"
          element={<Home />}
        />
      </Routes>
    </ClerkProvider>
  );
}

// Without Clerk the socket needs no token — connect immediately as before.
// connect() resolves the bridge's port itself, so nothing has to await it here:
// every workspace read now goes over that same socket.
if (!CLERK_ENABLED) void connect();

// Before the first render, and never torn down: the value it publishes is read
// by CSS on every full-height surface, including the gate screens that render
// instead of the app.
trackKeyboardInset();

// Before the first render too, so the "+" menu's Browse gate reads the value the
// desktop shell handed this window rather than last session's.
takeHostDeviceIdFromUrl();
// Likewise before any Clerk redirect, which drops the fragment: a pairing code
// and an enrollment code the desktop shell handed over have to outlive sign-in.
takePairCodeFromUrl();
stashEnrollCodeFromUrl();
// Dev only: the same answer for a plain browser tab on the dev machine, which a
// relayed bridge would otherwise treat like a phone.
void learnHostDeviceIdFromDevServer();

// Push-only (no fetch handler, no cache — see public/sw.js). A notification
// clicked while this window is open arrives here as `openSession`.
registerServiceWorker((id) => useStore.getState().showSession(id));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <MantineProvider theme={theme} defaultColorScheme="dark">
        <Root />
        <SplashSettle />
      </MantineProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
