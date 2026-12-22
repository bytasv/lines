/** From this many queued messages up, the card starts folded. */
export const QUEUE_FOLD_AT = 5;

/**
 * Whether the queue card shows only its header. The user's own choice wins over
 * the length, and an open editor over both: folding would hide what is typed.
 */
export function isQueueFolded({
  count,
  choice,
  editing,
}: {
  count: number;
  /** What the header was last clicked to: folded, open, or never clicked. */
  choice: boolean | null;
  editing: boolean;
}): boolean {
  if (editing) return false;
  return choice ?? count >= QUEUE_FOLD_AT;
}

/**
 * True when a list has no room left in the wheel's direction, so the wheel
 * should move the transcript instead. The 1px slack is for zoomed pages, where
 * `scrollTop` is fractional and never quite reaches the end.
 */
export function wheelLeavesList(
  deltaY: number,
  list: { scrollTop: number; scrollHeight: number; clientHeight: number },
): boolean {
  const room = deltaY < 0 ? list.scrollTop : list.scrollHeight - list.clientHeight - list.scrollTop;
  return room <= 1;
}

/*
 * Nothing is imported here, deliberately: `node:test` loads this file, as it
 * does `./pointer.ts`.
 */
