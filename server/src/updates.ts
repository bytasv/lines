/**
 * Update state, relayed between the desktop shell and the browser.
 *
 * The shell owns downloading and installing; the bridge owns the one thing the
 * shell cannot know — whether a session is mid-turn. A restart always kills
 * in-flight turns, so "Restart now" is refused until the app is idle.
 *
 * Entirely inert when the channel to the shell is absent (`process.send`
 * missing, which is every Tilt and `npm run dev` run) or already closed — a send
 * into a closed channel throws synchronously and would take the bridge down with
 * a shell that went away first.
 */
import { randomUUID } from 'node:crypto';
import { blocksRestart, type KubiPreviewShot, type ServerMessage, type SessionMeta, type UpdateStatus } from '@lines/shared';

/** Messages exchanged with the desktop shell over the Node IPC channel. */
type ToShell =
  | { type: 'updateRestartRequest' }
  | { type: 'updateCheckRequest' }
  | { type: 'relayStatus'; status: RelayLinkStatus }
  | { type: 'activity'; busy: boolean }
  | { type: 'kubiWorkerWanted'; sessionId: string }
  | { type: 'kubiShotWanted'; id: string; shot: KubiPreviewShot };
type FromShell =
  | { type: 'updateStatus'; status: UpdateStatus }
  | { type: 'kubiShot'; id: string; ok: boolean; png?: string; thumb?: string; error?: string };

/**
 * Whether the outbound relay link is up, as the shell's tray reports it.
 *
 * Shares the update channel rather than opening a second one — it is the same
 * parent process and the same one-way needs. Kept in this module so the whole
 * bridge↔shell IPC contract is one file.
 */
export interface RelayLinkStatus {
  connected: boolean;
  /**
   * Close code, when a socket that had opened went away. `1008` is the relay
   * refusing this device — unpaired or revoked — which is the difference between
   * "connecting" and "not paired" in the tray.
   */
  code?: number;
  reason?: string;
}

/**
 * Tell the shell the relay link changed. A no-op under Tilt and `npm run dev`,
 * where nothing is listening — same inertness as the rest of this module.
 */
export function reportRelayStatus(status: RelayLinkStatus): void {
  if (process.connected) process.send?.({ type: 'relayStatus', status } satisfies ToShell, () => {});
}

/**
 * A Kubi design call nobody's Design pane claimed: ask the desktop shell to run its
 * hidden Design worker window (web/src/lib/kubiWorker.ts). True when a shell heard
 * it, so the relay waits longer for the worker to start; false under Tilt and
 * `npm run dev`, where there is no shell.
 */
export function requestKubiWorker(sessionId: string): boolean {
  if (!process.connected || !process.send) return false;
  process.send({ type: 'kubiWorkerWanted', sessionId } satisfies ToShell, () => {});
  return true;
}

/** Whether the desktop shell runs this bridge. Under Tilt a parent process is listening too, but it has no windows. */
export function hasDesktopShell(): boolean {
  return !!process.connected && typeof process.send === 'function' && process.env.LINES_DEV_SUPERVISED !== '1';
}

/** How long the shell gets to size and photograph the Design worker once. */
export const KUBI_SHOT_MS = 15_000;

/** `picture` comes with the last part of a design, as PNGs: in full, and small for a list. */
export type KubiShotOutcome = { ok: true; picture?: { png: Buffer; thumb: Buffer } } | { ok: false; error: string };

/** Shots the shell has been asked for, by id. */
const shots = new Map<string, (outcome: KubiShotOutcome) => void>();

function onKubiShot(msg: FromShell): void {
  if (msg?.type !== 'kubiShot') return;
  const settle = shots.get(msg.id);
  if (!settle) return;
  if (!msg.ok) settle({ ok: false, error: msg.error || 'The Design worker could not be photographed.' });
  else if (!msg.png || !msg.thumb) settle({ ok: true });
  else settle({ ok: true, picture: { png: Buffer.from(msg.png, 'base64'), thumb: Buffer.from(msg.thumb, 'base64') } });
}

/**
 * Have the desktop shell size its hidden Design worker and photograph part of it
 * (desktop/src/kubiCamera.ts), for the designs a phone shows (kubiPreview.ts).
 */
export function requestKubiShot(shot: KubiPreviewShot, timeoutMs: number = KUBI_SHOT_MS): Promise<KubiShotOutcome> {
  if (!hasDesktopShell()) return Promise.resolve({ ok: false, error: 'The Lines desktop app is not running this bridge.' });
  if (!process.listeners('message').includes(onKubiShot as NodeJS.MessageListener)) process.on('message', onKubiShot);
  const id = randomUUID();
  return new Promise((resolve) => {
    const settle = (outcome: KubiShotOutcome) => {
      clearTimeout(timer);
      shots.delete(id);
      resolve(outcome);
    };
    const timer = setTimeout(() => settle({ ok: false, error: 'The desktop app did not answer in time.' }), timeoutMs);
    timer.unref?.();
    shots.set(id, settle);
    process.send?.({ type: 'kubiShotWanted', id, shot } satisfies ToShell, () => {});
  });
}

/**
 * Last value {@link reportActivity} sent, so a per-status-broadcast call and the
 * safety tick both collapse into one IPC message per real transition.
 */
let lastActivity: boolean | null = null;

/**
 * Tell the shell whether any session is mid-turn, so it can hold a power-save
 * blocker for exactly as long as work is running.
 *
 * Deliberately a free function rather than an `UpdateManager` method: this fires
 * on every session-status broadcast, and the manager's own IPC log is asserted
 * on wholesale by its tests. Deduped on the last value for the same reason —
 * the caller is a hot path plus a 30s re-sync, and the shell only cares about
 * the edges.
 *
 * Inert without the shell, exactly like {@link reportRelayStatus}.
 */
export function reportActivity(busy: boolean): void {
  if (busy === lastActivity) return;
  lastActivity = busy;
  if (process.connected) process.send?.({ type: 'activity', busy } satisfies ToShell, () => {});
}

/** Test seam: forget the deduped value so each case starts from no opinion. */
export function resetActivityForTests(): void {
  lastActivity = null;
}

export class UpdateManager {
  private status: UpdateStatus = { state: 'idle' };
  /** Blocker ids as last broadcast, joined, so {@link syncBlocked} sends only on a change. */
  private sentBlockers: string | null = null;

  /**
   * @param listSessions every session, so a restart can be refused while any blocks it
   * @param broadcast    fan-out to this user's browsers
   */
  constructor(
    private listSessions: () => SessionMeta[],
    private broadcast: (msg: ServerMessage) => void,
  ) {
    process.on('message', (msg: FromShell) => {
      if (msg?.type !== 'updateStatus') return;
      this.status = msg.status;
      this.publish();
    });
  }

  private publish(): void {
    const status = this.current();
    this.sentBlockers = blockerKey(status.restartBlockers ?? []);
    this.broadcast({ type: 'updateStatus', status });
  }

  /**
   * Re-send the status when the blocker set would now read differently, so a
   * browser's Restart button and blocker count follow sessions starting and finishing rather than
   * whatever was true at the shell's last message, which can be hours old. Only
   * while a restart is on offer: no other state acts on the flag. Called on every
   * session upsert, so an unchanged answer costs one comparison.
   */
  syncBlocked(): void {
    if (this.status.state !== 'ready') return;
    if (blockerKey(this.blockers()) === this.sentBlockers) return;
    this.publish();
  }

  /** True when the shell is supervising us; false under Tilt / npm run dev. */
  get supervised(): boolean {
    return typeof process.send === 'function' && process.env.LINES_DEV_SUPERVISED !== '1';
  }

  /** A running turn or background task dies on restart, so such a session blocks it. */
  get busy(): boolean {
    return this.listSessions().some(blocksRestart);
  }

  /** The sessions currently refusing a restart, for the banner to name. */
  blockers(): { id: string; title: string }[] {
    return this.listSessions()
      .filter(blocksRestart)
      .map((s) => ({ id: s.id, title: s.name }));
  }

  /** Status as the client should see it, with the live blockers folded in. */
  current(): UpdateStatus {
    const blockers = this.blockers();
    return { ...this.status, restartBlocked: blockers.length > 0, restartBlockers: blockers };
  }

  /**
   * Ask the shell to restart. Refused while any session blocks it — the caller
   * gets `false` and the UI keeps saying "will apply when idle".
   */
  requestRestart(): boolean {
    if (!this.supervised || this.busy) return false;
    if (process.connected) process.send?.({ type: 'updateRestartRequest' } satisfies ToShell, () => {});
    return true;
  }

  /**
   * Ask the shell to check its feed now. Not gated on {@link busy}: a check
   * restarts nothing. The answer arrives as an ordinary `updateStatus`; `false`
   * means there is no shell to ask.
   */
  requestCheck(): boolean {
    if (!this.supervised || !process.connected) return false;
    process.send?.({ type: 'updateCheckRequest' } satisfies ToShell, () => {});
    return true;
  }
}

/** Order-insensitive id key, so a re-sort of the session list is not a change. */
function blockerKey(blockers: { id: string }[]): string {
  return blockers
    .map((b) => b.id)
    .sort()
    .join('\n');
}
