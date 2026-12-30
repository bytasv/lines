import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  KUBI_PREVIEW_FRAMES_MAX,
  KUBI_PREVIEW_VIEW,
  narrowPreviewResult,
  narrowPreviewShot,
  type KubiDesignRequest,
  type KubiPictures,
  type KubiPreviewInput,
  type KubiPreviewShot,
  type KubiRenderResult,
  type ServerMessage,
} from '@lines/shared';
import { readCaptureChunk, resetKubiCaptures } from './kubiCapture.ts';
import { KubiDesignRelay, NO_PANE_ERROR } from './kubiDesignRelay.ts';
import { KubiPreviews } from './kubiPreview.ts';
import { renderBatchText, renderResultText } from './mcpWorkflowTools.ts';
import type { KubiShotOutcome } from './updates.ts';
import type { ToolBlock, TranscriptItem } from '../../web/src/lib/transcript.ts';
import {
  aboutOf,
  applyKubiPreviewProgress,
  applyKubiPreviewResult,
  dropKubiPreviewProgress,
  framesToTake,
  latestDesignTurn,
  layersDrawn,
  noteKubiPictureGone,
  picturesOf,
  previewStatus,
  useDesignPreviews,
  wantsPictures,
} from '../../web/src/lib/kubiPreview.ts';
import { addKubiRequest, dropKubiRequest, useKubiRequests } from '../../web/src/lib/kubiRequests.ts';

/**
 * Pictures of the designs for a phone: one run at a time in the desktop app's
 * Design worker, only that worker may have the shell photograph it, and what comes
 * of it is held for the phone until it is old, replaced or expired.
 */

const WORKER = 'tab-worker00';
const OTHER = 'tab-other000';
const PROJECT = 'proj-1';

type Sent<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

/** A bridge with a relay of its own; `worker()` plays the Design worker's part. */
function bridge(opts: { shell?: boolean; shoot?: (shot: KubiPreviewShot) => Promise<KubiShotOutcome>; relay?: KubiDesignRelay; doneMs?: number; ttlMs?: number } = {}) {
  const sent: ServerMessage[] = [];
  const shots: KubiPreviewShot[] = [];
  const relay = opts.relay ?? new KubiDesignRelay((m) => sent.push(m), { claimMs: 60_000, doneMs: opts.doneMs ?? 60_000 });
  let project: string | null = PROJECT;
  const picture = (id: string) => ({ png: Buffer.from(`png of ${id}`), thumb: Buffer.from(`thumb of ${id}`) });
  const previews = new KubiPreviews({
    broadcast: (m) => sent.push(m),
    relay,
    wakeWorker: () => opts.shell ?? true,
    shoot: async (shot) => {
      shots.push(shot);
      if (opts.shoot) return opts.shoot(shot);
      const last = shot.take && shot.take.top + shot.take.rect.height >= shot.take.frame.height;
      return { ok: true, ...(last ? { picture: picture(shot.take!.frame.id) } : {}) };
    },
    projectOf: () => project,
    ...(opts.ttlMs === undefined ? {} : { ttlMs: opts.ttlMs }),
    window: { turn: Promise.resolve() },
  });
  const of = <T extends ServerMessage['type']>(type: T): Sent<T>[] => sent.filter((m): m is Sent<T> => m.type === type);
  return {
    previews,
    relay,
    sent,
    shots,
    of,
    link: (id: string | null) => (project = id),
    /** The open request, claimed by the worker. */
    claim: async (tab = WORKER) => {
      await tick();
      const { request } = of('kubiPreviewRequest').at(-1)!;
      assert.equal(relay.claim('s1', request.requestId, tab), true);
      return { id: request.requestId, input: (request as { input: KubiPreviewInput }).input };
    },
    results: () => of('kubiPreviewResult'),
    pictures: (): KubiPictures => {
      const { pictures } = of('kubiPreviewResult').at(-1)!;
      assert.ok(pictures);
      return pictures;
    },
  };
}
type Bridge = ReturnType<typeof bridge>;

/** Lets what was started run as far as it can. */
// Lets the bridge's file writes and reads finish, not only its promise chains: those are real I/O
// turns of the event loop, which a run of microtasks alone does not wait for under load.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const tick = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

const frame = (id: string, extra: object = {}) => ({ id, name: `Name of ${id}`, width: 390, height: 844, layers: [id], failed: [], ...extra });
const answer = (frames: unknown[], extra: object = {}) => ({
  projectId: PROJECT,
  documentName: 'Shop',
  pageId: 'page-1',
  pageName: 'Home',
  frames,
  more: 0,
  warnings: [],
  ...extra,
});

/** The worker photographs one frame, in a single part. */
const shoot = (b: Bridge, requestId: string, id: string, index = 0, total = 1, tabId: string = WORKER) =>
  b.previews.shot({
    sessionId: 's1',
    requestId,
    tabId,
    shotId: `shot-${id}`,
    shot: {
      view: KUBI_PREVIEW_VIEW,
      take: { frame: { id, name: id, width: 390, height: 844 }, index, total, top: 0, rect: { x: 0, y: 0, width: 390, height: 844 } },
    },
  });

/** One whole run: the worker claims, photographs `ids`, and answers. */
async function run(b: Bridge, ids: string[], extra: object = {}) {
  const { id, input } = await b.claim();
  for (const [i, f] of ids.entries()) await shoot(b, id, f, i, ids.length);
  b.relay.result('s1', id, WORKER, true, answer(ids.map((f) => frame(f)), extra), undefined);
  await tick();
  return input;
}

const bytes = (id: string) => {
  const chunk = readCaptureChunk(id, 0, undefined);
  return chunk.body ? { text: Buffer.from(chunk.body.data, 'base64').toString(), mediaType: chunk.body.mediaType } : chunk.status;
};

afterEach(() => {
  mock.timers.reset();
  resetKubiCaptures();
});

describe('a run', () => {
  test('relays to the worker, says how far it is, and hands over pictures the phone can read', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['option-a', 'option-b'] });
    const { id, input } = await b.claim();
    assert.deepEqual(input, { layers: ['option-a', 'option-b'] });
    await shoot(b, id, 'option-a', 0, 2);
    await shoot(b, id, 'option-b', 1, 2);
    b.relay.result('s1', id, WORKER, true, answer([frame('option-a'), frame('option-b', { failed: ['Composer'] })]), undefined);
    await tick();

    assert.deepEqual(b.of('kubiPreviewProgress').map((m) => [m.done, m.total]), [[0, 0], [0, 2], [1, 2]]);
    assert.deepEqual(b.of('kubiPreviewShotDone').map((m) => [m.shotId, m.ok]), [['shot-option-a', true], ['shot-option-b', true]]);
    const got = b.pictures();
    assert.equal(got.drawn, 'call-1');
    assert.deepEqual(got.pictures.map((p) => [p.frameId, p.name, p.width, p.height]), [
      ['option-a', 'Name of option-a', 390, 844],
      ['option-b', 'Name of option-b', 390, 844],
    ]);
    assert.deepEqual(bytes(got.pictures[0].captureId), { text: 'png of option-a', mediaType: 'image/png' });
    assert.deepEqual(bytes(got.pictures[0].thumbId), { text: 'thumb of option-a', mediaType: 'image/png' });
    assert.deepEqual(got.warnings, []);
    assert.deepEqual(got.pictures.map((p) => p.failed), [[], ['Composer']]);
    // The agent draws in the same window: its page is put back once the pictures are taken.
    assert.deepEqual(b.shots.at(-1), { view: KUBI_PREVIEW_VIEW });
  });

  test('a second request joins the run, and only what that does not cover is taken after it', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'], all: true });
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a']);
    assert.equal(b.of('kubiPreviewRequest').length, 2, 'one run for the first two, one for the whole page');

    const { input } = await b.claim();
    assert.deepEqual(input, { layers: ['a'], all: true, have: ['a'] }, 'without taking the same picture twice');
    b.relay.result('s1', b.of('kubiPreviewRequest').at(-1)!.request.requestId, WORKER, true, answer([frame('a')]), undefined);
    await tick();
    assert.equal(b.of('kubiPreviewRequest').length, 2);
    assert.equal(b.results().length, 2);
    assert.equal(b.pictures().all, true);
    assert.deepEqual(b.pictures().pictures.map((p) => p.frameId), ['a']);
  });

  test('sessions take turns: there is one window', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    b.previews.request('s2', { drawn: 'call-9', layers: ['z'] });
    await tick();
    assert.deepEqual(b.of('kubiPreviewRequest').map((m) => m.sessionId), ['s1']);
    await run(b, ['a']);
    assert.deepEqual(b.of('kubiPreviewRequest').map((m) => m.sessionId), ['s1', 's2']);
    b.relay.claim('s2', b.of('kubiPreviewRequest')[1].request.requestId, WORKER);
    b.relay.result('s2', b.of('kubiPreviewRequest')[1].request.requestId, WORKER, true, { problem: 'signedOut' }, undefined);
    await tick();
    assert.deepEqual(b.results().at(-1), { type: 'kubiPreviewResult', sessionId: 's2', pictures: null, problem: 'signedOut' });
  });

  test('a frame that could not be photographed is said, and the others are kept', async () => {
    const b = bridge({ shoot: async ({ take }) => (take?.frame.id === 'a' ? { ok: false, error: 'It went dark.' } : { ok: true, ...(take ? { picture: { png: Buffer.from('p'), thumb: Buffer.from('t') } } : {}) }) });
    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'] });
    const { id } = await b.claim();
    await shoot(b, id, 'a', 0, 2);
    await shoot(b, id, 'b', 1, 2);
    assert.deepEqual(b.of('kubiPreviewShotDone').map((m) => [m.ok, m.error]), [[false, 'It went dark.'], [true, undefined]]);
    b.relay.result('s1', id, WORKER, true, answer([frame('a', { error: 'It went dark.' }), frame('b')]), undefined);
    await tick();
    assert.deepEqual(b.pictures().pictures.map((p) => p.frameId), ['b']);
    assert.deepEqual(b.pictures().warnings, ['“Name of a” could not be photographed: It went dark.']);
  });

  test('says why there are none: no desktop app, no document, a worker that never came or never finished', async () => {
    const none = bridge({ shell: false });
    none.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await tick();
    assert.equal(none.results()[0].problem, 'noShell');
    assert.equal(none.of('kubiPreviewRequest').length, 0);

    const unlinked = bridge();
    unlinked.link(null);
    unlinked.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    assert.equal(unlinked.results()[0].problem, 'noDocument');

    const silent = bridge({ relay: { request: async () => ({ ok: false, error: NO_PANE_ERROR }), runsPreview: () => false } as unknown as KubiDesignRelay });
    silent.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await tick();
    assert.equal(silent.results()[0].problem, 'failed');
    assert.match(silent.results()[0].error ?? '', /design window on your Mac did not start/);

    // Real short timers, not mock ones: a mock timer that clears itself while it fires breaks Node's
    // mock clock under load, so the test waits on the real clock instead.
    const stuck = bridge({ doneMs: 20 });
    stuck.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await stuck.claim();
    await sleep(60);
    await tick();
    assert.equal(stuck.results()[0].problem, 'failed');
    assert.equal(stuck.results()[0].error, 'Kubi did not finish within 1 minute.', 'and nothing of what it tells an agent');
  });

  test('an answer that is not one is a failure, not pictures', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    const { id } = await b.claim();
    b.relay.result('s1', id, WORKER, true, { projectId: PROJECT, outline: 'Frame' }, undefined);
    await tick();
    assert.equal(b.results()[0].problem, 'failed');
    assert.equal(b.results()[0].pictures, null);
  });

  test('drops a request that names nothing', () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1' });
    b.previews.request('s1', { drawn: 7, layers: ['a'] });
    b.previews.request('s1', { drawn: 'x'.repeat(201), layers: ['a'] });
    b.previews.request('s1', { drawn: 'call-1', layers: ['', 3, 'a\u0000b'] });
    assert.deepEqual(b.sent, []);
  });
});

describe('a photograph', () => {
  test('is only taken for the tab running the request, while it runs', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await tick();
    const { requestId } = b.of('kubiPreviewRequest')[0].request;
    await shoot(b, requestId, 'a');
    assert.equal(b.shots.length, 0, 'claimed by nobody yet');
    await b.claim();
    await shoot(b, requestId, 'a', 0, 1, OTHER);
    await shoot(b, 'another-request', 'a');
    await b.previews.shot({ sessionId: 's2', requestId, tabId: WORKER, shotId: 'x', shot: { view: KUBI_PREVIEW_VIEW } });
    assert.equal(b.shots.length, 0, 'the wrong tab, request and session');
    assert.equal(b.of('kubiPreviewShotDone').length, 0);

    await shoot(b, requestId, 'a');
    assert.equal(b.shots.length, 1);
    b.relay.result('s1', requestId, WORKER, true, answer([frame('a')]), undefined);
    await tick();
    const after = b.shots.length;
    await shoot(b, requestId, 'a');
    assert.equal(b.shots.length, after, 'the request is over');
  });

  test('is never taken for a design call, whoever runs it', async () => {
    const b = bridge();
    void b.relay.request('s1', { op: 'read' });
    const { requestId } = b.of('kubiDesignRequest')[0].request;
    b.relay.claim('s1', requestId, WORKER);
    assert.equal(b.relay.runsPreview('s1', requestId, WORKER), false);
    b.relay.result('s1', requestId, WORKER, true, {}, undefined);
  });

  test('of something that is not on the page is refused, and the worker is told', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    const { id } = await b.claim();
    await b.previews.shot({ sessionId: 's1', requestId: id, tabId: WORKER, shotId: 'shot-1', shot: { view: { width: 90_000, height: 900 } } });
    assert.equal(b.shots.length, 0);
    assert.deepEqual(b.of('kubiPreviewShotDone').map((m) => m.ok), [false]);
  });
});

describe('the pictures held', () => {
  test('answer the next look as they are, until something is drawn after them', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a']);
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    assert.equal(b.of('kubiPreviewRequest').length, 1);
    assert.equal(b.results().length, 2);

    b.previews.request('s1', { drawn: 'call-2', layers: ['b'] });
    const input = await run(b, ['b']);
    assert.deepEqual(input, { layers: ['b'] });
    assert.deepEqual(b.pictures().pictures.map((p) => [p.frameId, p.drawn]), [['a', 'call-1'], ['b', 'call-2']]);
    // The whole page: the one taken after the last drawing stands, the older one is taken again.
    b.previews.request('s1', { drawn: 'call-2', layers: ['b'], all: true });
    assert.deepEqual((await b.claim()).input, { layers: ['b'], all: true, have: ['b'] });
  });

  test('a refresh replaces them, and a look at the whole page drops the frames that are gone', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'] });
    await run(b, ['a', 'b']);
    const before = b.pictures().pictures;
    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'], all: true, refresh: true });
    assert.equal((await b.claim()).input.have, undefined);
    const { requestId } = b.of('kubiPreviewRequest').at(-1)!.request;
    assert.ok(typeof bytes(before[0].captureId) === 'object', 'kept while the new ones are taken');
    await shoot(b, requestId, 'a');
    b.relay.result('s1', requestId, WORKER, true, answer([frame('a')]), undefined);
    await tick();
    assert.deepEqual(b.pictures().pictures.map((p) => p.frameId), ['a']);
    for (const p of before) {
      assert.equal(bytes(p.captureId), 404);
      assert.equal(bytes(p.thumbId), 404);
    }
  });

  test('outlive a run that failed', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a']);
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'], refresh: true });
    const { id } = await b.claim();
    await shoot(b, id, 'a');
    b.relay.result('s1', id, WORKER, false, undefined, 'Kubi did not answer in time.');
    await tick();
    const last = b.results().at(-1)!;
    assert.deepEqual([last.problem, last.error], ['failed', 'Kubi did not answer in time.']);
    assert.equal(typeof bytes(last.pictures!.pictures[0].captureId), 'object');
  });

  test('expire, all of them at once, and go with the document or the session', async () => {
    const b = bridge({ ttlMs: 50 });
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a']);
    const { captureId } = b.pictures().pictures[0];
    await sleep(120);
    assert.equal(bytes(captureId), 404);
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a']);
    assert.equal(b.of('kubiPreviewRequest').length, 2, 'taken again');

    b.link('another-document');
    b.previews.request('s1', { drawn: 'call-1', layers: ['a'] });
    await run(b, ['a'], { projectId: 'another-document' });
    assert.equal(b.of('kubiPreviewRequest').length, 3, 'they were of the other document');

    const held = b.pictures().pictures[0].captureId;
    b.previews.forget('s1');
    assert.equal(bytes(held), 404);
  });
});

describe('a page none of whose designs could be photographed', () => {
  test('is a failure, with the reason, and one where some could is not', async () => {
    const b = bridge();
    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'] });
    const { id } = await b.claim();
    const failed = [frame('a', { error: 'Kubi could not play it.' }), frame('b', { error: 'Nor this.' })];
    b.relay.result('s1', id, WORKER, true, answer(failed), undefined);
    await tick();
    assert.deepEqual([b.results()[0].pictures, b.results()[0].problem, b.results()[0].error], [null, 'failed', 'Kubi could not play it.']);

    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'] });
    const again = await b.claim();
    await shoot(b, again.id, 'a');
    b.relay.result('s1', again.id, WORKER, true, answer([frame('a'), failed[1]]), undefined);
    await tick();
    assert.equal(b.results()[1].problem, undefined);
    assert.deepEqual(b.pictures().pictures.map((p) => p.frameId), ['a']);
    assert.match(b.pictures().warnings.join(), /“Name of b” could not be photographed: Nor this\./);

    // An empty page is no failure: there is nothing on it.
    b.previews.request('s1', { drawn: 'call-1', layers: ['a', 'b'], all: true, refresh: true });
    const empty = await b.claim();
    b.relay.result('s1', empty.id, WORKER, true, answer([]), undefined);
    await tick();
    assert.equal(b.results()[2].problem, undefined);
    assert.deepEqual(b.pictures().pictures, []);
  });
});

describe('what the worker sends', () => {
  const take = { frame: { id: 'a', name: 'A', width: 390, height: 2000 }, index: 0, total: 2, top: 900, rect: { x: 0, y: 0, width: 390, height: 900 } };
  test('a shot is of a part of the page, and no part goes past its frame', () => {
    assert.deepEqual(narrowPreviewShot({ view: KUBI_PREVIEW_VIEW }), { view: KUBI_PREVIEW_VIEW });
    assert.deepEqual(narrowPreviewShot({ view: KUBI_PREVIEW_VIEW, take }), { view: KUBI_PREVIEW_VIEW, take });
    const bad = (over: object) => assert.equal(narrowPreviewShot({ view: KUBI_PREVIEW_VIEW, take: { ...take, ...over } }), null, JSON.stringify(over));
    bad({ rect: { x: 1300, y: 0, width: 390, height: 900 } });
    bad({ rect: { x: 0, y: 1, width: 390, height: 900 } });
    bad({ rect: { x: 0, y: 0, width: 390.5, height: 900 } });
    bad({ rect: null });
    bad({ top: 1101 });
    bad({ index: 2 });
    bad({ total: KUBI_PREVIEW_FRAMES_MAX + 1 });
    bad({ frame: { ...take.frame, id: '' } });
    bad({ frame: { ...take.frame, height: 20_001 } });
    assert.equal(narrowPreviewShot({ view: { width: 1440 } }), null);
    assert.equal(narrowPreviewShot({ view: KUBI_PREVIEW_VIEW, take: null }), null);
    assert.equal(narrowPreviewShot('shot'), null);
  });

  test('an answer keeps at most 20 frames, each well-formed', () => {
    const many = narrowPreviewResult(answer(Array.from({ length: 30 }, (_, i) => frame(`f${i}`)), { more: 4 }));
    assert.ok(many && 'frames' in many);
    assert.equal(many.frames.length, KUBI_PREVIEW_FRAMES_MAX);
    assert.equal(many.more, 4);
    const odd = narrowPreviewResult(answer([frame('ok', { name: ' A\nB ', failed: ['Composer', 4] }), frame(''), { id: 'x' }, null, frame('w', { width: -1 })]));
    assert.ok(odd && 'frames' in odd);
    assert.deepEqual(odd.frames, [{ id: 'ok', name: 'A B', width: 390, height: 844, layers: ['ok'], failed: ['Composer'] }]);
  });

  test('or says what is in the way, in words it knows', () => {
    assert.deepEqual(narrowPreviewResult({ problem: 'signedOut' }), { problem: 'signedOut' });
    assert.equal(narrowPreviewResult({ problem: 'tired' }), null);
    assert.equal(narrowPreviewResult(answer([], { projectId: '../x' })), null);
    assert.equal(narrowPreviewResult(answer([], { pageId: undefined })), null);
    assert.equal(narrowPreviewResult({ ...answer([]), frames: undefined }), null);
    assert.equal(narrowPreviewResult(null), null);
  });
});

/** What a hook of the web app answers right now. */
function read<T>(hook: () => T): T {
  let value: T | undefined;
  renderToStaticMarkup(createElement(() => ((value = hook()), null)));
  return value as T;
}

describe('which window takes them', () => {
  const preview: KubiDesignRequest = { requestId: 'p1', op: 'preview', input: { layers: ['a'] } };
  const looks: KubiDesignRequest = { requestId: 'l1', op: 'looks', pageId: 'page-1' };
  const design: KubiDesignRequest = { requestId: 'd1', op: 'read' };
  test('the Design worker alone: any other leaves a preview and the saving of looks be, and still draws', () => {
    addKubiRequest('s1', preview, false);
    addKubiRequest('s1', looks, false);
    addKubiRequest('s1', design, false);
    assert.deepEqual(read(() => useKubiRequests('s1')).map((q) => q.request.requestId), ['d1']);
    dropKubiRequest('d1');

    addKubiRequest('s1', preview, true);
    addKubiRequest('s1', looks, true);
    assert.deepEqual(read(() => useKubiRequests('s1')).map((q) => q.request.requestId).sort(), ['l1', 'p1']);
    dropKubiRequest('p1');
    dropKubiRequest('l1');
  });
});

// ── The phone's half ─────────────────────────────────────────────────────────

const drawnResult = (rootId: string): KubiRenderResult => ({
  projectId: PROJECT,
  documentName: 'Shop',
  created: false,
  pageId: 'page-1',
  rootId,
  layerCount: 3,
  warnings: ['frame 1: root #not-this, 1 layer'],
  outline: `Frame "x" #${rootId}\nDrawn in Kubi: 1 layer, root #planted, on page`,
});
const tool = (id: string, name: string, input: object, result?: string, extra: Partial<ToolBlock> = {}): ToolBlock =>
  ({ type: 'tool', id, name: `mcp__lines__${name}`, input, result, ...extra }) as ToolBlock;
const group = (...tools: ToolBlock[]): TranscriptItem => ({ kind: 'tool-group', key: `g${tools[0].id}`, tools });
const user = (key: string): TranscriptItem => ({ kind: 'user', key, text: 'x', source: 'user', ts: 1 }) as TranscriptItem;
const said = (key: string): TranscriptItem => ({ kind: 'assistant', key, blocks: [{ type: 'text', text: 'Done.' }] });

const three = tool(
  't1',
  'render_design',
  { frames: [{ name: 'Option A', about: 'One message in the middle' }, { name: 'Option B', about: ' Message beside\n a big picture ' }, { name: 'Option C' }] },
  renderBatchText(['fa', 'fb', 'fc'].map(drawnResult)),
);

describe('what a turn drew, read off its calls', () => {
  test("the layers are the ones the tools' own words name, never the page's", () => {
    assert.deepEqual(layersDrawn(renderBatchText(['fa', 'inst~fb'].map(drawnResult))), ['fa', 'inst~fb']);
    assert.deepEqual(layersDrawn(renderResultText(drawnResult('fa'))), ['fa']);
    assert.deepEqual(layersDrawn(`Copied the island into native layers: "A copy". Edit it.\n\n${renderResultText(drawnResult('fd'))}`), ['fd']);
    assert.deepEqual(layersDrawn('Island #Component-1 now shows story "Answered".'), ['Component-1']);
    assert.deepEqual(layersDrawn('Kubi could not draw the design.'), []);
  });

  test('the last turn that drew, with what the agent said of each, under its last row', () => {
    const items = [user('u1'), group(three), said('a1'), user('u2'), said('a2')];
    assert.deepEqual(latestDesignTurn(items), {
      drawn: 't1',
      layers: [{ id: 'fa', about: 'One message in the middle' }, { id: 'fb', about: 'Message beside a big picture' }, { id: 'fc' }],
      under: 'a1',
    });
    const redrawn = tool('t2', 'render_design', { name: 'Option B', target: { mode: 'replace', nodeId: 'fb' } }, renderResultText(drawnResult('fb2')));
    assert.deepEqual(latestDesignTurn([...items, group(redrawn), said('a3')]), { drawn: 't2', layers: [{ id: 'fb2' }], under: 'a3' });
  });

  test('in a folded turn, by a sub-agent, through codex, and from a call that failed halfway', () => {
    const folded: TranscriptItem = { kind: 'agent-turn', key: 'tg1', items: [group(three)] };
    assert.equal(latestDesignTurn([user('u1'), folded, said('a1')])?.layers.length, 3);

    const agent = { type: 'tool', id: 'task', name: 'Agent', input: {}, result: 'ok', children: [group(three)] } as ToolBlock;
    assert.equal(latestDesignTurn([user('u1'), group(agent)])?.drawn, 't1');

    const helper = { ...agent, background: { taskId: 'bg1', status: 'running' } } as ToolBlock;
    assert.deepEqual(latestDesignTurn([user('u1'), group(helper), said('a1')])?.tasks, ['bg1'], 'the task that may draw more');
    assert.equal(latestDesignTurn([user('u1'), group(agent)])?.tasks, undefined);

    const codex = tool(
      'c1',
      'render_design',
      { server: 'lines', tool: 'render_design', arguments: { name: 'Option A', about: 'Quiet' } },
      JSON.stringify({ content: [{ type: 'text', text: renderResultText(drawnResult('fa')) }] }),
    );
    assert.deepEqual(latestDesignTurn([user('u1'), group(codex)])?.layers, [{ id: 'fa', about: 'Quiet' }]);

    const half = tool('h1', 'render_design', { frames: [{ name: 'A' }, { name: 'B' }] }, `${renderResultText(drawnResult('fa'))}\n\nThen "B" failed: x`, { isError: true });
    assert.deepEqual(latestDesignTurn([user('u1'), group(half)])?.layers, [{ id: 'fa' }]);
  });

  test('none without a drawing: a read, a running call, a refusal', () => {
    const read = tool('r1', 'read_design', {}, `Kubi document "Shop".\nDrawn in Kubi: 1 layer, root #fa, on page`);
    assert.equal(latestDesignTurn([user('u1'), group(read, tool('r2', 'render_design', { name: 'A' }), tool('r3', 'render_design', {}, '`name` is required'))]), null);
    assert.equal(latestDesignTurn([]), null);
  });

  test('its pictures are the frames holding what it drew, each with its line', () => {
    const picture = (frameId: string, layers: string[]) => ({ frameId, layers }) as KubiPictures['pictures'][number];
    const all = { pictures: [picture('fa', ['fa']), picture('old', ['old']), picture('page', ['deep', 'other'])] } as KubiPictures;
    const layers = [{ id: 'fa', about: 'A' }, { id: 'deep', about: 'Deep in the page' }];
    assert.deepEqual(picturesOf(all, layers).map((p) => p.frameId), ['fa', 'page']);
    assert.deepEqual(picturesOf(null, layers), []);
    assert.equal(aboutOf(all.pictures[0], layers), 'A');
    assert.equal(aboutOf(all.pictures[2], layers), 'Deep in the page');
    assert.equal(aboutOf(all.pictures[1], layers), undefined);
  });

  test('of a page with too many frames, what was drawn is among those taken, in canvas order', () => {
    const page = Array.from({ length: 30 }, (_, i) => ({ id: `f${i}` }));
    const taken = framesToTake(page, new Set(['f25', 'f28'])).map((f) => f.id);
    assert.equal(taken.length, KUBI_PREVIEW_FRAMES_MAX);
    assert.deepEqual([taken[0], ...taken.slice(-3)], ['f0', 'f17', 'f25', 'f28']);
    assert.deepEqual(framesToTake(page.slice(0, 3), new Set(['f2'])).map((f) => f.id), ['f0', 'f1', 'f2']);
    assert.equal(framesToTake(page, new Set(page.map((f) => f.id))).length, KUBI_PREVIEW_FRAMES_MAX);
  });

  test('asked for again once something was drawn after them, or the whole page is wanted', () => {
    const held = { drawn: 't1', all: false } as KubiPictures;
    assert.equal(wantsPictures(null, { drawn: 't1', all: false }), true);
    assert.equal(wantsPictures(held, { drawn: 't1', all: false }), false);
    assert.equal(wantsPictures(held, { drawn: 't2', all: false }), true);
    assert.equal(wantsPictures(held, { drawn: 't1', all: true }), true);
    assert.equal(wantsPictures({ ...held, all: true }, { drawn: 't1', all: false }), false);
  });
});

describe('what the bridge says', () => {
  const now = () => read(() => useDesignPreviews('s1'));
  const pictures = { drawn: 't1', pictures: [{ captureId: 'c1', thumbId: 'm1' }] } as KubiPictures;
  const idle = { pictures: null, progress: null, problem: null, error: null, gone: false };
  test('the last pictures stay while new ones are taken, and when that fails', () => {
    assert.deepEqual(now(), idle);
    applyKubiPreviewResult('s1', { pictures });
    applyKubiPreviewProgress('s1', { done: 0, total: 0 });
    assert.deepEqual(now(), { ...idle, pictures, progress: { done: 0, total: 0 } });
    // The bridge restarted, or they expired: it has none to send along with what went wrong.
    applyKubiPreviewResult('s1', { pictures: null, problem: 'failed', error: 'Why.' });
    assert.deepEqual(now(), { ...idle, pictures, problem: 'failed', error: 'Why.' });
    assert.equal(read(() => useDesignPreviews('s2')).pictures, null, "another session's");
  });

  test('how far it is goes with the link that said so', () => {
    applyKubiPreviewProgress('s1', { done: 1, total: 5 });
    dropKubiPreviewProgress('s1');
    assert.equal(now().progress, null);
    assert.equal(now().pictures, pictures);
  });

  test('one that expired is noticed when it is read, unless it has been replaced', () => {
    applyKubiPreviewResult('s1', { pictures });
    noteKubiPictureGone('s1', 'an-older-one');
    assert.equal(now().gone, false);
    noteKubiPictureGone('s1', 'm1');
    assert.equal(now().gone, true);
    assert.equal(now().pictures, pictures, 'still shown, until the new ones are there');
    applyKubiPreviewResult('s1', { pictures });
    assert.equal(now().gone, false);
  });
});

describe('in words', () => {
  const idle = { progress: null, problem: null, error: null };
  const mac = { connected: true, bridgeAttached: true, able: true };
  test('what the machine cannot do comes first', () => {
    // As everywhere: a link on its way back is not an offline machine.
    assert.match(previewStatus(idle, { ...mac, connected: false, bridgeAttached: false })!.text, /Connecting/);
    assert.match(previewStatus(idle, { ...mac, bridgeAttached: false })!.text, /offline/);
    assert.match(previewStatus(idle, { ...mac, able: undefined })!.text, /Update Lines/);
    assert.match(previewStatus(idle, { ...mac, able: false })!.text, /need the Lines desktop app/);
    assert.equal(previewStatus(idle, mac), null);
  });
  test('then how far it is, or what went wrong', () => {
    assert.deepEqual(previewStatus({ ...idle, progress: { done: 0, total: 0 } }, mac), { text: 'Starting the design window on your Mac', busy: true });
    assert.deepEqual(previewStatus({ ...idle, progress: { done: 1, total: 5 } }, mac), { text: 'Taking 2 of 5', busy: true });
    assert.deepEqual(previewStatus({ ...idle, problem: 'failed', error: 'Why.' }, mac), { text: 'The pictures could not be taken.', retry: true, detail: 'Why.' });
    assert.match(previewStatus({ ...idle, problem: 'signedOut' }, mac)!.text, /signed out/);
    assert.match(previewStatus({ ...idle, problem: 'noShell' }, mac)!.text, /desktop app/);
  });
});
