import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { draftFor } from '../../../shared/genAi.ts';
import { CURATED, type CuratedModel } from './curated.ts';
import { createFal } from './fal.ts';
import { ProviderError, type GenProvider } from './provider.ts';
import { createProviders, type GenProviders } from './providers.ts';
import { TOOLS } from './testKit.ts';
import { createWiro } from './wiro.ts';

/**
 * What the rest of Gen AI counts on from every provider, whichever it is: a new one gets a
 * line in CASES, and has to pass what is here.
 */

type Answer = (url: string) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Case {
  /** The provider on a network that answers so. */
  on(answer: Answer): GenProvider;
  /** One of its models. */
  entry: CuratedModel;
  /** Its own ways to say things. */
  taken: () => Response;
  busy: () => Response;
  no: () => Response;
  noId: () => Response;
  /** A run by its state, for whichever address is asked. */
  run: Record<'waiting' | 'succeeded' | 'failed' | 'canceled', Answer>;
}

const on = (id: keyof GenProviders) => (answer: Answer): GenProvider => {
  const net = (async (url: string) => answer(url)) as unknown as typeof fetch;
  return createProviders({ wiro: createWiro({ apiKey: 'k', fetch: net }), fal: createFal({ apiKey: 'k', fetch: net }) })[id];
};
const wiroTask = (task: object) => () => json({ result: true, tasklist: [task] });
const falRun = (status: object, result: () => Response): Answer => (url) => (url.endsWith('/status') ? json(status) : result());

const CASES: Record<keyof GenProviders, Case> = {
  wiro: {
    on: on('wiro'),
    entry: CURATED.find((c) => c.slug === 'google/nano-banana-2')!,
    taken: () => json({ result: true, taskid: '7' }),
    busy: () => json({ result: false, errors: [{ code: 96, message: 'you can run up to 2 tasks' }] }),
    no: () => json({ result: false, errors: [{ code: 97, message: 'Insufficient balance' }] }),
    noId: () => json({ result: true }),
    run: {
      waiting: wiroTask({ status: 'task_queue' }),
      succeeded: wiroTask({ status: 'task_postprocess_end', pexit: '0', outputs: [{ url: 'https://x/0.png', contenttype: 'image/png' }] }),
      failed: wiroTask({ status: 'task_postprocess_end', pexit: '1', debugerror: 'flagged by safety' }),
      canceled: wiroTask({ status: 'task_cancel' }),
    },
  },
  fal: {
    on: on('fal'),
    entry: CURATED.find((c) => c.slug === 'krea/krea-3')!,
    taken: () => json({ status: 'IN_QUEUE', request_id: '7' }),
    busy: () => json({ error: 'Queue is full' }, 429),
    no: () => json({ detail: 'User is locked. Reason: Exhausted balance.' }, 403),
    noId: () => json({ status: 'IN_QUEUE' }),
    run: {
      waiting: falRun({ status: 'IN_PROGRESS' }, () => json({ detail: 'Request is still in progress' }, 400)),
      succeeded: falRun({ status: 'COMPLETED' }, () => json({ images: [{ url: 'https://x/0.png', content_type: 'image/png' }] })),
      failed: falRun({ status: 'COMPLETED', error: 'Unprocessable' }, () => json({ detail: [{ type: 'content_policy_violation', msg: 'flagged by a content checker' }] }, 422)),
      canceled: falRun({ status: 'COMPLETED', error: 'cancelled', error_type: 'client_cancelled' }, () => json({ detail: 'cancelled' }, 499)),
    },
  },
};

for (const [id, c] of Object.entries(CASES)) {
  describe(`${id} as a provider`, () => {
    const refusal = async (answer: Answer): Promise<ProviderError> => {
      let asked = 0;
      const err = await c.on((url) => (asked++, answer(url))).submit('a/b/c', {}).then(() => assert.fail('it should have been refused'), (e) => e);
      assert.ok(err instanceof ProviderError, String(err));
      assert.equal(asked, 1, 'a submit is sent once, whatever came of it');
      return err;
    };

    test('has its own id, and a key or none', () => {
      assert.equal(c.on(() => json({})).id, id);
      assert.equal(c.entry.provider, id);
      const none = createProviders({ wiro: createWiro({}), fal: createFal({}) });
      assert.equal(none[id as keyof GenProviders].configured, false);
    });

    test('each refusal has its verdict', async () => {
      assert.equal((await refusal(c.busy)).verdict, 'busy');
      assert.equal((await refusal(c.no)).verdict, 'refused');
    });

    test('an answer that never came, broke, or has no id may have started a run', async () => {
      for (const answer of [() => Promise.reject(new TypeError('fetch failed')), () => json({ detail: 'x', errors: [{ code: 0 }] }, 500), () => new Response('<html>', { status: 502 }), c.noId]) assert.equal((await refusal(answer)).verdict, 'unknown');
    });

    test('our account’s troubles are not the user’s to read', async () => {
      const words = c.on(() => json({})).submitError(await refusal(c.no));
      assert.equal(words.code, 'provider');
      assert.doesNotMatch(words.message, /balance|locked|key/i);
    });

    test('a run is started, followed and stopped by the id it was given', async () => {
      const runId = await c.on(c.taken).submit('a/b/c', {});
      assert.ok(runId);
      for (const [state, answer] of Object.entries(c.run)) assert.equal((await c.on(answer).task(runId)).state, state);
      const done = await c.on(c.run.succeeded).task(runId);
      assert.deepEqual(done.outputs, [{ url: 'https://x/0.png', mime: 'image/png' }]);
      const failed = await c.on(c.run.failed).task(runId);
      assert.equal(c.on(() => json({})).taskError(failed.error).code, 'safety');
      await c.on(() => json({ result: true, status: 'OK' })).stop(runId);
      await assert.rejects(c.on(() => json({ result: false, errors: [{ code: 0, message: 'no' }], detail: 'no' }, 500)).stop(runId));
    });

    test('one that cannot be read just now is an error, never an end', async () => {
      const runId = await c.on(c.taken).submit('a/b/c', {});
      for (const answer of [() => Promise.reject(new TypeError('fetch failed')), () => json({ detail: 'x', errors: [{ code: 0 }] }, 500)]) await assert.rejects(c.on(answer).task(runId), ProviderError);
    });

    test('what it says of a model makes one, again and again, and a run has its fields', async () => {
      const p = c.on((url) => json({ tool: [TOOLS[c.entry.slug]], url }));
      const source = (await p.read(c.entry))!;
      const m = p.model(c.entry, source);
      assert.deepEqual(p.model(c.entry, source === 'code' ? source : JSON.parse(JSON.stringify(source))), m);
      assert.deepEqual([m.slug, m.provider], [c.entry.slug, id]);
      assert.equal(p.input(m, draftFor(m, { prompt: 'a cat' }), { files: [], count: 1, seed: 5 }).prompt, 'a cat');
    });
  });
}

test('a model its provider has dropped is null, and a run of one is refused in those words', async () => {
  assert.equal(await CASES.wiro.on(() => json({ tool: [], errors: [{ code: 1 }] })).read(CASES.wiro.entry), null);
  // fal's are in our own code: what tells is the submit.
  const fal = CASES.fal.on(() => json({ detail: 'Application not found' }, 404));
  const err = await fal.submit('a/b', {}).then(() => assert.fail(), (e) => e);
  assert.match(fal.submitError(err).message, /no longer offered/);
});
