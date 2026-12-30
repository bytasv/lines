import { setImmediate as nextTick } from 'node:timers/promises';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { blocksRestart } from '@lines/shared';
import type { Store } from './store.ts';

/**
 * Making transcripts smaller without changing anything Lines shows or reads.
 *
 * `withoutResultCopy` applies to every event as it is written. The rest runs on
 * sessions that have been archived for a while: a rewrite of the file without
 * the records and fields nothing reads back, and later without the images the
 * agent looked at (the transcript shows only the text of a tool result). What
 * is kept keeps its `seq`, `ts` and `uuid`, so paging, search, rewind and
 * unarchiving work on the slimmed file as on the original.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const SLIM_AFTER_MS = 7 * DAY_MS;
/** Longer, because it cannot be undone: the pixels are nowhere else once Claude's own log expires. */
export const DROP_IMAGES_AFTER_MS = 30 * DAY_MS;
/** Startup reads every open session; this waits until that is over. */
const FIRST_SWEEP_MS = 2 * 60 * 1000;

type Data = Record<string, unknown>;
type Block = Data & { type?: string };

/** system subtypes nothing renders and nothing derives state from. Still broadcast
 *  (they keep the client's `lastEventAt` clock honest) but never written to disk:
 *  they are ~half of every transcript's lines and cost a reload for nothing. */
const EPHEMERAL_SYSTEM_SUBTYPES = new Set([
  'thinking_tokens',
  'status',
  'hook_started',
  'hook_response',
  'task_progress',
  'task_updated',
]);

export function isEphemeralSystem(msg: Data): boolean {
  return (
    msg.type === 'system' &&
    EPHEMERAL_SYSTEM_SUBTYPES.has(String(msg.subtype)) &&
    // A `status` carrying a compact verdict is the authoritative compaction outcome.
    msg.compact_result === undefined
  );
}

/** Whether nothing reads this SDK message back from disk. */
function isUnread(msg: Data): boolean {
  return (
    isEphemeralSystem(msg) ||
    msg.type === 'rate_limit_event' ||
    msg.type === 'tool_progress' ||
    (msg.type === 'system' && msg.subtype === 'commands_changed')
  );
}

/** What is left of a `system`/`init`: the rest lists every tool, command and server, once per turn. */
const INIT_FIELDS = ['type', 'subtype', 'uuid', 'session_id', 'model', 'cwd', 'permissionMode', 'claude_code_version'];

function without(data: Data, field: string): Data {
  if (!(field in data)) return data;
  const { [field]: _dropped, ...rest } = data;
  return rest;
}

/** The event without `tool_use_result`: the SDK's second copy of what the message's tool result already says. */
export function withoutResultCopy(event: TranscriptEvent): TranscriptEvent {
  if (event.kind !== 'sdk' || !event.data) return event;
  const data = without(event.data as Data, 'tool_use_result');
  return data === event.data ? event : { ...event, data };
}

/** `blocks` with `change` applied, or the same array when it changed none of them. */
function mapBlocks(blocks: Block[], change: (block: Block) => Block): Block[] {
  const next = blocks.map(change);
  return next.some((b, i) => b !== blocks[i]) ? next : blocks;
}

function withoutImageData(block: Block): Block {
  const source = block?.type === 'image' ? (block.source as { data?: unknown; media_type?: unknown } | undefined) : undefined;
  if (typeof source?.data !== 'string') return block;
  return { type: 'image', removed: true, media_type: source.media_type, bytes: Buffer.byteLength(source.data, 'base64') };
}

/** One event of an archived session as it is kept, or null when nothing reads it. */
export function slimEvent(event: TranscriptEvent, opts: { images: boolean }): TranscriptEvent | null {
  if (event.kind !== 'sdk' || !event.data) return event;
  let data = event.data as Data;
  if (isUnread(data)) return null;
  data = without(without(data, 'tool_use_result'), 'wire_tool_inputs');
  if (data.type === 'system' && data.subtype === 'init' && Object.keys(data).some((k) => !INIT_FIELDS.includes(k))) {
    data = Object.fromEntries(Object.entries(data).filter(([k]) => INIT_FIELDS.includes(k)));
  }
  const message = data.message as { content?: unknown } | undefined;
  if (Array.isArray(message?.content)) {
    const content = mapBlocks(message.content as Block[], (block) => {
      // Only Claude's API reads a thinking block's signature, and it is sent Claude's own log.
      if (data.type === 'assistant' && block?.type === 'thinking') return without(block, 'signature') as Block;
      if (!opts.images || block?.type !== 'tool_result' || !Array.isArray(block.content)) return block;
      const inner = mapBlocks(block.content as Block[], withoutImageData);
      return inner === block.content ? block : { ...block, content: inner };
    });
    if (content !== message.content) data = { ...data, message: { ...message, content } };
  }
  return data === event.data ? event : { ...event, data };
}

/**
 * The lines of a slimmed transcript, given one after another. Lines that do not
 * parse are kept as they are, and so is the last event whatever it is: the next
 * event is numbered from it.
 */
export function lineSlimmer(opts: { images: boolean }) {
  let heldBack: string | null = null;
  return {
    next(line: string): string | null {
      let event: TranscriptEvent;
      try {
        event = JSON.parse(line) as TranscriptEvent;
      } catch {
        return line;
      }
      const slim = slimEvent(event, opts);
      heldBack = slim ? null : line;
      return slim && (slim === event ? line : JSON.stringify(slim));
    },
    /** The last event, when `next` dropped it. */
    end: (): string | null => heldBack,
  };
}

/** What was done to a session's transcript, by session id. A different size means it was written to since. */
export type SlimmedTranscripts = Record<string, { size: number; images: boolean }>;

/** Slim every transcript whose session has been archived long enough. Returns the bytes freed. */
export async function slimArchived(
  store: Pick<Store, 'slimTranscript' | 'transcriptSize' | 'loadSlimmed' | 'saveSlimmed'>,
  sessions: { list(): SessionMeta[]; get(id: string): SessionMeta | undefined },
  now = Date.now(),
): Promise<number> {
  const before = store.loadSlimmed();
  const archivedFor = (meta: SessionMeta | undefined) =>
    meta?.archived && meta.archivedAt && !blocksRestart(meta) ? now - meta.archivedAt : -1;
  const done: SlimmedTranscripts = {};
  let freed = 0;
  for (const { id } of sessions.list()) {
    const stamp = before[id];
    if (stamp) done[id] = stamp;
    // Read again for each: the ones before it took time.
    const age = archivedFor(sessions.get(id));
    const size = age >= SLIM_AFTER_MS ? store.transcriptSize(id) : 0;
    if (!size) continue;
    const images = age >= DROP_IMAGES_AFTER_MS;
    if (stamp?.size === size && (stamp.images || !images)) continue;
    try {
      const after = await store.slimTranscript(id, { images }, () => archivedFor(sessions.get(id)) >= SLIM_AFTER_MS);
      if (after === null) continue;
      freed += size - after;
      done[id] = { size: after, images };
    } catch (err) {
      console.warn(`[transcripts] could not slim ${id}:`, err);
    }
    await nextTick();
  }
  if (JSON.stringify(done) !== JSON.stringify(before)) store.saveSlimmed(done);
  return freed;
}

/** Slim this user's archived transcripts shortly after start, and once a day from then on. */
export function startSlimming(...[store, sessions]: Parameters<typeof slimArchived>): void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const freed = await slimArchived(store, sessions);
      if (freed) console.log(`[transcripts] slimmed archived sessions, ${(freed / 1e6).toFixed(1)} MB freed`);
    } catch (err) {
      console.warn('[transcripts] slimming failed:', err);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void sweep(), FIRST_SWEEP_MS).unref();
  setInterval(() => void sweep(), DAY_MS).unref();
}
