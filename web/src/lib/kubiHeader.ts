/**
 * What the Design pane's header says. The row over the canvas is silent while all
 * is well (`rowLine`); everything else is a line in its ⋮ menu (`filesReading`,
 * `liveReading`), and only a failure the user has to act on puts a dot on it.
 *
 * DOM-free on purpose, like kubiCover.ts: the server workspace runs its spec.
 */
import { KUBI_GUARD_MAX_FILES, type KubiGuardResult, type KubiRunnerStatus } from '@lines/shared';
import type { KubiErrorCode, KubiSaveState } from './kubiEmbed.ts';

export type GuardView = KubiGuardResult | { state: 'checking'; files: [] };

export interface RowLine {
  kind: 'signedOut' | 'activity' | 'unsaved';
  text: string;
}

/** The row's one line: only what the user would act on, or is waiting for. */
export function rowLine(design: {
  problem: 'signedOut' | KubiErrorCode | null;
  activity: string | null;
  saveState: KubiSaveState | null;
}): RowLine | null {
  if (design.problem === 'signedOut') return { kind: 'signedOut', text: 'Signed out of Kubi' };
  if (design.activity) return { kind: 'activity', text: design.activity };
  if (design.saveState === 'error') return { kind: 'unsaved', text: 'Not saved' };
  return null;
}

/** The check that designing wrote no application files. Anything it cannot tell never reads as clean. */
export function filesReading(guard: GuardView | null): { hint: string; tip: string } {
  if (!guard || guard.state === 'checking') return { hint: 'checking…', tip: 'Checking the application files…' };
  const design =
    'designFiles' in guard && guard.designFiles?.length
      ? `\n\nKubi definitions changed (design scaffolding, not the app):\n${guard.designFiles.join('\n')}`
      : '';
  if (guard.state === 'clean') {
    return { hint: 'no changes', tip: `The application files are unchanged since Design opened.${design}` };
  }
  if (guard.state === 'changed') {
    const count = guard.files.length;
    return {
      // The bridge lists only so many.
      hint: `${count}${count >= KUBI_GUARD_MAX_FILES ? '+' : ''} changed`,
      tip: `Changed since Design opened:\n${guard.files.join('\n')}${design}`,
    };
  }
  return { hint: "can't check", tip: `Could not check the application files${guard.reason ? `: ${guard.reason}` : '.'}` };
}

export interface LiveReading {
  hint: string;
  tone?: 'yellow' | 'red';
  /** It needs the user: a dot on the menu's button, and its details already unfolded. */
  alert: boolean;
}

/** Whether the open document uses the repo's runner: linked, trusted in this browser, and serving. */
export function liveInUse(editor: { linked: boolean; trusted: boolean; serving: boolean } | null): boolean {
  return !!editor && editor.linked && editor.trusted && editor.serving;
}

/**
 * Whether they run on another computer than the one this window is on: Kubi says it cannot
 * reach them, or this window knows that it sits at another machine than the session's
 * (`away`). Once they load here, they are here.
 */
export function liveElsewhere(editor: { serving: boolean; elsewhere?: boolean } | null, away: boolean): boolean {
  return !editor?.serving && (away || !!editor?.elsewhere);
}

/** Where they run then, for the menu. */
export function elsewhereText(machine: string | null): string {
  return `They run on ${machine ?? 'another computer'}. Here you see how each last looked.`;
}

/** The repo's live components, in a few words. */
export function liveReading({
  runner,
  editor,
  live,
  connectError,
  elsewhere = null,
}: {
  runner: Pick<KubiRunnerStatus, 'state'> | null;
  editor: { linked: boolean; trusted: boolean; serving: boolean; components: number } | null;
  /** The catalogue as Kubi reported it. Its `count` includes the failed ones. */
  live: { count: number; failed: number } | null;
  connectError: string | null;
  /** They run on another computer ({@link liveElsewhere}): on this machine, by name when it is known. */
  elsewhere?: { machine: string | null } | null;
}): LiveReading {
  const state = runner?.state ?? 'off';
  if (state === 'failed') return { hint: 'stopped', tone: 'red', alert: true };
  if (state === 'off' || state === 'stopped') return { hint: 'off', alert: false };
  // Before the error: a fresh start has not failed yet, whatever the last one did.
  if (state === 'starting') return { hint: 'starting…', alert: false };
  const inUse = liveInUse(editor);
  if (connectError && !inUse) return { hint: 'could not connect', tone: 'red', alert: true };
  if (state === 'login') return { hint: 'approving…', alert: false };
  if (state === 'offline') return { hint: 'offline', tone: 'yellow', alert: false };
  if (elsewhere) return { hint: `on ${elsewhere.machine ?? 'another computer'}`, alert: false };
  if (!inUse) return { hint: 'connecting…', alert: false };
  const failed = live?.failed ?? 0;
  const ready = Math.max(0, (live?.count ?? editor?.components ?? 0) - failed);
  return failed
    ? { hint: `${ready} ready, ${failed} failed`, tone: 'yellow', alert: false }
    : { hint: `${ready} ready`, alert: false };
}
