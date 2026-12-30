import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { KubiRenderInput, ServerMessage } from '@lines/shared';
import { KubiDesignRelay, NO_PANE_ERROR, kubiDesignEnabled } from './kubiDesignRelay.ts';

/**
 * The bridge half of `render_design` / `read_design`: one tab may serve a call,
 * nobody's silence hangs a turn for long, and an interrupt ends the wait.
 */

const INPUT: KubiRenderInput = { name: 'Onboarding', html: '<div></div>', css: '', width: 390, target: { mode: 'new' } };
const TAB_A = 'tab-aaaaaaaa';
const TAB_B = 'tab-bbbbbbbb';

/**
 * The relay's clocks are unref'd (they must not hold a bridge open), so a test
 * waiting on one keeps the event loop alive itself.
 */
async function keepAlive<T>(p: Promise<T>): Promise<T> {
  const hold = setInterval(() => {}, 1000);
  try {
    return await p;
  } finally {
    clearInterval(hold);
  }
}

function relay(clocks = { claimMs: 1000, doneMs: 1000 }) {
  const sent: ServerMessage[] = [];
  return { relay: new KubiDesignRelay((m) => sent.push(m), clocks), sent };
}

const requestIdOf = (sent: ServerMessage[]): string => {
  const req = sent.find((m) => m.type === 'kubiDesignRequest');
  assert.ok(req && req.type === 'kubiDesignRequest');
  return req.request.requestId;
};

describe('KubiDesignRelay', () => {
  test('an unclaimed call asks for the desktop Design worker, waits longer for it, and is offered again', async () => {
    const sent: ServerMessage[] = [];
    const asked: string[] = [];
    const r = new KubiDesignRelay(
      (m) => sent.push(m),
      { claimMs: 100, doneMs: 1000, nudgeMs: 20, workerClaimMs: 2000, reofferMs: 30 },
      (sessionId) => (asked.push(sessionId), true),
    );
    const call = r.request('s1', { op: 'components' });
    const id = requestIdOf(sent);
    await keepAlive(new Promise((resolve) => setTimeout(resolve, 250)));
    assert.deepEqual(asked, ['s1']);
    assert.equal(r.size, 1, 'the worker gets longer than the usual claim clock');
    const offers = sent.filter((m) => m.type === 'kubiDesignRequest').length;
    assert.ok(offers >= 3, `offered again while unclaimed (${offers})`);

    assert.equal(r.claim('s1', id, TAB_A), true);
    const after = sent.length;
    await keepAlive(new Promise((resolve) => setTimeout(resolve, 80)));
    assert.equal(sent.length, after, 'no more offers once claimed');
    r.result('s1', id, TAB_A, true, { hash: 'h' }, undefined);
    assert.deepEqual(await call, { ok: true, data: { hash: 'h' } });
  });

  test('without a desktop shell an unclaimed call still fails on the usual clock', async () => {
    const sent: ServerMessage[] = [];
    const r = new KubiDesignRelay((m) => sent.push(m), { claimMs: 60, doneMs: 1000, nudgeMs: 10 }, () => false);
    assert.deepEqual(await keepAlive(r.request('s1', { op: 'components' })), { ok: false, error: NO_PANE_ERROR });
  });

  test('broadcasts the call, grants the first claim, and settles on that tab\'s answer', async () => {
    const { relay: r, sent } = relay();
    const call = r.request('s1', { op: 'render', input: INPUT });
    const id = requestIdOf(sent);
    const req = sent[0];
    assert.ok(req.type === 'kubiDesignRequest' && req.request.op === 'render');
    assert.deepEqual(req.request.op === 'render' && req.request.input, INPUT);

    assert.equal(r.claim('s1', id, TAB_A), true);
    assert.equal(r.claim('s1', id, TAB_B), false, 'a second tab never wins');
    assert.deepEqual(sent.at(-1), { type: 'kubiDesignClaimed', sessionId: 's1', requestId: id, tabId: TAB_A });

    assert.equal(r.result('s1', id, TAB_B, true, { from: 'b' }, undefined), false, 'only the granted tab answers');
    assert.equal(r.result('s1', id, TAB_A, true, { from: 'a' }, undefined), true);
    assert.deepEqual(await call, { ok: true, data: { from: 'a' } });
    assert.equal(r.size, 0);
  });

  test('a claim needs the right session and a well-formed tab id', async () => {
    const { relay: r, sent } = relay();
    const call = r.request('s1', { op: 'read' });
    const id = requestIdOf(sent);
    assert.equal(r.claim('s2', id, TAB_A), false);
    assert.equal(r.claim('s1', id, 'x'), false);
    assert.equal(r.claim('s1', 'nope', TAB_A), false);
    assert.equal(r.claim('s1', id, TAB_A), true);
    r.result('s1', id, TAB_A, false, undefined, 'Kubi is signed out');
    assert.deepEqual(await call, { ok: false, error: 'Kubi is signed out' });
  });

  test('nobody claiming fails fast and tells every tab to drop it', async () => {
    const { relay: r, sent } = relay({ claimMs: 10, doneMs: 1000 });
    const outcome = await keepAlive(r.request('s1', { op: 'read' }));
    assert.deepEqual(outcome, { ok: false, error: NO_PANE_ERROR });
    assert.equal(sent.at(-1)?.type, 'kubiDesignCancel');
    assert.equal(r.size, 0);
  });

  test('a claimed call that never finishes gives up on the long clock', async () => {
    const { relay: r, sent } = relay({ claimMs: 1000, doneMs: 10 });
    const call = r.request('s1', { op: 'render', input: INPUT });
    r.claim('s1', requestIdOf(sent), TAB_A);
    const outcome = await keepAlive(call);
    assert.equal(outcome.ok, false);
    assert.match(!outcome.ok ? outcome.error : '', /did not finish within 1 minute/);
    assert.equal(sent.at(-1)?.type, 'kubiDesignCancel');
    // A late answer for it is dropped.
    assert.equal(r.result('s1', requestIdOf(sent), TAB_A, true, {}, undefined), false);
  });

  test('an interrupt ends the wait and cancels the tabs', async () => {
    const { relay: r, sent } = relay();
    const abort = new AbortController();
    const call = r.request('s1', { op: 'read' }, abort.signal);
    abort.abort();
    assert.deepEqual(await call, { ok: false, error: 'Interrupted.' });
    assert.equal(sent.at(-1)?.type, 'kubiDesignCancel');
  });

  test('a failure message is capped and never empty', async () => {
    const { relay: r, sent } = relay();
    const call = r.request('s1', { op: 'read' });
    const id = requestIdOf(sent);
    r.claim('s1', id, TAB_A);
    r.result('s1', id, TAB_A, false, undefined, 'x'.repeat(5000));
    const outcome = await call;
    assert.equal(!outcome.ok && outcome.error.length, 2000);

    const call2 = r.request('s1', { op: 'read' });
    const id2 = (sent.filter((m) => m.type === 'kubiDesignRequest').at(-1) as Extract<ServerMessage, { type: 'kubiDesignRequest' }>).request.requestId;
    r.claim('s1', id2, TAB_A);
    r.result('s1', id2, TAB_A, false, undefined, 42);
    const outcome2 = await call2;
    assert.ok(!outcome2.ok && outcome2.error.length > 0);
  });
});

describe('a preview', () => {
  test('goes out under a name of its own, so a tab that only knows the design calls leaves it alone', async () => {
    const { relay: r, sent } = relay();
    const call = r.request('s1', { op: 'preview', input: { layers: ['a'] } });
    assert.deepEqual(sent.map((m) => m.type), ['kubiPreviewRequest']);
    const id = sent[0].type === 'kubiPreviewRequest' ? sent[0].request.requestId : '';
    assert.equal(r.runsPreview('s1', id, TAB_A), false, 'nobody has it yet');
    assert.equal(r.claim('s1', id, TAB_A), true);
    assert.equal(r.runsPreview('s1', id, TAB_A), true);
    assert.equal(r.runsPreview('s1', id, TAB_B), false);
    assert.equal(r.runsPreview('s2', id, TAB_A), false);
    r.result('s1', id, TAB_A, true, { frames: [] }, undefined);
    assert.deepEqual(await call, { ok: true, data: { frames: [] } });
    assert.equal(r.runsPreview('s1', id, TAB_A), false, 'over');
  });
});

describe('saving looks', () => {
  test('goes out under a name of its own: a tab from before it would run it as a canvas read', async () => {
    const { relay: r, sent } = relay();
    const call = r.request('s1', { op: 'looks', pageId: 'page-2' });
    assert.deepEqual(sent.map((m) => m.type), ['kubiLooksRequest']);
    const { request } = sent[0] as Extract<ServerMessage, { type: 'kubiLooksRequest' }>;
    assert.deepEqual(request, { requestId: request.requestId, op: 'looks', pageId: 'page-2' });
    assert.equal(r.claim('s1', request.requestId, TAB_A), true);
    assert.equal(r.runsPreview('s1', request.requestId, TAB_A), false, 'and photographs nothing');
    r.result('s1', request.requestId, TAB_A, true, { saved: 3 }, undefined);
    assert.deepEqual(await call, { ok: true, data: { saved: 3 } });
  });
});

describe('kubiDesignEnabled', () => {
  test('on unless LINES_KUBI_DESIGN=0', () => {
    assert.equal(kubiDesignEnabled({}), true);
    assert.equal(kubiDesignEnabled({ LINES_KUBI_DESIGN: '1' }), true);
    assert.equal(kubiDesignEnabled({ LINES_KUBI_DESIGN: '0' }), false);
  });
});
