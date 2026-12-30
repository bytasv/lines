import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import { KubiLooks } from './kubiLooks.ts';
import type { KubiRelayOp, KubiRelayOutcome } from './kubiDesignRelay.ts';

/**
 * Looks saved for a Design pane that cannot run the components: one page at a time in
 * the desktop app's Design worker, and nothing at all without a document or that app.
 */

/** A bridge whose Design worker answers when the test says so. */
function bridge(opts: { shell?: boolean } = {}) {
  const asked: { sessionId: string; op: KubiRelayOp }[] = [];
  const answers: ((outcome: KubiRelayOutcome) => void)[] = [];
  let claim: (() => void) | undefined;
  const projects = new Map<string, string>([['s1', 'proj-1'], ['s2', 'proj-2']]);
  const window = { turn: Promise.resolve() as Promise<unknown> };
  let woken = 0;
  const looks = new KubiLooks({
    relay: {
      request: (sessionId, op, _signal, onClaimed) => {
        asked.push({ sessionId, op });
        claim = onClaimed;
        return new Promise((resolve) => answers.push(resolve));
      },
    },
    wakeWorker: () => {
      woken++;
      return opts.shell ?? true;
    },
    projectOf: (sessionId) => projects.get(sessionId) ?? null,
    window,
  });
  return {
    looks,
    projects,
    window,
    woken: () => woken,
    /** The worker is up, and begins on what it was asked last. */
    claim: () => claim?.(),
    pages: () => asked.map(({ sessionId, op }) => `${sessionId} ${op.op === 'looks' ? op.pageId : op.op}`),
    answer: async (outcome: KubiRelayOutcome = { ok: true, data: { saved: 1 } }) => {
      answers.shift()!(outcome);
      await tick();
    },
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('saving looks for a pane elsewhere', () => {
  test('one page at a time, each session in the order they asked', async () => {
    const b = bridge();
    b.looks.request('s1', 'page-1');
    b.looks.request('s1', 'page-2');
    b.looks.request('s2', 'page-1');
    await tick();
    assert.deepEqual(b.pages(), ['s1 page-1']);
    await b.answer();
    assert.deepEqual(b.pages(), ['s1 page-1', 's1 page-2']);
    await b.answer();
    await b.answer();
    assert.deepEqual(b.pages(), ['s1 page-1', 's1 page-2', 's2 page-1']);
  });

  test('a page is asked for once until the worker begins on it, and once more when it changed after that', async () => {
    const b = bridge();
    b.looks.request('s1', 'page-1');
    await tick();
    // A second pane, while the worker is still starting.
    b.looks.request('s1', 'page-1');
    b.claim();
    // Edited while the worker was at it.
    b.looks.request('s1', 'page-1');
    b.looks.request('s1', 'page-1');
    await b.answer();
    b.looks.request('s1', 'page-1');
    await b.answer();
    await tick();
    assert.deepEqual(b.pages(), ['s1 page-1', 's1 page-1']);
    // And later, afresh.
    b.looks.request('s1', 'page-1');
    await tick();
    assert.equal(b.pages().length, 3);
  });

  test('takes turns with whoever else uses the window, and outlives a failure', async () => {
    const warned = mock.method(console, 'warn', () => {});
    const b = bridge();
    let photographed!: () => void;
    b.window.turn = new Promise<void>((resolve) => (photographed = resolve));
    b.looks.request('s1', 'page-1');
    b.looks.request('s1', 'page-2');
    await tick();
    assert.deepEqual(b.pages(), [], 'a phone’s pictures first');
    photographed();
    await tick();
    await b.answer({ ok: false, error: 'The live components did not connect.' });
    assert.deepEqual(b.pages(), ['s1 page-1', 's1 page-2']);
    assert.match(String(warned.mock.calls[0].arguments[0]), /did not connect/);
    warned.mock.restore();
  });

  test('never opens or makes a document: a session without one, or that lost it meanwhile, is left alone', async () => {
    const b = bridge();
    b.looks.request('s3', 'page-1');
    b.looks.request('s1', 'page-1');
    b.looks.request('s2', 'page-1');
    b.projects.delete('s2');
    await tick();
    await b.answer();
    assert.deepEqual(b.pages(), ['s1 page-1']);
    assert.equal(b.woken(), 1);
  });

  test('does nothing without the desktop app, nor for what is not a page', async () => {
    const b = bridge({ shell: false });
    b.looks.request('s1', 'page-1');
    await tick();
    assert.equal(b.woken(), 1);
    for (const page of ['', '../x', 'a b', 7, null, undefined, 'x'.repeat(129)]) b.looks.request('s1', page);
    await tick();
    assert.equal(b.woken(), 1);
    assert.deepEqual(b.pages(), []);
  });
});
