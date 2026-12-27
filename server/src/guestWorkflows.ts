import path from 'node:path';
import type {
  PlanAllowAllScope,
  ClientMessage,
  InlineStep,
  PermissionMode,
  SessionMeta,
  SocketAccess,
  StepDef,
  WorkflowDef,
} from '@lines/shared';
import {
  authorizeMessage,
  formatWorkflowIssues,
  isLinesSession,
  isPrivateStudioWorkflow,
  isStepRef,
  normalizeRootPath,
  projectRoots,
  usesStudioRenderer,
  validateWorkflow,
} from '@lines/shared';
import { isRealInside } from './autoGuard.ts';
import { startSessionInput } from './sessions.ts';
import type { UserContext } from './userContext.ts';
import { findRunnableWorkflow, startSessionCwd } from './workflowCommands.ts';

/** The workflow fields of a guest's `hello`. */
export interface GuestLibrary {
  workflows: WorkflowDef[];
  sharedWorkflows: WorkflowDef[];
  steps: StepDef[];
  sharedSteps: StepDef[];
  pinnedSteps: StepDef[];
}

const EMPTY_LIBRARY: GuestLibrary = {
  workflows: [],
  sharedWorkflows: [],
  steps: [],
  sharedSteps: [],
  pinnedSteps: [],
};

// A run freezes the workflow definition, including its prompts, on the session.
// The transcript can contain those prompts too. Protect both, even after a
// library rename or deletion. The coordinator is nobody's but the owner's either:
// it reads every project on this machine.
export function hiddenFromGuests(session?: SessionMeta): boolean {
  return isLinesSession(session) || isPrivateStudioWorkflow(session?.workflow?.def);
}

/** Recheck ids supplied by a guest independently of what the picker showed. */
export function targetsPrivateWorkflow(ctx: UserContext, msg: ClientMessage): boolean {
  if ('sessionId' in msg && msg.sessionId && hiddenFromGuests(ctx.sessions.get(msg.sessionId))) return true;
  if (!('workflowId' in msg) || !msg.workflowId) return false;
  return ctx.workflows.list().some((w) => w.id === msg.workflowId && isPrivateStudioWorkflow(w));
}

/**
 * What of the host's workflow library a guest's `hello` carries.
 *
 * A machine guest who may create sessions gets the host's launchable library.
 * An unpublished film workflow and its runs stay with their owner.
 *
 * Every other guest gets only the workflows attached to sessions they can see,
 * so the stepper renders; the rest of the library is none of their business.
 */
export function guestLibrary(ctx: UserContext, access: SocketAccess, sessions: SessionMeta[]): GuestLibrary {
  if (access.scope === 'owner') return EMPTY_LIBRARY;
  const allowed = (record: WorkflowDef | StepDef) => !isPrivateStudioWorkflow(record);
  if (access.scope === 'machine' && access.caps.createSessions) {
    return {
      workflows: ctx.workflows.list().filter(allowed),
      sharedWorkflows: ctx.workflows.listShared().filter(allowed),
      steps: ctx.workflows.listSteps().filter(allowed),
      sharedSteps: ctx.workflows.listSharedSteps().filter(allowed),
      pinnedSteps: ctx.workflows.listPinnedSteps().filter(allowed),
    };
  }
  // A snapshot carries its own step list; only legacy library-backed runs need the row.
  const ids = new Set(sessions.filter((s) => s.workflow && !s.workflow.def).map((s) => s.workflow!.workflowId));
  // A library snapshot keeps its pinned steps as refs, so those versions are still needed.
  const defs = sessions.flatMap((s) => (s.workflow?.def && allowed(s.workflow.def) ? [s.workflow.def] : []));
  const visible = (w: WorkflowDef) => ids.has(w.id) && allowed(w);
  const workflows = ids.size ? ctx.workflows.list().filter(visible) : [];
  const sharedWorkflows = ids.size ? ctx.workflows.listShared().filter(visible) : [];
  // Just the step versions those workflows pin, so their refs resolve.
  const refs = [...workflows, ...sharedWorkflows, ...defs].flatMap((w) => w.steps.filter(isStepRef));
  if (!workflows.length && !sharedWorkflows.length && !refs.length) return EMPTY_LIBRARY;
  const pinned = (s: StepDef) =>
    allowed(s) && refs.some((r) => r.ownerId === s.ownerId && r.stepId === s.id && r.version === s.version);
  return {
    workflows,
    sharedWorkflows,
    steps: [],
    sharedSteps: ctx.workflows.listSharedSteps().filter(pinned),
    pinnedSteps: ctx.workflows.listPinnedSteps().filter(pinned),
  };
}

/**
 * The permission mode a session (or a step) may actually take for this actor.
 * Without `setPermissionMode` a guest cannot pick one, at creation either — a
 * client-sent `bypassPermissions` would otherwise walk straight around the cap —
 * so it is clamped to the host's own new-session default.
 */
export function clampPermissionMode(ctx: UserContext, access: SocketAccess, mode: PermissionMode): PermissionMode {
  if (access.caps.setPermissionMode) return mode;
  return ctx.store.loadSettings()?.newSessionDefaults?.permissionMode ?? 'default';
}

/**
 * The extras a permission answer may carry for this actor.
 *
 * Approving or denying the card is what `approvePermissions` grants. What an
 * answer can *also* write is not an answer at all but a setting, and it is the
 * owner's: `alwaysAllow` widens this machine's allowlist for every future
 * session, `allowAsRead` records a plan-mode read rule the same way, and
 * `allowAll` stops the session asking. A guest clicking any of them gets the one-off approval and nothing more.
 */
export function permissionAnswerFor(
  access: SocketAccess,
  msg: { alwaysAllow?: boolean; allowAsRead?: boolean; allowAll?: PlanAllowAllScope },
): { alwaysAllow: boolean; allowAsRead: boolean; allowAll?: PlanAllowAllScope } {
  const owner = access.scope === 'owner';
  return {
    alwaysAllow: owner && msg.alwaysAllow === true,
    allowAsRead: owner && msg.allowAsRead === true,
    ...(owner && (msg.allowAll === 'step' || msg.allowAll === 'session') ? { allowAll: msg.allowAll } : {}),
  };
}

/**
 * May a guest start a session in `cwd`?
 *
 * A machine share lends the host's open projects — that is what the guest is
 * shown, and where their sessions belong. The cwd arrives from the guest's
 * browser, though, and without this check `/` or the host's home directory
 * would do just as well, putting every file on the machine one prompt away.
 * Compared after resolving symlinks on both sides, so a link inside a project
 * cannot carry the session out of it. The owner may open anything.
 */
export function guestCwdAllowed(ctx: UserContext, access: SocketAccess, cwd: string): boolean {
  if (access.scope === 'owner') return true;
  const dir = normalizeRootPath(cwd);
  if (!dir || !path.isAbsolute(dir)) return false;
  // The same containment the guard and the file routes use: inside as written
  // and once links are followed, with a path that climbs (`..`) never counting.
  return isRealInside(ctx.store.loadProjects().flatMap((p) => projectRoots(p)), dir);
}

/**
 * Why this actor may not accept a `start_session` card, or null when they may.
 *
 * Accepting creates a session and sends its first prompt, so `approvePermissions`
 * is not enough: it takes what `createSession` and an unheld prompt take, in a
 * folder a guest may start in, with a workflow a guest may run. The workflow is
 * the one that would really start: the pick, or the agent's suggestion without one.
 */
export function startSessionRefusal(
  ctx: UserContext,
  access: SocketAccess,
  parent: SessionMeta,
  input: Record<string, unknown>,
  startWith: unknown,
): string | null {
  if (access.scope === 'owner') return null;
  const cwd = startSessionCwd(ctx, parent);
  const create: Extract<ClientMessage, { type: 'createSession' }> = {
    type: 'createSession',
    name: '',
    cwd,
    model: parent.model,
    permissionMode: parent.permissionMode,
  };
  const verdict = authorizeMessage(create, access);
  if (!verdict.ok) return verdict.reason;
  if (!access.caps.prompt || access.caps.promptNeedsApproval) {
    return 'Your prompts need the owner’s approval, so only they can start this session.';
  }
  if (!guestCwdAllowed(ctx, access, cwd)) {
    return 'A shared session can only be started inside one of the host’s open projects.';
  }
  const ref = (startSessionInput(input, startWith) ?? input).workflow;
  const workflow = typeof ref === 'string' && ref ? findRunnableWorkflow(ctx, ref) : undefined;
  if (workflow && targetsPrivateWorkflow(ctx, { ...create, workflowId: workflow.id })) {
    return 'This workflow or session is unavailable.';
  }
  return null;
}

/**
 * Check a guest's own workflow before it runs on this machine, and clamp its
 * steps' permission modes the way the session's is. It must be self-contained —
 * a `ref` would resolve against this machine's step library, not the guest's —
 * and pass the same validation the editor applies, Claude-only steps included.
 */
export function prepareInlineWorkflow(
  ctx: UserContext,
  access: SocketAccess,
  def: WorkflowDef,
): { ok: true; def: WorkflowDef } | { ok: false; reason: string } {
  if (!access.caps.manageWorkflow) {
    return { ok: false, reason: 'Only a collaborator can run a workflow here.' };
  }
  if (!def || typeof def.id !== 'string' || !def.id || !Array.isArray(def.steps)) {
    return { ok: false, reason: 'That workflow is malformed.' };
  }
  if (def.steps.some(isStepRef)) {
    return { ok: false, reason: 'That workflow has a shared step that could not be inlined.' };
  }
  // Older clients could send a complete starter, including a claimed owner or
  // published flag. Only the bridge's own library can supply this workflow.
  if (usesStudioRenderer(def)) {
    return { ok: false, reason: 'Choose a saved workflow from this machine’s library.' };
  }
  // A backstop, not the gate: the guest's own machine is the one that can tell
  // whether this content was verified, and the browser refuses to send it when it
  // was not. A def or step still carrying a mark is one it sent anyway — an older
  // client, say — and nothing about this machine can vouch for it instead.
  if (def.untrusted || (def.steps as (InlineStep & { untrusted?: unknown })[]).some((step) => step.untrusted)) {
    return {
      ok: false,
      reason: 'That workflow has content its owner’s machine has not verified. Review it there first.',
    };
  }
  const issues = validateWorkflow(
    def.name,
    (def.steps as InlineStep[]).map((step) => ({ isRef: false, content: step })),
    { strictModel: true },
  );
  if (issues.length) return { ok: false, reason: formatWorkflowIssues(issues) };
  return {
    ok: true,
    def: {
      ...def,
      steps: (def.steps as InlineStep[]).map((step) => ({
        ...step,
        permissionMode: clampPermissionMode(ctx, access, step.permissionMode),
      })),
    },
  };
}
