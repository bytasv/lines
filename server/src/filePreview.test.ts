import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createPreviewCache, createRequestQueue, Disconnected, Dropped, type Wait } from '../../web/src/lib/filePreviewCache.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const nothing = () => {};

/** Requests that are answered by hand. */
function requests() {
  const queue = createRequestQueue();
  const started: string[] = [];
  const answer = new Map<string, () => void>();
  const ask = (name: string, wait: Wait) =>
    queue(wait, () => {
      started.push(name);
      return new Promise<string>((resolve) => answer.set(name, () => resolve(name)));
    });
  return { ask, started, answer: async (name: string) => (answer.get(name)!(), await settle()) };
}
const wants = (order: number, wanted = () => true): Wait => ({ order, wanted });

describe('the queue of requests', () => {
  test('one at a time, the lowest order first', async () => {
    const { ask, started, answer } = requests();
    void ask('a', wants(1));
    void ask('c', wants(3));
    void ask('b', wants(2));
    void ask('hovered', wants(-1));
    assert.deepEqual(started, ['a']);
    await answer('a');
    assert.deepEqual(started, ['a', 'hovered']);
    await answer('hovered');
    await answer('b');
    assert.deepEqual(started, ['a', 'hovered', 'b', 'c']);
  });

  test('one nobody waits for any more is never sent', async () => {
    const { ask, started, answer } = requests();
    let wanted = true;
    void ask('a', wants(1));
    const left = assert.rejects(ask('left', wants(2, () => wanted)), Dropped);
    void ask('b', wants(3));
    wanted = false;
    await answer('a');
    await left;
    assert.deepEqual(started, ['a', 'b']);
  });

  test('a failed one lets the next through', async () => {
    const queue = createRequestQueue();
    const failed = queue(wants(1), () => Promise.reject(new Error('gone')));
    const after = queue(wants(2), () => Promise.resolve('after'));
    await assert.rejects(failed, /gone/);
    assert.equal(await after, 'after');
  });
});

describe('the cache', () => {
  /** Loads each key as `outcomes` says at that time. */
  function cacheOf(limit = 80, outcomes: Record<string, () => Promise<string>> = {}) {
    const loads: string[] = [];
    const disposed: string[] = [];
    const cache = createPreviewCache<string>({
      limit,
      load: (key) => {
        loads.push(key);
        return (outcomes[key] ?? (() => Promise.resolve(`${key}!`)))();
      },
      dispose: (value) => void disposed.push(value),
    });
    return { cache, loads, disposed };
  }

  test('loads once for everyone, and is there for the next', async () => {
    const { cache, loads } = cacheOf();
    let told = 0;
    const first = cache.watch('a', 'r1', () => told++);
    cache.watch('a', 'r2', () => told++);
    assert.equal(cache.peek('a', 'r1'), undefined);
    await settle();
    assert.equal(told, 2);
    first();
    cache.watch('a', 'r3', nothing);
    assert.deepEqual(cache.peek('a', 'r3'), { state: 'ready', value: 'a!' });
    assert.deepEqual(loads, ['a']);
  });

  test('the least recently used goes first, and never one that is shown', async () => {
    const { cache, disposed } = cacheOf(2);
    const shown = cache.watch('shown', 'r', nothing);
    for (const key of ['a', 'b', 'c']) {
      const leave = cache.watch(key, 'r', nothing);
      await settle();
      leave();
    }
    assert.deepEqual(disposed, ['a!', 'b!']);
    assert.ok(cache.peek('shown', 'r'));
    shown();
    cache.watch('d', 'r', nothing);
    assert.deepEqual(disposed, ['a!', 'b!', 'shown!']);
    assert.equal(cache.size(), 2);
  });

  test('a failure is kept, and looked into again for another reply', async () => {
    let there = false;
    const { cache, loads } = cacheOf(80, { a: () => (there ? Promise.resolve('made') : Promise.reject(new Error('gone'))) });
    cache.watch('a', 'r1', nothing)();
    const leave = cache.watch('a', 'r1', nothing);
    await settle();
    leave();
    cache.watch('a', 'r1', nothing);
    assert.deepEqual(cache.peek('a', 'r1'), { state: 'failed' });
    assert.equal(loads.length, 1);
    // Named before it was made: the reply after that has it.
    there = true;
    cache.watch('a', 'r2', nothing);
    assert.equal(cache.peek('a', 'r2'), undefined);
    await settle();
    assert.deepEqual(cache.peek('a', 'r2'), { state: 'ready', value: 'made' });
    assert.equal(loads.length, 2);
  });

  test('a lost connection is no failure of the file', async () => {
    let connected = false;
    const { cache } = cacheOf(80, { a: () => (connected ? Promise.resolve('a!') : Promise.reject(new Disconnected())) });
    const leave = cache.watch('a', 'r', nothing);
    await settle();
    assert.equal(cache.peek('a', 'r'), undefined);
    connected = true;
    leave();
    cache.watch('a', 'r', nothing);
    await settle();
    assert.equal(cache.peek('a', 'r')?.state, 'ready');
  });

  test('dropped in the queue, it is loaded again for whoever comes next', async () => {
    const { ask, started, answer } = requests();
    const cache = createPreviewCache<string>({ limit: 80, load: (key, wait) => ask(key, wait), dispose: nothing });
    cache.watch('a', 'r', nothing);
    cache.watch('b', 'r', nothing)();
    await answer('a');
    assert.deepEqual(started, ['a']);
    assert.equal(cache.size(), 1);
    cache.watch('b', 'r', nothing);
    assert.deepEqual(started, ['a', 'b']);
    await answer('b');
    assert.ok(cache.peek('b', 'r'));
  });

  test('one under the pointer goes before the rest', async () => {
    const { ask, started, answer } = requests();
    const cache = createPreviewCache<string>({ limit: 80, load: (key, wait) => ask(key, wait), dispose: nothing });
    for (const key of ['a', 'b', 'c']) cache.watch(key, 'r', nothing);
    cache.watch('c', 'r', nothing, true);
    await answer('a');
    assert.deepEqual(started, ['a', 'c']);
  });
});
