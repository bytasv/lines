/**
 * What a Design-pane capture frame may send to the bridge (see captureMode.ts):
 * reads and the connection's upkeep, nothing that acts. DOM-free, so the server
 * workspace's test can import it.
 */
/** File reads the frame may make (everything else the bridge serves writes or is not needed). */
const READ_FILE_KINDS = new Set(['file', 'tree', 'find', 'docs', 'attachment', 'media', 'grep', 'sessionSearch']);
/** What the frame may send: reads and the connection's own upkeep. */
const ALLOWED = new Set(['ping', 'auth', 'loadTranscript', 'mcpServerStatus']);

/** Whether a frame in capture mode may send this message. Everything else is dropped. */
export function captureAllows(payload: string): boolean {
  let msg: { type?: unknown; kind?: unknown };
  try {
    msg = JSON.parse(payload) as { type?: unknown; kind?: unknown };
  } catch {
    return false;
  }
  if (typeof msg.type !== 'string') return false;
  if (msg.type === 'fileRequest') return typeof msg.kind === 'string' && READ_FILE_KINDS.has(msg.kind);
  return ALLOWED.has(msg.type) || msg.type.startsWith('e2ee');
}
