/**
 * The pictures of designs on this page (DesignPreview.tsx), each read off the bridge
 * once and kept as an object URL while something shows it, and a little longer: a
 * swipe back, or the list under a closed viewer, finds it still there.
 */
import { useEffect, useState } from 'react';
import { CaptureGone, readCapture } from './captureBytes';

/** How long a picture nobody shows is kept. */
const KEEP_MS = 60_000;

interface Held {
  users: number;
  loading: Promise<string>;
  /** Once it is loaded. */
  src?: string;
  drop?: ReturnType<typeof setTimeout>;
}

const held = new Map<string, Held>();

async function load(id: string, deviceId: string): Promise<string> {
  const src = URL.createObjectURL(new Blob([await readCapture(id, deviceId)], { type: 'image/png' }));
  // Decoded before it is shown: it takes the place of a small one, which must not leave a gap.
  const image = new Image();
  image.src = src;
  await image.decode().catch(() => undefined);
  return src;
}

function hold(id: string, deviceId: string): Held {
  let one = held.get(id);
  if (!one) {
    const made: Held = { users: 0, loading: load(id, deviceId) };
    made.loading.then(
      (src) => (made.src = src),
      // Read again by whoever wants it next.
      () => held.get(id) === made && held.delete(id),
    );
    held.set(id, (one = made));
  }
  clearTimeout(one.drop);
  one.users++;
  return one;
}

function release(id: string, one: Held): void {
  if (--one.users) return;
  one.drop = setTimeout(() => {
    if (held.get(id) === one) held.delete(id);
    one.loading.then(
      (src) => URL.revokeObjectURL(src),
      () => undefined,
    );
  }, KEEP_MS);
}

/** A picture, as something an `<img>` can show. */
export interface HeldPicture {
  id: string;
  src: string;
}

/** The picture under `id`, if it is here already. */
export function heldPicture(id: string | null): HeldPicture | null {
  const src = id && held.get(id)?.src;
  return id && src ? { id, src } : null;
}

/**
 * The picture held under `id`, or null while it is read, and for no `id`. The one
 * before it stays until then: a new picture of the same design takes its place.
 * `connected` coming back reads one again that could not be. `onGone`: the bridge no
 * longer has it.
 */
export function useHeldPicture(
  id: string | null,
  { deviceId, connected, onGone }: { deviceId: string; connected: boolean; onGone: (id: string) => void },
): HeldPicture | null {
  const [shown, show] = useState(() => heldPicture(id));
  useEffect(() => {
    if (!id) {
      show(null);
      return;
    }
    if (!connected && !heldPicture(id)) return;
    const one = hold(id, deviceId);
    let on = true;
    one.loading.then(
      (src) => on && show({ id, src }),
      (err: unknown) => on && err instanceof CaptureGone && onGone(id),
    );
    return () => {
      on = false;
      release(id, one);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onGone` is only told, never watched
  }, [id, deviceId, connected]);
  return shown;
}
