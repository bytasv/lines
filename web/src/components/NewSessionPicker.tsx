import { useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Anchor,
  Group,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconGitBranch } from '@tabler/icons-react';
import type { SessionMeta, WorkflowDef, WorkflowStepOverride } from '@lines/shared';
import { findWorktree, providerForModel } from '@lines/shared';
import { activeGroupKey, prefsFor, projectAt, sessionsInProject, useStore } from '../store';
import { useCanOnSession, useIsGuestOnSession, useSessionMachine } from '../lib/can';
import { connectionStarters, type ConnectionStarters } from '../lib/connectionStarters';
import { recentWorkflows, workflowCards } from '../lib/recentWorkflows';
import { sameStepOrder } from '../lib/stepOverrides';
import { useLaunchableWorkflows } from '../lib/useLaunchableWorkflows';
import { useCreateSession, useSetPendingWorkflow, useWorktreePref } from '../lib/useCreateSession';
import { send } from '../ws';
import { McpLogo } from './McpToolLabel';
import { RECENT_COLS, WorkflowCards } from './WorkflowCards';
import cardStyles from './WorkflowCards.module.css';
import { WorkflowAgentGuideLink } from './workflow/WorkflowAgentGuide';
import { WorkflowRunModal } from './workflow/WorkflowRunModal';
import styles from './NewSessionPicker.module.css';

/** Connection cards shown before "Show N more". */
const CONNECTIONS_SHOWN = 4;

/**
 * What an empty session shows while nothing has been sent: it is a bare session
 * by default, and picking a workflow here attaches it (`setPendingWorkflow`) to
 * wait for the first prompt, as a workflow chosen at create would. The composer
 * below stays the way to start either.
 */
export function NewSessionPicker({
  session,
  onEditWorkflows,
  onManageConnections,
}: {
  session: SessionMeta;
  onEditWorkflows: () => void;
  onManageConnections: () => void;
}) {
  const canCreate = useCanOnSession(session.id, 'createSessions');
  const canTune = useCanOnSession(session.id, 'setModel');
  const isGuest = useIsGuestOnSession(session.id);
  const launchable = useLaunchableWorkflows();
  const sessions = useStore((s) => s.sessions);
  const projectKeys = useStore((s) => s.projectKeys);
  const projects = useStore((s) => s.projects);
  const activeProject = useStore((s) => s.activeProject);
  const prefsKey = useStore(activeGroupKey);
  const sessionPrefs = useStore((s) => s.sessionPrefs);
  const legacySidebarMode = useStore((s) => s.sidebarMode);
  const setPending = useSetPendingWorkflow();
  const requestComposerFocus = useStore((s) => s.requestComposerFocus);
  const [browsing, setBrowsing] = useState(false);
  const [tuning, setTuning] = useState<WorkflowDef | null>(null);
  const worktreePending = useStore((s) => s.worktreePending);
  const pendingCreate = useStore((s) => s.pendingCreate);
  const [, setWorktreePref] = useWorktreePref();
  const createSession = useCreateSession();

  const recent = useMemo(() => {
    const project = projectAt(projects, activeProject);
    const inProject = project ? sessionsInProject(sessions, projectKeys, project) : Object.values(sessions);
    const fallback = prefsFor({ sessionPrefs, sidebarMode: legacySidebarMode }, prefsKey).newSessionChoice;
    return recentWorkflows(
      inProject.filter((s) => s.id !== session.id),
      launchable.all,
      3,
      fallback || undefined,
    );
  }, [sessions, projectKeys, projects, activeProject, launchable.all, sessionPrefs, legacySidebarMode, prefsKey, session.id]);

  if (!canCreate) return null;

  const selectedId = session.workflow?.workflowId ?? null;
  const selectedWorkflow = selectedId
    ? (launchable.all.find((w) => w.id === selectedId) ?? session.workflow?.def)
    : undefined;
  const shownWorkflows = workflowCards(recent, launchable.all, selectedWorkflow);
  const lastRun = new Map(recent.map((r) => [r.def.id, r.lastRunAt]));

  const pick = (def: WorkflowDef, stepOverrides?: (WorkflowStepOverride | null)[]) => {
    if (setPending(session.id, def.id, stepOverrides)) requestComposerFocus(session.id);
  };
  const bare = () => {
    if (selectedId) setPending(session.id, null);
    requestComposerFocus(session.id);
  };

  /**
   * The working directory is the session's identity and is never rewritten, so
   * moving a fresh session into (or out of) a work tree re-creates it there with
   * the same choices, and drops this one once the new one is on screen. The
   * switch is also the project's default for the next new session.
   */
  const worktree = findWorktree(projects, session.cwd);
  const setWorktree = (on: boolean) => {
    setWorktreePref(on);
    const wf = session.workflow;
    // Only a tree Lines cut for this very session, still unbranched, goes with it.
    const own =
      worktree?.worktree.createdByLines && worktree.worktree.sessionId === session.id && !worktree.worktree.branch;
    createSession(wf?.workflowId, {
      worktree: on,
      ...(wf
        ? { stepOverrides: wf.stepOverrides }
        : { model: session.model, permissionMode: session.permissionMode, reasoningEffort: session.reasoningEffort }),
      replaces: {
        sessionId: session.id,
        ...(own ? { worktree: { project: worktree.project.path, path: worktree.worktree.path } } : {}),
      },
    });
  };
  /** This run's copy of the picked workflow: a library edit since, or an accepted step update, tells them apart. */
  const snapshot = session.workflow?.def;
  const onCard = (e: ReactMouseEvent, def: WorkflowDef) => {
    if (canTune && (e.metaKey || e.ctrlKey)) {
      setTuning(def);
      return;
    }
    // Picking it again would drop this run's changes. Only steps that moved in the
    // library since are worth that: the changes no longer fit them.
    const live = launchable.resolveWorkflow(def.id) ?? def;
    if (def.id === selectedId && (!snapshot || sameStepOrder(live, snapshot))) {
      requestComposerFocus(session.id);
      return;
    }
    pick(def);
  };
  const tuningPicked = tuning?.id === selectedId;

  const own = [...launchable.workflows, ...launchable.ownWorkflows];
  const total = launchable.all.length;

  return (
    <ScrollArea className={styles.scroll} scrollbars="y" styles={{ content: { display: 'block' } }}>
      <Stack gap={18} pb="md" className={`${styles.body} lines-transcript-column`}>
        <div className={styles.header}>
          <div className={styles.titles}>
            <Text className={styles.title}>How do you want to start?</Text>
            <Group gap="sm" style={{ rowGap: 6 }}>
              <Text fz={12} c="dimmed">
                Chat directly or start a workflow with your first message.
              </Text>
              {!isGuest && <WorkflowAgentGuideLink onClick={onEditWorkflows} />}
            </Group>
          </div>
          {/* Cutting a work tree runs git on the host's disk: the host's call only. */}
          {!isGuest && (
            <Tooltip
              label={
                <>
                  <Text size="xs" fw={600}>
                    Run in a git worktree
                  </Text>
                  <Text size="xs">
                    Lines checks out a separate copy of the repo on a new branch for this session. Its changes stay
                    off your current checkout until you merge them.
                  </Text>
                </>
              }
              multiline
              w={260}
              position="bottom-end"
              openDelay={250}
            >
              <div className={styles.worktree} data-on={worktree ? true : undefined}>
                <IconGitBranch size={14} className={styles.worktreeIcon} />
                {worktreePending && <Loader size={12} />}
                <Switch
                  size="xs"
                  label="Worktree"
                  labelPosition="left"
                  classNames={{ label: styles.worktreeLabel }}
                  checked={!!worktree}
                  disabled={worktreePending || pendingCreate}
                  onChange={(e) => setWorktree(e.currentTarget.checked)}
                />
              </div>
            </Tooltip>
          )}
        </div>
        {total === 0 ? (
          <Text size="sm" c="dimmed">
            No workflows yet. Send a prompt to start a chat.
          </Text>
        ) : (
          <WorkflowCards
            resolveWorkflow={launchable.resolveWorkflow}
            own={own}
            foreign={launchable.foreignWorkflows}
            shown={shownWorkflows}
            lastRun={lastRun}
            selectedId={selectedId}
            browsing={browsing}
            onBrowsing={setBrowsing}
            onChat={bare}
            onPick={onCard}
            label="Workflows"
            chatNote="Use composer settings"
            onSettings={canTune ? setTuning : undefined}
            changed={session.workflow?.stepOverrides?.filter(Boolean).length}
          />
        )}
        {!(browsing && total > 0) && <ConnectionsSection session={session} onManage={onManageConnections} />}
      </Stack>
      {tuning && (
        <WorkflowRunModal
          key={tuning.id}
          opened
          workflow={(tuningPicked && snapshot) || (launchable.resolveWorkflow(tuning.id) ?? tuning)}
          initialOverrides={tuningPicked ? session.workflow?.stepOverrides : undefined}
          confirmLabel={tuningPicked ? 'Apply' : 'Use workflow'}
          onConfirm={(stepOverrides) => {
            if (tuningPicked) send({ type: 'setWorkflowStepOverrides', sessionId: session.id, stepOverrides });
            else pick(tuning, stepOverrides);
          }}
          onClose={() => setTuning(null)}
        />
      )}
    </ScrollArea>
  );
}

/**
 * The machine's MCP connections, each with things to do. An action only fills
 * the composer: the user finishes the prompt and sends it.
 */
function ConnectionsSection({ session, onManage }: { session: SessionMeta; onManage: () => void }) {
  const connections = useStore((s) => s.mcpConnections);
  const isGuest = useIsGuestOnSession(session.id);
  // The list is the primary machine's: another machine's session runs with its own.
  const { isRemote } = useSessionMachine(session.id);
  // Conversation mode has no composer on screen to fill.
  const inConversation = useStore((s) => s.conversation?.sessionId === session.id);
  const fillComposer = useStore((s) => s.fillComposer);
  const [showAll, setShowAll] = useState(false);
  const openai = providerForModel(session.model) === 'openai';
  const cards = useMemo(() => connectionStarters(connections, openai), [connections, openai]);

  if (isGuest || isRemote || inConversation || cards.length === 0) return null;

  const start = (text: string) => {
    // Sent directly: `useSetPendingWorkflow` would also clear the project's default
    // workflow. A detach that did not go out must not leave a prompt that would
    // start the workflow.
    if (session.workflow && !send({ type: 'setPendingWorkflow', sessionId: session.id, workflowId: null })) return;
    // Every connection's prompts, whatever the model: the one in the composer may
    // be from before a model switch.
    const all = connectionStarters(connections, false).flatMap((c) => c.starters.map((s) => s.text));
    fillComposer(session.id, text, all);
  };
  const shown = showAll ? cards : cards.slice(0, CONNECTIONS_SHOWN);
  const hidden = cards.length - shown.length;

  return (
    <Stack gap={12}>
      <Group justify="space-between">
        <Text className={cardStyles.sectionLabel}>Connections</Text>
        <Anchor component="button" className={cardStyles.browse} onClick={onManage}>
          Manage connections →
        </Anchor>
      </Group>
      <SimpleGrid type="container" cols={RECENT_COLS} spacing={10}>
        {shown.map((c) => (
          <ConnectionCard key={c.id} connection={c} onStart={start} />
        ))}
      </SimpleGrid>
      {hidden > 0 && (
        <Anchor component="button" className={`${cardStyles.browse} ${styles.showMore}`} onClick={() => setShowAll(true)}>
          Show {hidden} more
        </Anchor>
      )}
    </Stack>
  );
}

function ConnectionCard({
  connection,
  onStart,
}: {
  connection: ConnectionStarters;
  onStart: (text: string) => void;
}) {
  return (
    <div className={styles.connection} role="group" aria-label={connection.label}>
      <div className={styles.connectionHead}>
        <McpLogo server={connection.logo} size={16} />
        <Text fz={12} lh="16px" fw={600} truncate title={connection.label}>
          {connection.label}
        </Text>
      </div>
      {connection.starters.map((s) => (
        <button
          key={s.label}
          type="button"
          className={styles.starter}
          title={s.text.trim()}
          onClick={() => onStart(s.text)}
        >
          <span className={styles.starterLabel}>{s.label}</span>
          <span className={styles.starterArrow} aria-hidden>
            →
          </span>
        </button>
      ))}
    </div>
  );
}
