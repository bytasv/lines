import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  ActionIcon,
  Avatar,
  Badge,
  Button,
  CloseButton,
  Group,
  Loader,
  Modal,
  Progress,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBolt,
  IconCheck,
  IconCloudOff,
  IconPaperclip,
  IconPencil,
  IconSend,
  IconWifiOff,
  IconX,
} from '@tabler/icons-react';
import type {
  Attachment,
  MentionValue,
  PendingSteer,
  PromptAttachment,
  QueuedPrompt,
  SessionMeta,
} from '@lines/shared';
import {
  canInterjectWith,
  CODEX_LIVE_STEER_MIN_VERSION,
  compareVersions,
  providerForModel,
  rootsForCwd,
  annotationsInWords,
  referencesOf,
  saidOf,
  annotationsAsList,
  isPictureMarks,
  pictureMarksInWords,
  type Annotation,
  withReferences,
} from '@lines/shared';
import { agentLabel, sessionCaps } from '../lib/capabilities';
import { mentionKindMeta, uniqueMentions } from '../lib/mentions';
import { withAttachedWords } from '../lib/attachedMentions';
import { DesignAnnotationsLine } from './annotate/AnnotationsLine';
import { AttachedAnnotationsLine } from './annotate/MarkedPicture';
import { useCan } from '../lib/can';
import { useIdentityResolver } from '../lib/identity';
import { viaLabel } from '../lib/lines';
import { isQueueFolded, wheelLeavesList } from '../lib/queueFold';
import { useStore } from '../store';
import type { SendingPrompt } from '../lib/sendingPrompts';
import type { QueuedPrompt as LocalQueuedPrompt } from '../store';
import { send } from '../ws';
import { fileToAttachment } from './Composer';
import { MentionInput } from './MentionInput';
import { AttachmentTile } from './Transcript';
import cs from './Composer.module.css';
import styles from './QueuedMessages.module.css';

/** Pixels per line for a wheel that reports lines (Firefox with a mouse). */
const WHEEL_LINE_PX = 16;

/** The transcript above a queue card: the nearest one going up from the card. */
function transcriptViewport(card: HTMLElement): HTMLElement | null {
  for (let el = card.parentElement; el; el = el.parentElement) {
    const viewport = el.querySelector<HTMLElement>('.lines-transcript-viewport');
    if (viewport) return viewport;
  }
  return null;
}

/**
 * Over a part of the card with nothing left to scroll, the wheel moves the
 * transcript instead of doing nothing.
 */
function forwardWheel(e: ReactWheelEvent<HTMLElement>) {
  // Ctrl-wheel is zoom, and a sideways swipe is not ours to turn into a scroll.
  if (e.ctrlKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  const card = e.currentTarget;
  const target = e.target as HTMLElement;
  // React bubbles events out of portals: the mention list and the image modal
  // are children here, but not on the card.
  if (!card.contains(target)) return;
  for (let el: HTMLElement | null = target; el && el !== card; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && !wheelLeavesList(e.deltaY, el)) return;
  }
  const viewport = transcriptViewport(card);
  if (!viewport) return;
  const unit =
    e.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? WHEEL_LINE_PX
      : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? viewport.clientHeight
        : 1;
  const deltaY = e.deltaY * unit;
  // Transcript stops following the stream only for a wheel inside its own
  // shell; a bare scrollBy would be pulled back to the bottom mid-turn.
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY }));
  viewport.scrollBy({ top: deltaY });
}

/**
 * The card every list here is drawn in: an optional header over rows that
 * scroll inside a fixed height. With `onToggle` the whole header is a button
 * that folds the list away; folded, the list stays mounted.
 */
function QueueCard({
  header,
  folded = false,
  onToggle,
  editing = false,
  listRef,
  children,
}: {
  header?: ReactNode;
  folded?: boolean;
  onToggle?: () => void;
  /** A row is an open editor: more height, and the header cannot fold it away. */
  editing?: boolean;
  listRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return (
    <div className={`${cs.palette} ${styles.slot} lines-transcript-column`}>
      <div className={styles.card} onWheel={forwardWheel}>
        {onToggle ? (
          <button
            type="button"
            className={styles.head}
            aria-expanded={!folded}
            aria-disabled={editing || undefined}
            onClick={editing ? undefined : onToggle}
          >
            {header}
          </button>
        ) : (
          header && <div className={styles.head}>{header}</div>
        )}
        <div className={styles.fold} data-folded={folded || undefined} inert={folded}>
          <div
            ref={listRef}
            className={styles.list}
            data-queue-list
            data-editing={editing || undefined}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Bring the whole of a row that just grew into its list, its top edge first. */
function revealInList(row: HTMLElement | null) {
  const list = row?.closest<HTMLElement>('[data-queue-list]');
  if (!row || !list) return;
  const box = row.getBoundingClientRect();
  const frame = list.getBoundingClientRect();
  if (box.top < frame.top) list.scrollTop += box.top - frame.top;
  else if (box.bottom > frame.bottom) {
    list.scrollTop += Math.min(box.bottom - frame.bottom, box.top - frame.top);
  }
}

/** One message on one line; clicking its text opens the whole of it. */
function QueueRow({
  lead,
  author,
  status,
  text,
  open,
  onToggle,
  details,
  progress,
  badge,
  count,
  actions,
}: {
  /** The row's number, or its state while it is on its way. */
  lead: ReactNode;
  author?: ReactNode;
  status?: ReactNode;
  text: string;
  open: boolean;
  onToggle: () => void;
  /** Shown under the text while open. Outside its button: tiles are controls. */
  details?: ReactNode;
  progress?: ReactNode;
  badge?: ReactNode;
  count?: ReactNode;
  actions?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) revealInList(ref.current);
  }, [open]);
  return (
    <div ref={ref} className={styles.row} data-open={open || undefined}>
      <span className={styles.lead}>{lead}</span>
      {author}
      <div className={styles.body}>
        {status}
        {text && (
          <button type="button" className={styles.text} aria-expanded={open} onClick={onToggle}>
            <span className={styles.words}>{text}</span>
          </button>
        )}
        {open && details && <div className={styles.details}>{details}</div>}
        {progress}
      </div>
      {badge}
      {(count || actions) && (
        <div className={styles.end} data-actions={actions ? true : undefined}>
          {count && <span className={styles.count}>{count}</span>}
          {actions && <div className={styles.actions}>{actions}</div>}
        </div>
      )}
    </div>
  );
}

/** The row under edit, brought into view as it grows into an editor. */
function EditorRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => revealInList(ref.current), []);
  return (
    <div ref={ref} className={styles.editor}>
      {children}
    </div>
  );
}

/** Which row of a list is open, one at a time. */
function useOpenRow() {
  const [openId, setOpenId] = useState<string | null>(null);
  return {
    isOpen: (id: string) => openId === id,
    toggle: (id: string) => setOpenId((current) => (current === id ? null : id)),
    close: () => setOpenId(null),
  };
}

type NamedFile = Pick<Attachment, 'name' | 'mediaType'>;

/** "2 images", or "2 files" as soon as one of them is something else. */
function attachmentCount(attachments: NamedFile[] | undefined): string | null {
  if (!attachments?.length) return null;
  const noun = attachments.every((a) => a.mediaType.startsWith('image/')) ? 'image' : 'file';
  return `${attachments.length} ${noun}${attachments.length === 1 ? '' : 's'}`;
}

/** A message can be attachments alone; the row still needs something to click. */
function rowText(item: { text: string; attachments?: NamedFile[]; annotations?: Annotation[] }): string {
  return saidOf(item.text).trim() || annotationsAsList(item.annotations ?? []) || (item.attachments ?? []).map((a) => a.name).join(', ');
}

/** What an open row shows under its text: the message's pills and its files. */
function rowDetails(sessionId: string, item: Pick<QueuedPrompt, 'mentions' | 'attachments' | 'annotations'>, onImage: (src: string) => void) {
  if (!item.mentions?.length && !item.attachments?.length && !item.annotations?.length) return null;
  return (
    <>
      <MentionBadges mentions={item.mentions} />
      <DesignAnnotationsLine sessionId={sessionId} items={item.annotations} />
      <AttachedAnnotationsLine attachments={item.attachments} />
      {!!item.attachments?.length && (
        <Group gap={6}>
          {item.attachments.map((att) => (
            <AttachmentTile key={att.url} att={att} onImage={onImage} />
          ))}
        </Group>
      )}
    </>
  );
}

/** A row's image at full size. */
function Lightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
  return (
    <Modal
      opened={src !== null}
      onClose={onClose}
      withCloseButton={false}
      centered
      padding={0}
      size="auto"
      styles={{ content: { background: 'transparent', boxShadow: 'none' } }}
    >
      {src && (
        <img
          src={src}
          alt=""
          style={{
            maxWidth: '90vw',
            maxHeight: 'calc(var(--lines-viewport) - var(--lines-safe-top) - 2rem)',
            display: 'block',
            borderRadius: 8,
          }}
        />
      )}
    </Modal>
  );
}

/**
 * The author of one queued prompt.
 *
 * Rendered only when it is not yours: on a solo machine every queued item is
 * your own and an avatar per row would be pure noise. The moment somebody else's
 * prompt is sitting in the queue, whose it is becomes the point.
 */
function QueuedAuthor({
  item,
  identify,
}: {
  item: QueuedPrompt;
  identify: ReturnType<typeof useIdentityResolver>;
}) {
  // No actor means the machine's own owner wrote it — the same fallback the
  // transcript uses, so a queued prompt and the bubble it becomes agree.
  const who = identify(item.actor?.userId, item.actor);
  if (who.self) return null;
  return (
    <Tooltip label={`Queued by ${who.name} — waiting for you to send it`} withArrow openDelay={200}>
      <Avatar
        src={who.imageUrl ?? undefined}
        size={18}
        radius="xl"
        color={who.color}
        variant="filled"
        style={{ flexShrink: 0 }}
      >
        <Text size="9px" fw={700}>
          {who.initials}
        </Text>
      </Avatar>
    </Tooltip>
  );
}

/** The @mention badges of a queued prompt — the same chips the transcript bubble shows. */
function MentionBadges({ mentions }: { mentions: QueuedPrompt['mentions'] }) {
  if (!mentions?.length) return null;
  return (
    <Group gap={4}>
      {mentions.map((m) => {
        const meta = mentionKindMeta[m.kind];
        const Icon = meta?.icon;
        return (
          <Badge
            key={`${m.kind}:${m.id}`}
            size="xs"
            variant="light"
            color={meta?.color ?? 'gray'}
            leftSection={Icon ? <Icon size={10} /> : undefined}
            style={{ textTransform: 'none' }}
          >
            {m.label}
          </Badge>
        );
      })}
    </Group>
  );
}

/**
 * A queued prompt reopened in a real composer — text with mention pills, plus
 * its attachments.
 *
 * Seeded from `item.draft` (the pre-expansion text the composer sent), else from
 * what was typed of `item.text`. Saving puts the pills' expansions behind it again,
 * with whatever else the block had that is no pill: the canvas selection, the
 * annotations. So the flushed prompt carries each once.
 */
function QueuedEditor({
  session,
  item,
  gone,
  onClose,
}: {
  session: SessionMeta;
  item: QueuedPrompt;
  /** The turn settled and this item flushed while the editor was open. */
  gone: boolean;
  onClose: () => void;
}) {
  const projects = useStore((s) => s.projects);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<MentionValue>(item.draft ?? { text: saidOf(item.text), ranges: [] });
  const [annotations, setAnnotations] = useState(item.annotations ?? []);
  const [kept, setKept] = useState<Attachment[]>(item.attachments ?? []);
  const [added, setAdded] = useState<PromptAttachment[]>([]);

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const encoded = await Promise.all(list.map(fileToAttachment));
    setAdded((a) => [...a, ...encoded]);
  };

  const text = value.text.trim();
  const cannotSave = gone || (!text && kept.length === 0 && added.length === 0 && annotations.length === 0);

  const save = () => {
    if (cannotSave) return;
    // The pills it was sent with, by what they were spelled out as: the rest of the block is no pill's.
    const had = withAttachedWords(item.draft?.ranges ?? [], item.attachments ?? []);
    const words = annotationsInWords(item.annotations ?? []);
    const others = referencesOf(item.text).filter((b) => b !== words && !isPictureMarks(b) && !had.some((r) => r.expansion === b));
    const pills = uniqueMentions(withAttachedWords(value.ranges, [...kept, ...added]));
    const rest = (item.mentions ?? []).filter((m) => ![...had, ...pills].some((r) => r.kind === m.kind && r.id === m.id));
    const expanded = withReferences(text, [...pills.map((m) => m.expansion), ...others, ...[...kept, ...added].flatMap((a, i) => (a.marks?.length ? [pictureMarksInWords(i + 1, a.name, a.marks, !!a.marked)] : [])), annotationsInWords(annotations)]);
    const wireMentions = [...pills, ...rest].map(({ kind, id, label, detail }) => ({
      kind,
      id,
      label,
      detail,
    }));
    // A delta of urls, matched server-side against this item's own refs.
    const dropped = (item.attachments ?? [])
      .filter((a) => !kept.some((k) => k.url === a.url))
      .map((a) => a.url);
    send({
      type: 'editQueued',
      sessionId: session.id,
      queuedId: item.id,
      text: expanded,
      mentions: wireMentions.length ? wireMentions : undefined,
      // Written back so a second edit still opens with its pills.
      draft: value.ranges.length ? value : undefined,
      addAttachments: added.length ? added : undefined,
      removeAttachments: dropped.length ? dropped : undefined,
      ...(item.annotations?.length && !annotations.length ? { dropAnnotations: true } : {}),
    });
    onClose();
  };

  return (
    <Stack
      gap={6}
      // Escape closes the editor — unless MentionInput already consumed it to
      // dismiss its own popover.
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) onClose();
      }}
    >
      {gone && (
        // The queue flushed underneath us. Said, not silently swallowed: the
        // typing is still on screen to copy out of.
        <Text size="xs" c="orange">
          This prompt was already sent — your changes were not saved.
        </Text>
      )}
      <MentionInput
        value={value}
        onChange={setValue}
        onSubmit={save}
        cwd={session.cwd}
        roots={rootsForCwd(projects, session.cwd)}
        placeholder="Edit this queued prompt…"
        textareaRef={textareaRef}
        onPasteFiles={(files) => void addFiles(files)}
      />
      {annotations.length > 0 && (
        <Group gap={6} wrap="nowrap">
          <DesignAnnotationsLine sessionId={session.id} items={annotations} />
          <CloseButton size="xs" aria-label="Remove the annotations" onClick={() => setAnnotations([])} />
        </Group>
      )}
      {(kept.length > 0 || added.length > 0) && (
        <Group gap={4}>
          {kept.map((att) => (
            <Badge
              key={att.url}
              size="xs"
              variant="light"
              color="gray"
              rightSection={
                <IconX
                  size={10}
                  style={{ cursor: 'pointer', display: 'block' }}
                  onClick={() => setKept((a) => a.filter((k) => k.url !== att.url))}
                />
              }
            >
              {att.name}
            </Badge>
          ))}
          {added.map((att, i) => (
            <Badge
              key={`new:${i}`}
              size="xs"
              variant="light"
              color="blue"
              rightSection={
                <IconX
                  size={10}
                  style={{ cursor: 'pointer', display: 'block' }}
                  onClick={() => setAdded((a) => a.filter((_, j) => j !== i))}
                />
              }
            >
              {att.name}
            </Badge>
          ))}
        </Group>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.currentTarget.files) void addFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <Group gap="xs">
        <Tooltip label="Attach files">
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            disabled={gone}
            onClick={() => fileInputRef.current?.click()}
          >
            <IconPaperclip size={14} />
          </ActionIcon>
        </Tooltip>
        <Button size="compact-xs" onClick={save} disabled={cannotSave}>
          Save
        </Button>
        <Button size="compact-xs" variant="subtle" color="gray" onClick={onClose}>
          {gone ? 'Close' : 'Cancel'}
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * Messages steered into the running turn that the agent has not read yet. They
 * move into the transcript where the agent picks them up — after the step in
 * flight, or after a whole text-only answer — so until then they wait here.
 * No actions: the message is already with the engine, so there is nothing left
 * to edit, cancel or send.
 */
export function SteeringMessages({ session }: { session: SessionMeta }) {
  const identify = useIdentityResolver();
  const agent = agentLabel(session);
  const codexVersion = useStore((s) => s.codexCli?.version);
  const rows = useOpenRow();
  const [lightbox, setLightbox] = useState<string | null>(null);
  const steering = session.steering;
  if (!steering?.length) return null;
  // An older codex can only read it after the whole response, which is the wait
  // this row is showing — so say what makes it shorter.
  const oldCodex =
    providerForModel(session.model) === 'openai' &&
    !!codexVersion &&
    compareVersions(codexVersion, CODEX_LIVE_STEER_MIN_VERSION) < 0;
  return (
    <QueueCard
      header={
        <>
          <IconSend size={14} className={styles.icon} aria-hidden />
          <span className={styles.title}>Sending · {steering.length}</span>
          {oldCodex && (
            <span className={styles.note}>
              Codex {codexVersion} reads it after its current response — update the Codex CLI to{' '}
              {CODEX_LIVE_STEER_MIN_VERSION} or newer to have it read mid-response.
            </span>
          )}
        </>
      }
    >
      {steering.map((item: PendingSteer) => {
        const who = identify(item.actor?.userId, item.actor);
        return (
          <QueueRow
            key={item.id}
            lead={
              <Tooltip
                label={`${agent} reads it once its current step finishes`}
                withArrow
                openDelay={200}
              >
                <Loader size={12} />
              </Tooltip>
            }
            author={
              item.via ? (
                <span className={styles.author}>{viaLabel(item.via)}</span>
              ) : (
                !who.self && <span className={styles.author}>{who.name}</span>
              )
            }
            text={rowText(item)}
            open={rows.isOpen(item.id)}
            onToggle={() => rows.toggle(item.id)}
            details={rowDetails(session.id, item, setLightbox)}
            count={attachmentCount(item.attachments)}
          />
        );
      })}
      <Lightbox src={lightbox} onClose={() => setLightbox(null)} />
    </QueueCard>
  );
}

/** Prompts held server-side while the session is busy; sent FIFO after each turn. */
export function QueuedMessages({ session }: { session: SessionMeta }) {
  // Keyed, so the fold choice, the open row and an editor stay with their session.
  return <SessionQueue key={session.id} session={session} />;
}

function SessionQueue({ session }: { session: SessionMeta }) {
  const queued = session.queued;
  const identify = useIdentityResolver();
  const canPrompt = useCan('prompt');
  const caps = sessionCaps(session);
  const agent = agentLabel(session);
  // Our own machine — the owner may rewrite anything in the queue, which is the
  // whole point of reviewing a guest's prompt before releasing it.
  const isOwnerView = useStore((s) => s.access === null);
  // Our own prompts need the host's approval — so the queue is waiting on them,
  // not on us.
  const needsApproval = useStore((s) => s.access?.caps.promptNeedsApproval === true);
  const ownerName = useStore(
    (s) => s.access?.ownerProfile?.name ?? s.access?.ownerProfile?.email ?? 'the owner',
  );
  // The item under edit, with a snapshot so a flush mid-edit can keep the
  // editor on screen instead of yanking it away.
  const [editing, setEditing] = useState<{ id: string; snapshot: QueuedPrompt } | null>(null);
  // What the header was last clicked to; null leaves it to the queue's length.
  const [foldChoice, setFoldChoice] = useState<boolean | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const openRow = useOpenRow();
  const listRef = useRef<HTMLDivElement>(null);
  const count = queued?.length ?? 0;
  const folded = isQueueFolded({ count, choice: foldChoice, editing: editing !== null });

  useEffect(() => {
    if (count === 0) setFoldChoice(null);
  }, [count]);

  // A newly queued message is the one to see land, unless that would scroll an
  // open editor away.
  const knownIds = useRef(queued?.map((q) => q.id) ?? []);
  useEffect(() => {
    const ids = queued?.map((q) => q.id) ?? [];
    const last = ids.at(-1);
    const landed = last !== undefined && !knownIds.current.includes(last);
    knownIds.current = ids;
    if (!landed || editing) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: still ? 'auto' : 'smooth',
    });
  }, [queued, editing]);

  // Distinct names of everyone other than you with a prompt in this queue.
  const othersWaiting = [
    ...new Set(
      (queued ?? [])
        .map((item) => identify(item.actor?.userId, item.actor))
        .filter((who) => !who.self)
        .map((who) => who.name),
    ),
  ];
  // Keyed by item id, so the orphaned editor keeps its React state when the row
  // it was rendered in moves to the end of the list.
  const orphaned = editing && !queued?.some((q) => q.id === editing.id) ? editing.snapshot : null;
  const rows = [...(queued ?? []), ...(orphaned ? [orphaned] : [])];
  if (!rows.length) return null;

  return (
    <>
      <QueueCard
        folded={folded}
        onToggle={() => setFoldChoice(!folded)}
        editing={editing !== null}
        listRef={listRef}
        header={
          <>
            <IconSend size={14} className={styles.icon} aria-hidden />
            <span className={styles.title}>Queued messages</span>
            {session.queuePaused ? (
              <span className={styles.badgeSlot}>
                <Badge
                  component="span"
                  size="xs"
                  color="yellow"
                  variant="light"
                  classNames={{ root: styles.badge, label: styles.badgeLabel }}
                >
                  {/* Named when somebody else is waiting on you: "paused" alone does not
                      say that a colleague's prompt is sitting there, unable to run
                      until you send something. */}
                  {needsApproval
                    ? // A guest whose prompts land paused: sending another one does NOT
                      // resume the queue, so promising that would have them typing into
                      // a queue that never moves.
                      `waiting for ${ownerName} to send it`
                    : othersWaiting.length
                      ? `waiting for you · from ${othersWaiting.join(', ')}`
                      : 'paused — sending a message resumes'}
                </Badge>
              </span>
            ) : (
              folded && <span className={styles.next}>Next: {rowText(rows[0])}</span>
            )}
            {!editing && (
              <span className={styles.toggle}>{folded ? `Show all ${count}` : 'Show less'}</span>
            )}
          </>
        }
      >
        {rows.map((item, index) => {
          const who = identify(item.actor?.userId, item.actor);
          // Yours to fix, or the owner's to review. The cap is `prompt`, not the
          // `interrupt` the X uses — see MESSAGE_AUTHZ.editQueued.
          const canEdit = canPrompt && (who.self || isOwnerView);
          const editor = identify(item.editedBy?.userId, item.editedBy);
          // Only while a turn is actually running: with nothing to interject into,
          // a button that silently degraded into an ordinary send would be worse
          // than no button. The two near-miss cases are disabled rather than
          // hidden, so the rule is learnable from the tooltip.
          // Only where the engine can be steered mid-turn. Hidden, not disabled:
          // with no steering there is no state the user could reach that would
          // enable it.
          const showSendNow = canPrompt && session.status === 'running' && caps.interject;
          const sendNowBlocked = needsApproval
            ? `Only ${ownerName} can send this now.`
            : canInterjectWith(caps, item.attachments)
              ? null
              : 'A message with a PDF sends after this turn.';
          if (editing?.id === item.id) {
            return (
              <EditorRow key={item.id}>
                <QueuedEditor
                  session={session}
                  item={item}
                  gone={item === orphaned}
                  onClose={() => setEditing(null)}
                />
              </EditorRow>
            );
          }
          return (
            <QueueRow
              key={item.id}
              lead={index + 1}
              // Who wrote it, not who releases it. With `promptNeedsApproval`
              // this list is somebody else's work waiting on your approval to
              // run on your machine, as you — so the author is the first thing
              // you need, before the text.
              author={
                item.via ? (
                  <span className={styles.author}>{viaLabel(item.via)}</span>
                ) : (
                  <QueuedAuthor item={item} identify={identify} />
                )
              }
              text={rowText(item)}
              open={openRow.isOpen(item.id)}
              onToggle={() => openRow.toggle(item.id)}
              details={rowDetails(session.id, item, setLightbox)}
              badge={
                item.editedAt && (
                  // Only stamped when somebody other than the author rewrote
                  // it — the prompt still runs as the author, so the rewrite
                  // must not be invisible.
                  <Tooltip label={`Edited by ${editor.name}`} withArrow openDelay={200}>
                    <Badge size="xs" variant="light" color="gray" mt={1} style={{ flexShrink: 0 }}>
                      edited
                    </Badge>
                  </Tooltip>
                )
              }
              count={attachmentCount(item.attachments)}
              actions={
                // Order is the danger ranking: Send now is the only one of the
                // three that reaches the model, so it leads.
                <>
                  {showSendNow && (
                    <Tooltip
                      label={
                        // Measured latency, not a promise of instant delivery: the
                        // model picks it up on its next inference, once the step
                        // that is already running finishes.
                        sendNowBlocked ?? `Send now — ${agent} reads it once the current step finishes`
                      }
                      withArrow
                      openDelay={300}
                    >
                      {/* A span so the tooltip still fires over a disabled control. */}
                      <span style={{ display: 'inline-flex' }}>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="sm"
                          aria-label="Send now"
                          disabled={sendNowBlocked !== null}
                          // No optimistic removal, matching the X and the editor:
                          // the row goes when `sessionUpsert` lands, and a refusal
                          // leaves it exactly where it was.
                          onClick={() =>
                            send({
                              type: 'interjectQueued',
                              sessionId: session.id,
                              queuedId: item.id,
                            })
                          }
                        >
                          <IconBolt size={14} />
                        </ActionIcon>
                      </span>
                    </Tooltip>
                  )}
                  {canEdit && (
                    <Tooltip label="Edit this prompt" withArrow openDelay={300}>
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size="sm"
                        aria-label="Edit this prompt"
                        onClick={() => {
                          openRow.close();
                          setEditing({ id: item.id, snapshot: item });
                        }}
                      >
                        <IconPencil size={14} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label="Remove from the queue"
                    onClick={() =>
                      send({ type: 'cancelQueued', sessionId: session.id, queuedId: item.id })
                    }
                  >
                    <IconX size={14} />
                  </ActionIcon>
                </>
              }
            />
          );
        })}
      </QueueCard>
      <Lightbox src={lightbox} onClose={() => setLightbox(null)} />
    </>
  );
}

/**
 * Prompts sent while the bridge link was down, held in this browser until the
 * next `hello` flushes them. Shown in the session so the message does not look
 * like it vanished when the composer cleared.
 */
export function OfflineQueuedMessages({ session }: { session: SessionMeta }) {
  // Filtered outside the selector: an inline filter returns a new array every
  // render and would re-render forever.
  const allQueued = useStore((s) => s.queuedPrompts);
  const offline = useStore((s) => s.connectionStatus === 'offline');
  const removeQueuedPrompt = useStore((s) => s.removeQueuedPrompt);
  const openRow = useOpenRow();
  const rows: LocalQueuedPrompt[] = allQueued.filter((q) => q.sessionId === session.id);
  if (!rows.length) return null;
  const StatusIcon = offline ? IconWifiOff : IconCloudOff;

  return (
    <QueueCard
      header={
        <>
          <IconSend size={14} className={styles.icon} aria-hidden />
          <span className={styles.title}>Not sent · {rows.length}</span>
          <span className={styles.badgeSlot}>
            <Badge
              size="xs"
              color="yellow"
              variant="light"
              leftSection={<StatusIcon size={10} />}
              classNames={{ root: styles.badge, label: styles.badgeLabel }}
              style={{ textTransform: 'none' }}
            >
              {offline
                ? "You're offline — sends when you're back online"
                : 'Waiting for connection — sends automatically when reconnected'}
            </Badge>
          </span>
        </>
      }
    >
      {rows.map((item, index) => (
        <QueueRow
          key={item.id}
          lead={index + 1}
          text={rowText(item)}
          open={openRow.isOpen(item.id)}
          onToggle={() => openRow.toggle(item.id)}
          details={
            (!!item.mentions?.length || !!item.attachments?.length || !!item.annotations?.length) && (
              <>
                <MentionBadges mentions={item.mentions} />
                <DesignAnnotationsLine sessionId={session.id} items={item.annotations} />
                {!!item.attachments?.length && (
                  <Group gap={4}>
                    {item.attachments.map((att, i) => (
                      <Badge key={`${att.name}:${i}`} size="xs" variant="light" color="gray">
                        {att.name}
                      </Badge>
                    ))}
                  </Group>
                )}
              </>
            )
          }
          count={attachmentCount(item.attachments)}
          // No edit or send-now: there is nothing to interject into while the
          // link is down, only the choice to not send it at all.
          actions={
            <Tooltip label="Discard — it will not be sent" withArrow openDelay={300}>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Discard unsent message"
                onClick={() => removeQueuedPrompt(item.id)}
              >
                <IconX size={14} />
              </ActionIcon>
            </Tooltip>
          }
        />
      ))}
    </QueueCard>
  );
}

const NO_SENDING: SendingPrompt[] = [];

function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Big prompts still leaving the browser. Covers the gap between Send clearing
 * the composer and the bridge echoing the message, which on a phone uplink with
 * a photo attached can be many seconds. "Sent" means the bytes left this
 * browser; the row goes once the bridge answers for the session.
 */
export function SendingMessages({ session }: { session: SessionMeta }) {
  const rows = useStore((s) => s.sendingPrompts[session.id] ?? NO_SENDING);
  const openRow = useOpenRow();
  if (!rows.length) return null;

  return (
    <QueueCard>
      {rows.map((item) => {
        const pct = Math.round(item.progress * 100);
        const status =
          item.phase === 'encrypting'
            ? 'Encrypting…'
            : item.phase === 'sending'
              ? `Sending · ${formatMegabytes(item.bytes)} · ${pct}%`
              : item.phase === 'sent'
                ? `Sent · ${formatMegabytes(item.bytes)}`
                : 'Not sent — connection lost, restored to the composer';
        return (
          <QueueRow
            key={item.id}
            lead={
              item.phase === 'sent' ? (
                <IconCheck size={14} color="var(--mantine-color-green-6)" />
              ) : item.phase === 'failed' ? (
                <IconAlertTriangle size={14} color="var(--mantine-color-red-6)" />
              ) : (
                <Loader size={12} />
              )
            }
            status={
              <div className={styles.status} data-failed={item.phase === 'failed' || undefined}>
                {status}
              </div>
            }
            text={item.text}
            open={openRow.isOpen(item.id)}
            onToggle={() => openRow.toggle(item.id)}
            progress={
              (item.phase === 'encrypting' || item.phase === 'sending') && (
                <Progress
                  className={styles.progress}
                  size="xs"
                  value={item.phase === 'encrypting' ? 100 : pct}
                  animated={item.phase === 'encrypting'}
                  striped={item.phase === 'encrypting'}
                />
              )
            }
            count={
              item.attachmentCount > 0 && (
                <>
                  <IconPaperclip size={11} aria-hidden />
                  {item.attachmentCount}
                </>
              )
            }
          />
        );
      })}
    </QueueCard>
  );
}
