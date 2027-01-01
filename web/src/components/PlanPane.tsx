/**
 * A session's plan: beside the chat on a desktop (PlanPane), over it on a phone
 * (PhonePlan), and docked above a phone's composer while it waits (PlanDock). The
 * chat is the session's own; a question about the plan is asked there.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Menu, Modal, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown, IconFileText } from '@tabler/icons-react';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { useSessionOwner } from '../lib/can';
import { useFileContent } from '../lib/files';
import { pendingPermissions } from '../lib/pendingPermissions';
import { permissionModeLabel } from '../lib/permissionModes';
import { askAboutPlan, replyInChat, usePlanActions } from '../lib/planActions';
import { closePhonePlan, openPlan, readPlan, usePhonePlanOpen, usePlanReading } from '../lib/sessionPane';
import { PLAN_STATE_LABEL, shortPlan, type SessionPlan } from '../lib/sessionPlans';
import { readPlanComments, useStore } from '../store';
import { AskCard, AskFooter, AskHeader, askStyles } from './AskCard';
import { CommentablePlan, PlanCommentList, usePlanComments } from './CommentablePlan';
import cs from './Composer.module.css';
import { PaneColumn, PaneFooter, PaneToggles } from './PaneSplit';
import { TapGuard } from './PermissionPrompt';
import { PHONE_PALETTE, PhoneBar } from './PhoneBar';
import styles from './PlanPane.module.css';
import { QuickAnswer } from './QuickAnswer';

/** The Plan switch: like Design's, it ends the chat's title row, or heads the open pane's. */
export function PlanToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <Tooltip label={open ? 'Close the plan' : 'Open the plan beside the chat'} withArrow openDelay={500}>
      <Button
        size="compact-xs"
        variant={open ? 'light' : 'subtle'}
        color={open ? undefined : 'gray'}
        c={open ? undefined : 'dimmed'}
        aria-pressed={open}
        leftSection={<IconFileText size={13} />}
        onClick={onClick}
      >
        Plan
      </Button>
    </Tooltip>
  );
}

/** The plan being read: an older one that was picked, else the latest. */
function useShownPlan(sessionId: string, plans: SessionPlan[]): { shown: SessionPlan; latest: SessionPlan } {
  const reading = usePlanReading(sessionId);
  const latest = plans[plans.length - 1];
  return { shown: plans.find((p) => p.requestId === reading) ?? latest, latest };
}

/** Which plan this is, and the session's others, newest first. */
function Versions({ sessionId, plans, phone }: { sessionId: string; plans: SessionPlan[]; phone?: boolean }) {
  const { shown, latest } = useShownPlan(sessionId, plans);
  return (
    <Menu
      position={phone ? 'bottom-end' : 'bottom-start'}
      offset={6}
      withinPortal
      classNames={{ dropdown: `${cs.palette} ${cs.menu} ${styles.versions}`, item: cs.menuItem, itemLabel: styles.versionRow }}
    >
      <Menu.Target>
        <UnstyledButton className={styles.version} data-phone={phone || undefined} aria-label="Plans in this session">
          {shown === latest ? 'Latest' : `Plan ${plans.indexOf(shown) + 1} of ${plans.length}`}
          <IconChevronDown size={12} />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <div className={cs.menuLabel}>Plans in this session</div>
        {[...plans].reverse().map((p) => (
          <Menu.Item key={p.requestId} onClick={() => readPlan(sessionId, p === latest ? null : p.requestId)}>
            <div className={cs.menuRow}>
              <span className={`${cs.menuItemLabel} ${styles.versionLabel}`}>
                <span className={styles.versionTitle}>{p.title}</span>
                {p === shown && <IconCheck size={12} />}
              </span>
              <span className={cs.menuItemHint}>{PLAN_STATE_LABEL[p.state]}</span>
            </div>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * What a plan says now. Only the latest reads its file, again whenever a turn ends or its
 * side chat changed it: an older one may share that file, and shows what was proposed.
 */
function usePlanText(plan: SessionPlan, latest: boolean, running: boolean): string {
  const [turn, setTurn] = useState(0);
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) setTurn((n) => n + 1);
    was.current = running;
  }, [running]);
  const edits = (plan.planChat ?? []).filter((e) => e.role === 'answer' && e.planEdited).length;
  const reads = latest || !plan.text.trim();
  const { content } = useFileContent(reads ? plan.planPath : undefined, turn * 1000 + edits);
  // The text there is stays up while the file is read again, and if that fails.
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (content !== null) setText(content);
  }, [content]);
  return (reads ? text : null) ?? plan.text;
}

/** One plan with its comments and what it asks for. Mounted per plan. */
function PlanReview({
  session,
  plan,
  latest,
  bar,
  phone,
}: {
  session: SessionMeta;
  plan: SessionPlan;
  latest: boolean;
  /** Where in the pane's row of controls the switch to the whole text goes. A phone has it under the short version. */
  bar?: HTMLElement | null;
  phone?: boolean;
}) {
  const sessionId = session.id;
  const text = usePlanText(plan, latest, session.status === 'running');
  const waiting = plan.state === 'waiting';
  const actions = usePlanActions(sessionId, plan);
  const review = usePlanComments(sessionId, plan.requestId, waiting);
  const { comments } = review;
  const owner = useSessionOwner(sessionId);
  // Conversation mode has no message box to attach a passage to.
  const talking = useStore((s) => s.conversation?.sessionId === sessionId);
  // Quick view: the plan's short version, with the whole text and its comments under "Full plan".
  const quickReplies = useStore((s) => s.quickReplies);
  const quick = quickReplies ? shortPlan(plan, text) : undefined;
  const [full, setFull] = useState(false);
  const toggleFull = () => setFull((v) => !v);

  // Which comment's passage to emphasize: the one being rewritten, else the one pointed at.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const emphasized = editingId ?? activeId;
  // Pointing only highlights; a click scrolls there. The nonce makes a second click a new request.
  const [scrollRequest, setScrollRequest] = useState<{ id: string; nonce: number } | null>(null);

  const reply = phone && actions.mayWrite && !session.readOnly && (
    <UnstyledButton className={cs.ghostButton} onClick={() => replyInChat(sessionId)}>
      Reply
    </UnstyledButton>
  );
  const sendComments = comments.length > 0 && waiting && actions.mayWrite && (
    <UnstyledButton
      className={cs.ghostButton}
      disabled={actions.busy}
      onClick={() => {
        if (!actions.sendComments(comments)) return;
        review.clear();
        closePhonePlan();
      }}
    >
      Send {comments.length} comment{comments.length === 1 ? '' : 's'}
    </UnstyledButton>
  );
  // A mode picked while the card waits is held until it is answered, so say where approving lands.
  const lands = plan.pending && session.permissionMode !== 'plan' ? permissionModeLabel(session.permissionMode) : null;
  const says = !waiting
    ? PLAN_STATE_LABEL[plan.state]
    : !actions.mayApprove
      ? `Waiting for ${owner?.name ?? owner?.email ?? 'the owner'} to approve this`
      : actions.canApprove
        ? `Plan ready${lands ? ` · continues in ${lands}` : ''}`
        : PLAN_STATE_LABEL.waiting;

  return (
    <>
      {quick &&
        bar &&
        createPortal(
          <UnstyledButton className={`${styles.version} ${styles.full}`} aria-expanded={full} onClick={toggleFull}>
            Full plan
            <IconChevronDown size={12} />
          </UnstyledButton>,
          bar,
        )}
      <div className={styles.scroll} data-testid="plan-text">
        <div className={styles.column} data-quick={quick ? '' : undefined}>
          {quick && (
            <div className={styles.quick}>
              <QuickAnswer
                plan="whole"
                quick={quick}
                fullLabel={phone ? 'Full plan' : undefined}
                open={full}
                onToggle={toggleFull}
              />
            </div>
          )}
          {(!quick || full) && (
            <>
              <CommentablePlan
                sessionId={sessionId}
                text={text}
                readOnly={!waiting || !actions.mayWrite}
                onAdd={review.add}
                comments={comments}
                activeId={emphasized}
                onHover={setActiveId}
                onEditComment={review.update}
                onDeleteComment={review.remove}
                scrollRequest={scrollRequest}
                fz={phone ? undefined : 'md'}
                onAsk={
                  actions.mayWrite && !session.readOnly && !talking ? (quote) => askAboutPlan(sessionId, quote) : undefined
                }
              />
              <PlanCommentList
                sessionId={sessionId}
                comments={comments}
                activeId={emphasized}
                onActive={setActiveId}
                onEditing={setEditingId}
                onUpdate={review.update}
                onRemove={review.remove}
                onReveal={(id) => setScrollRequest((r) => ({ id, nonce: (r?.nonce ?? 0) + 1 }))}
              />
            </>
          )}
        </div>
      </div>
      <PaneFooter says={says} phone={phone}>
        {!latest ? (
          <UnstyledButton className={cs.ghostButton} onClick={() => readPlan(sessionId, null)}>
            Back to latest
          </UnstyledButton>
        ) : (
          waiting && (
            <>
              {sendComments || reply}
              {actions.canApprove && (
                <UnstyledButton
                  className={`${cs.primaryButton} ${askStyles.planButton}`}
                  disabled={actions.busy}
                  onClick={() => actions.approve(comments)}
                >
                  Approve
                </UnstyledButton>
              )}
            </>
          )
        )}
      </PaneFooter>
    </>
  );
}

/** The plan beside the chat: its switch and versions over its text, and its approval under it. */
export function PlanPane({
  session,
  plans,
  designToggle,
  onClose,
}: {
  session: SessionMeta;
  /** At least one. */
  plans: SessionPlan[];
  /** The Design switch, after this pane's own, when the session has a design. */
  designToggle?: ReactNode;
  onClose: () => void;
}) {
  const { shown, latest } = useShownPlan(session.id, plans);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  return (
    <PaneColumn
      sessionId={session.id}
      controls={
        <>
          <PaneToggles>
            <PlanToggle open onClick={onClose} />
            {designToggle}
          </PaneToggles>
          <Versions sessionId={session.id} plans={plans} />
          <span ref={setBar} className={styles.barEnd} />
        </>
      }
    >
      <PlanReview key={shown.requestId} session={session} plan={shown} latest={shown === latest} bar={bar} />
    </PaneColumn>
  );
}

/**
 * The plan over a phone's chat. Once opened it stays mounted, hidden, so its scroll, a
 * half-typed comment and the selection are there when it is opened again.
 */
export function PhonePlan({ session, plans }: { session: SessionMeta; plans: SessionPlan[] }) {
  const open = usePhonePlanOpen(session.id);
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  // The session goes from the screen: its plan does too.
  useEffect(() => closePhonePlan, []);
  const { shown, latest } = useShownPlan(session.id, plans);
  if (!opened) return null;
  return (
    <Modal.Root
      opened={open}
      onClose={closePhonePlan}
      fullScreen
      keepMounted
      lockScroll={false}
      // Reply and Ask put the focus in the message box themselves.
      returnFocus={false}
      transitionProps={{ transition: 'fade', duration: 160 }}
      classNames={{ content: `${PHONE_PALETTE} ${styles.screen}` }}
    >
      <Modal.Content aria-label="Plan" data-testid="phone-plan">
        <PhoneBar up={{ label: 'Back to the chat', go: closePhonePlan }} title="Plan" meta={session.name}>
          <Versions sessionId={session.id} plans={plans} phone />
        </PhoneBar>
        <div className={styles.sheet}>
          <PlanReview key={shown.requestId} session={session} plan={shown} latest={shown === latest} phone />
        </div>
      </Modal.Content>
    </Modal.Root>
  );
}

/** The latest plan while it waits, above a phone's composer. Another pending ask comes first. */
export function PlanDock({
  sessionId,
  plan,
  events,
}: {
  sessionId: string;
  plan: SessionPlan | undefined;
  events: TranscriptEvent[] | undefined;
}) {
  const { mayApprove, canApprove, busy, approve } = usePlanActions(sessionId, plan);
  const owner = useSessionOwner(sessionId);
  const quickReplies = useStore((s) => s.quickReplies);
  const { content } = useFileContent(quickReplies && plan?.quick ? plan.planPath : undefined);
  if (plan?.state !== 'waiting' || pendingPermissions(events ?? []).length > 0) return null;
  const quick = quickReplies ? shortPlan(plan, content ?? plan.text) : undefined;
  return (
    <div className={`lines-transcript-column ${styles.dock}`}>
      <TapGuard key={plan.requestId}>
        <AskCard phone testId="plan-card" label="Plan ready">
          {quick ? <QuickAnswer quick={quick} plan="brief" /> : <AskHeader mark="plan" title={plan.title} />}
          {!mayApprove && (
            <div className={askStyles.note}>
              Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to approve this.
            </div>
          )}
          <AskFooter>
            <UnstyledButton className={cs.ghostButton} onClick={() => openPlan(sessionId)}>
              Open plan
            </UnstyledButton>
            {canApprove && (
              <UnstyledButton
                className={`${cs.primaryButton} ${askStyles.planButton}`}
                disabled={busy}
                onClick={() => approve(readPlanComments(sessionId, plan.requestId))}
              >
                Approve
              </UnstyledButton>
            )}
          </AskFooter>
        </AskCard>
      </TapGuard>
    </div>
  );
}
