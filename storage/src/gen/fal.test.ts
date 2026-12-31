import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FILES_KEPT_S, FalError, createFal, falSubmitError, requestUrl } from './fal.ts';
import { SAVE_LIMIT_MS } from './jobs.ts';
import { taskError } from './provider.ts';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
function client(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fal = createFal({
    apiKey: 'secret',
    baseUrl: 'https://queue.test',
    fetch: (async (url: string, init: RequestInit) => {
      const call = { url, method: init.method!, headers: init.headers as Record<string, string>, body: init.body && JSON.parse(String(init.body)) };
      calls.push(call);
      return answer(call);
    }) as unknown as typeof fetch,
  });
  return { fal, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** A run whose status and result are these. */
const ended = (result: unknown, status = 200, more: object = {}) => client(({ url }) => (url.endsWith('/status') ? json({ status: 'COMPLETED', ...more }) : json(result, status)));
const ID = 'krea/v3/edit#r1';

describe('fal client', () => {
  test('submits to the endpoint, with nothing kept there and its files outliving our tries to save them', async () => {
    const { fal, calls } = client(() => json({ status: 'IN_QUEUE', request_id: 'r1' }));
    assert.equal(await fal.submit('krea/v3/edit', { prompt: 'x' }), ID);
    const [{ url, method, headers, body }] = calls;
    assert.deepEqual([url, method, body], ['https://queue.test/krea/v3/edit', 'POST', { prompt: 'x' }]);
    assert.equal(headers.authorization, 'Key secret');
    assert.equal(headers['x-fal-store-io'], '0');
    assert.deepEqual(JSON.parse(headers['x-fal-object-lifecycle-preference']), { expiration_duration_seconds: FILES_KEPT_S });
    assert.ok(FILES_KEPT_S * 1000 > SAVE_LIMIT_MS);
  });

  test('a run is found under owner and app alone', () => {
    assert.equal(requestUrl('blackforestlabs/flux-3.1/fast/edit-image#a-b'), 'https://queue.fal.run/blackforestlabs/flux-3.1/requests/a-b');
    assert.equal(requestUrl('topaz/upscale/image/creative#c'), 'https://queue.fal.run/topaz/upscale/requests/c');
  });

  test('reads several pictures or one, and says that the estimate holds', async () => {
    const many = await ended({ images: [{ url: 'https://f/1', content_type: 'image/png' }, { url: 'https://f/2' }] }).fal.task(ID);
    assert.deepEqual([many.state, many.outputs.map((o) => o.url), many.cost, many.chargedUsd], ['succeeded', ['https://f/1', 'https://f/2'], 'as-expected', null]);
    // Bria answers with both, and `images` may be empty.
    const one = await ended({ image: { url: 'https://f/1' }, images: [] }).fal.task(ID);
    assert.deepEqual(one.outputs, [{ url: 'https://f/1', mime: '' }]);
  });

  test('reads a sound', async () => {
    const song = await ended({ audio: { url: 'https://f/1.mp3', content_type: 'audio/mpeg' }, songs: [{ audio: { url: 'https://f/1.mp3' } }], wav_audio: null }).fal.task(ID);
    assert.deepEqual(song.outputs, [{ url: 'https://f/1.mp3', mime: 'audio/mpeg' }]);
  });

  test('reads clips and sounds that come as lists', async () => {
    for (const field of ['video', 'audio']) assert.deepEqual((await ended({ model: 'sfx-2.1', [field]: [{ url: 'https://f/1' }, { url: 'https://f/2' }] }).fal.task(ID)).outputs.map((o) => o.url), ['https://f/1', 'https://f/2']);
  });

  test('a finished run is read once: its answer is gone there before we give up saving it', async () => {
    const { fal, calls } = ended({ images: [{ url: 'https://f/1' }] });
    const first = await fal.task(ID);
    assert.deepEqual(await fal.task(ID), first);
    assert.deepEqual(calls.map((c) => c.url), ['https://queue.test/krea/v3/requests/r1/status', 'https://queue.test/krea/v3/requests/r1']);
  });

  test('a black picture for an unsafe one is no result, and is paid for', async () => {
    const some = await ended({ images: [{ url: 'https://f/1' }, { url: 'https://f/2' }], has_nsfw_concepts: [true, false] }).fal.task(ID);
    assert.deepEqual(some.outputs.map((o) => o.url), ['https://f/2']);
    const none = await ended({ images: [{ url: 'https://f/1' }], has_nsfw_concepts: [true] }).fal.task(ID);
    assert.deepEqual([none.state, none.cost, taskError(none.error).code], ['failed', 'as-expected', 'safety']);
  });

  test('a failed run says why, and is free only when fal broke', async () => {
    const refused = await ended({ detail: [{ type: 'image_too_large', msg: 'Image too large' }] }, 422, { error: 'x' }).fal.task(ID);
    assert.deepEqual([refused.state, refused.chargedUsd, refused.cost, refused.error], ['failed', null, 'unsaid', 'image_too_large: Image too large']);
    const broke = await ended({ detail: 'Internal error', error_type: 'runner_server_error' }, 500, { error: 'Internal error' }).fal.task(ID);
    assert.deepEqual([broke.state, broke.chargedUsd], ['failed', 0]);
  });

  test('one whose status says nothing of it has failed all the same', async () => {
    // As FLUX answered on 2026-12-31.
    const answered = (detail: unknown) => client(({ url }) => (url.endsWith('/status') ? json({ status: 'COMPLETED' }) : new Response(JSON.stringify({ detail }), { status: 500, headers: { 'x-fal-served-from': 'a-runner' } })));
    const task = await answered([{ loc: ['body'], msg: 'Downstream service error', type: 'downstream_service_error' }]).fal.task(ID);
    assert.deepEqual([task.state, task.chargedUsd, task.error], ['failed', 0, 'downstream_service_error: Downstream service error']);
    // And Krea.
    assert.equal((await answered('Internal Server Error').fal.task(ID)).state, 'failed');
  });

  test('costs the units it was billed at our account’s price, and the estimate where that is not told', async () => {
    const run = (price: () => Response) =>
      client(({ url }) =>
        url.includes('/pricing') ? price() : url.endsWith('/status') ? json({ status: 'COMPLETED' }) : new Response(JSON.stringify({ images: [{ url: 'https://f/1' }] }), { headers: { 'x-fal-billable-units': '1.2' } }),
      );
    const told = run(() => json({ prices: [{ endpoint_id: 'krea/v3/edit', unit_price: 0.025, unit: 'megapixels', currency: 'USD' }] }));
    assert.ok(Math.abs((await told.fal.task(ID)).chargedUsd! - 0.03) < 1e-9);
    await told.fal.task('krea/v3/edit#r2');
    assert.equal(told.calls.filter((c) => c.url.includes('/pricing')).length, 1, 'a price is asked for once');
    const untold = await run(() => json({}, 500)).fal.task(ID);
    assert.deepEqual([untold.state, untold.chargedUsd, untold.cost], ['succeeded', null, 'as-expected']);
  });

  test('a result that could not be fetched is asked for again, unless the run is known to have failed', async () => {
    await assert.rejects(ended({ detail: 'x' }, 500).fal.task(ID), FalError);
    const expired = await ended({ detail: 'Request not found' }, 404).fal.task(ID);
    assert.deepEqual([expired.state, expired.cost], ['failed', 'as-expected']);
  });

  test('stops by PUT, and one that has ended already is no error', async () => {
    const { fal, calls } = client(() => json({ status: 'ALREADY_COMPLETED' }, 400));
    await fal.stop(ID);
    assert.deepEqual([calls[0].method, calls[0].url], ['PUT', 'https://queue.test/krea/v3/requests/r1/cancel']);
    await assert.rejects(client(() => json({ status: 'NOT_FOUND' }, 404)).fal.stop(ID));
  });

  test('a refused submit in words', () => {
    assert.deepEqual(falSubmitError(new FalError('value_error: image_urls has 11 items', 'refused', 422)).code, 'input');
    assert.deepEqual(falSubmitError(new FalError('User is locked. Reason: Exhausted balance', 'refused', 403)), { code: 'provider', message: 'The run was turned down' });
  });
});
