import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PermissionRequestData, WorkflowDef } from '@lines/shared';
import { projectPaths } from '@lines/shared';
import { sessionsInProject, useStore } from '../store';
import { recentWorkflows, workflowCards } from '../lib/recentWorkflows';
import { setStartPick, startPick, startPreselection } from '../lib/startSession';
import { useLaunchableWorkflows } from '../lib/useLaunchableWorkflows';
import { useStepResolver } from '../lib/useStepResolver';
import { WorkflowCards } from './WorkflowCards';
import { isHeld, workflowReviewItems } from './workflow/UntrustedReview';

/** The ask card is narrower than the new-session view: four across from 560px, two on a phone. */
const COLS = { base: 1, '240px': 2, '560px': 4 };
const BROWSE_HEIGHT = 320;

/** The library of the machine the session runs on; a user's own workflows from another one do not travel here. */
function useSessionLibrary(sessionId: string): { own: WorkflowDef[]; foreign: WorkflowDef[] } {
  const { workflows, foreignWorkflows } = useLaunchableWorkflows();
  const remote = useStore((s) => {
    const deviceId = s.sessionMachine[sessionId];
    return deviceId && deviceId !== s.primaryDeviceId ? s.machines[deviceId]?.view : undefined;
  });
  // Someone else's recipe runs under a permission ceiling a workflow step could exceed.
  const chatOnly = useStore((s) => !!s.sessions[sessionId]?.permissionCeiling);
  return useMemo(() => {
    if (chatOnly) return { own: [], foreign: [] };
    if (!remote) return { own: workflows, foreign: foreignWorkflows };
    const ids = new Set(remote.workflows.map((w) => w.id));
    return { own: remote.workflows, foreign: remote.sharedWorkflows.filter((w) => !ids.has(w.id)) };
  }, [chatOnly, remote, workflows, foreignWorkflows]);
}

/**
 * How the offered session would start. The selection and the order of recent
 * workflows are taken once, as the card appears: a sync must not move either
 * under the user's cursor.
 */
export function useStartWith(sessionId: string, data: PermissionRequestData) {
  const { own, foreign } = useSessionLibrary(sessionId);
  const { lookup } = useStepResolver();
  const all = useMemo(() => [...own, ...foreign], [own, foreign]);
  // The bridge refuses to run content this machine has not reviewed.
  const held = useCallback(
    (w: WorkflowDef) => workflowReviewItems(w, lookup, '').some((item) => isHeld(item.mark)),
    [lookup],
  );
  const [recent] = useState(() => {
    const { sessions, projects, projectKeys } = useStore.getState();
    const cwd = sessions[sessionId]?.cwd;
    const project = projects.find((p) => !!cwd && projectPaths(p).includes(cwd)) ?? null;
    return recentWorkflows(project ? sessionsInProject(sessions, projectKeys, project) : Object.values(sessions), all);
  });
  const [picked, setPicked] = useState<string | null>(() => {
    const before = startPick(data.requestId);
    if (before !== undefined) return before;
    return startPreselection(
      all.filter((w) => !held(w)),
      {
        suggested: data.input.workflow,
        current: useStore.getState().sessions[sessionId]?.workflow?.workflowId,
        recent: recent.map((r) => r.def.id),
      },
    );
  });
  // Deleted, or held back, while the card was up: show and send a chat instead.
  const selected = all.find((w) => w.id === picked && !held(w));
  const workflowId = selected?.id ?? null;
  useEffect(() => setStartPick(data.requestId, workflowId), [data.requestId, workflowId]);
  return { own, foreign, all, held, recent, selected, workflowId, pick: setPicked };
}

export function StartWithPicker({
  state,
  docked,
  chatNote = 'Same settings',
}: {
  state: ReturnType<typeof useStartWith>;
  docked?: boolean;
  /** What a chat would start on. */
  chatNote?: string;
}) {
  const { own, foreign, all, held, recent, selected, workflowId, pick } = state;
  const [browsing, setBrowsing] = useState(false);
  return (
    <WorkflowCards
      own={own}
      foreign={foreign}
      shown={workflowCards(
        recent.filter((r) => all.some((w) => w.id === r.def.id)),
        all,
        selected,
      )}
      lastRun={new Map(recent.map((r) => [r.def.id, r.lastRunAt]))}
      selectedId={workflowId}
      browsing={browsing}
      onBrowsing={setBrowsing}
      onChat={() => pick(null)}
      onPick={(_, def) => pick(def.id)}
      isDisabled={held}
      label="Start with"
      chatNote={chatNote}
      recentCols={COLS}
      // Docked on a phone, the whole card scrolls already.
      browseHeight={docked ? undefined : BROWSE_HEIGHT}
    />
  );
}
