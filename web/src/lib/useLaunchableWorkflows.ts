import { useMemo } from 'react';
import { isPrivateStudioWorkflow, type WorkflowDef } from '@lines/shared';
import { useStore } from '../store';
import { inlineWorkflow } from './machines';

/** A user's own workflow on a shared machine travels inline. */
export type WorkflowLaunch = { ok: true; workflowDef?: WorkflowDef } | { ok: false; error: string };

/**
 * The workflows a new session (or the new-session picker) can run, split the
 * way the launch menus show them.
 *
 * On a shared machine `workflows` is the host's library, and the user's own
 * comes from their own machine's slice (when one is loaded). A workflow picked
 * from it runs on the host as an inline snapshot (see `createSession`).
 */
export function useLaunchableWorkflows() {
  const saved = useStore((s) => s.workflows);
  const sharedWorkflows = useStore((s) => s.sharedWorkflows);
  const access = useStore((s) => s.access);
  // Only library records are launchable. Older hosts may still send private records to guests.
  const workflows = useMemo(
    () => (access ? saved.filter((w) => !isPrivateStudioWorkflow(w)) : saved),
    [access, saved],
  );
  const hostProfile = useStore((s) => (s.access ? s.machines[s.primaryDeviceId ?? '']?.ownerProfile : null));
  const ownView = useStore((s) =>
    s.access ? Object.values(s.machines).find((m) => !m.view.access)?.view : undefined,
  );
  const hostName = access ? (hostProfile?.name ?? hostProfile?.email ?? 'Host') : null;
  // Resolve pins before offering a workflow on somebody else's machine. Keep
  // the refusal for stale selections so no prompt travels to the host.
  const { ownWorkflows, inlineById } = useMemo(() => {
    const ownWorkflows: WorkflowDef[] = [];
    const inlineById = new Map<string, ReturnType<typeof inlineWorkflow>>();
    if (ownView) {
      const onHost = new Set([...workflows, ...sharedWorkflows].map((w) => w.id));
      for (const w of ownView.workflows) {
        if (onHost.has(w.id)) continue;
        const result = inlineWorkflow(w, ownView.steps, ownView.pinnedSteps, ownView.sharedSteps);
        inlineById.set(w.id, result);
        if (result.ok || result.reason !== 'private') ownWorkflows.push(w);
      }
    }
    return { ownWorkflows, inlineById };
  }, [ownView, workflows, sharedWorkflows]);
  // An id present in both lists is owned — it must not also appear under
  // "Shared by others", where picking it would read as running someone else's.
  // On a shared machine "owned" covers the user's own library too.
  const foreignWorkflows = useMemo(
    () =>
      sharedWorkflows.filter(
        (s) => !workflows.some((w) => w.id === s.id) && !(ownView?.workflows ?? []).some((w) => w.id === s.id),
      ),
    [sharedWorkflows, workflows, ownView],
  );
  /** The def a launch of `workflowId` runs, for picking its per-step models. */
  const resolveWorkflow = (workflowId: string): WorkflowDef | undefined => {
    // An own workflow on a shared machine is tuned in its inlined form: its refs
    // do not resolve against the host's step library.
    const inlined = inlineById.get(workflowId);
    return (inlined?.ok ? inlined.def : null) ?? [...workflows, ...sharedWorkflows].find((w) => w.id === workflowId);
  };
  /** What to send for `workflowId`, or the reason it cannot be launched from here. */
  const launchFor = (workflowId: string): WorkflowLaunch => {
    const inlined = inlineById.get(workflowId);
    if (!inlined) return { ok: true };
    if (inlined.ok) return { ok: true, workflowDef: inlined.def };
    if (inlined.reason === 'private') {
      return { ok: false, error: 'Run this workflow from the library on your own machine.' };
    }
    return {
      ok: false,
      error:
        inlined.reason === 'unverified'
          ? 'Your machine has not verified everything this workflow runs. Review it there in Workflows first.'
          : 'One of this workflow’s shared steps is not available here.',
    };
  };
  /** Every workflow a launch can name, own first. */
  const all = useMemo(
    () => [...workflows, ...ownWorkflows, ...foreignWorkflows],
    [workflows, ownWorkflows, foreignWorkflows],
  );
  return { workflows, ownWorkflows, foreignWorkflows, hostName, all, resolveWorkflow, launchFor };
}
