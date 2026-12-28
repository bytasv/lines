/**
 * What filePreview.ts reads through: one request at a time, and what came of it kept for a
 * while. Knows nothing of files or the browser, so the server's runner can test it
 * (server/src/filePreview.test.ts).
 */

/** Nobody waits for it any more. */
export class Dropped extends Error {}
/** The machine did not answer. Says nothing about the file. */
export class Disconnected extends Error {}

/** Who a request is for. `order`: the lowest goes first, and it may change while waiting. */
export interface Wait {
  order: number;
  wanted: () => boolean;
}

export function createRequestQueue() {
  let waiting: { wait: Wait; run: () => void; drop: () => void }[] = [];
  let busy = false;

  const next = () => {
    if (busy) return;
    const gone = waiting.filter((r) => !r.wait.wanted());
    waiting = waiting.filter((r) => !gone.includes(r));
    for (const r of gone) r.drop();
    if (!waiting.length) return;
    const first = waiting.reduce((a, b) => (b.wait.order < a.wait.order ? b : a));
    waiting = waiting.filter((r) => r !== first);
    busy = true;
    first.run();
  };

  /** Runs `request` once every one before it is done. Rejects with `Dropped` when no longer wanted by then. */
  return <T>(wait: Wait, request: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push({
        wait,
        drop: () => reject(new Dropped()),
        run: () =>
          void request()
            .then(resolve, reject)
            .finally(() => {
              busy = false;
              next();
            }),
      });
      next();
    });
}

export type Settled<T> = { state: 'ready'; value: T } | { state: 'failed' };

interface Watcher {
  by: string;
  onChange: () => void;
}

interface Entry<T> {
  value?: T;
  /** Who was there when it failed. A later reply that names the file is told to look again. */
  failedFor: Set<string>;
  watchers: Set<Watcher>;
  /** While it loads. */
  wait?: Wait;
}

/**
 * Loaded once for everyone who watches it, and kept after they have gone: `limit` of them,
 * the one not used for longest out first, never one that is being watched.
 */
export function createPreviewCache<T>({ limit, load, dispose }: { limit: number; load: (key: string, wait: Wait) => Promise<T>; dispose: (value: T) => void }) {
  /** Least recently used first. */
  const entries = new Map<string, Entry<T>>();
  let count = 0;

  const listeners = new Set<() => void>();

  const tell = (entry: Entry<T>) => {
    for (const w of [...entry.watchers]) w.onChange();
    for (const listener of [...listeners]) listener();
  };

  const trim = () => {
    for (const [key, entry] of entries) {
      if (entries.size <= limit) return;
      if (entry.watchers.size || entry.wait) continue;
      entries.delete(key);
      if (entry.value !== undefined) dispose(entry.value);
    }
  };

  const start = (key: string, entry: Entry<T>, urgent: boolean) => {
    const wait: Wait = { order: urgent ? -++count : ++count, wanted: () => entry.watchers.size > 0 };
    entry.wait = wait;
    load(key, wait).then(
      (value) => {
        entry.wait = undefined;
        entry.value = value;
        entry.failedFor.clear();
        tell(entry);
        trim();
      },
      (err) => {
        entry.wait = undefined;
        if (err instanceof Dropped && entry.watchers.size) return start(key, entry, urgent);
        if (!(err instanceof Dropped || err instanceof Disconnected)) for (const w of entry.watchers) entry.failedFor.add(w.by);
        if (!entry.watchers.size && !entry.failedFor.size) entries.delete(key);
        tell(entry);
        trim();
      },
    );
  };

  return {
    /** What is known of it already, for the reply `by`. */
    peek(key: string, by: string): Settled<T> | undefined {
      const entry = entries.get(key);
      if (entry?.value !== undefined) return { state: 'ready', value: entry.value };
      return entry?.failedFor.has(by) ? { state: 'failed' } : undefined;
    },
    /** Loads it unless it is there, and holds on to it until the returned function is called. */
    watch(key: string, by: string, onChange: () => void, urgent = false): () => void {
      const entry: Entry<T> = entries.get(key) ?? { failedFor: new Set(), watchers: new Set() };
      entries.delete(key);
      entries.set(key, entry);
      const watcher = { by, onChange };
      entry.watchers.add(watcher);
      if (entry.wait) {
        if (urgent) entry.wait.order = -++count;
      } else if (entry.value === undefined && !entry.failedFor.has(by)) start(key, entry, urgent);
      trim();
      return () => {
        entry.watchers.delete(watcher);
        if (!entry.watchers.size && !entry.wait && entry.value === undefined && !entry.failedFor.size) entries.delete(key);
        trim();
      };
    },
    /** Told whenever any of them is loaded or has failed. Loads and holds nothing. */
    listen(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    size: () => entries.size,
  };
}
