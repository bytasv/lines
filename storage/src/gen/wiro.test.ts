import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, test } from 'node:test';
import { taskError } from './provider.ts';
import { WiroError, createWiro, submitError, wiroSignature } from './wiro.ts';

type Call = { url: string; headers: Record<string, string>; body: unknown };
function client(answer: (call: Call) => Response | Promise<Response>, apiSecret?: string) {
  const calls: Call[] = [];
  const wiro = createWiro({
    apiKey: 'key',
    apiSecret,
    baseUrl: 'https://wiro.test/v1',
    fetch: (async (url: string, init: RequestInit) => {
      const call = { url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      calls.push(call);
      return answer(call);
    }) as unknown as typeof fetch,
  });
  return { wiro, calls };
}
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const verdict = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof WiroError, String(err));
    return err.verdict;
  }
  assert.fail('it should have been refused');
};

describe('wiro client', () => {
  test('signs with the secret and a nonce, and only when there is a secret', async () => {
    assert.equal(wiroSignature('k', 's', '1'), createHmac('sha256', 'k').update('s1').digest('hex'));
    const signed = client(() => ok({ result: true, taskid: '7' }), 'secret');
    await signed.wiro.submit('a/b', {});
    const { headers } = signed.calls[0];
    assert.equal(headers['x-signature'], wiroSignature('key', 'secret', headers['x-nonce']));
    const plain = client(() => ok({ result: true, taskid: '7' }));
    await plain.wiro.submit('a/b', {});
    assert.equal(plain.calls[0].headers['x-api-key'], 'key');
    assert.equal(plain.calls[0].headers['x-signature'], undefined);
  });

  test('submits to the model and reads the task id', async () => {
    const { wiro, calls } = client(() => ok({ result: true, errors: [], taskid: 534574 }));
    assert.equal(await wiro.submit('google/nano-banana-2', { prompt: 'x' }), '534574');
    assert.equal(calls[0].url, 'https://wiro.test/v1/Run/google/nano-banana-2');
    assert.deepEqual(calls[0].body, { prompt: 'x' });
  });

  test('a refusal in a 200 says whether it may have run', async () => {
    const coded = (code: number) => client(() => ok({ result: false, errors: [{ code, message: 'no' }] })).wiro.submit('a/b', {});
    assert.equal(await verdict(coded(96)), 'busy');
    for (const code of [0, 1, 92, 93, 97, 120, 121]) assert.equal(await verdict(coded(code)), 'refused', String(code));
    assert.equal(await verdict(coded(110)), 'unknown', '110 went through: a retry is charged again');
  });

  test('an answer that never came, or makes no sense, is unknown', async () => {
    const gone = client(() => Promise.reject(new TypeError('fetch failed')));
    assert.equal(await verdict(gone.wiro.submit('a/b', {})), 'unknown');
    assert.equal(gone.calls.length, 1, 'and it is not tried again');
    assert.equal(await verdict(client(() => new Response('<html>', { status: 502 })).wiro.submit('a/b', {})), 'unknown');
    assert.equal(await verdict(client(() => ok({ result: false, errors: [{ code: 96 }] }, 500)).wiro.submit('a/b', {})), 'unknown');
    assert.equal(await verdict(client(() => ok({ result: true })).wiro.submit('a/b', {})), 'unknown');
    assert.equal(await verdict(client(() => ok({ errors: [{ code: 0, message: 'bad key' }] }, 401)).wiro.submit('a/b', {})), 'refused');
  });

  test('a run has ended only once it is postprocessed or cancelled', async () => {
    const state = async (task: object) => (await client(() => ok({ result: true, tasklist: [task] })).wiro.task('1')).state;
    const outputs = [{ url: 'https://cdn1.wiro.ai/0.png', contenttype: 'image/png' }];
    for (const status of ['task_queue', 'task_error', 'task_end', 'task_output_full']) assert.equal(await state({ status, pexit: '0', outputs }), 'waiting');
    assert.equal(await state({ status: 'task_postprocess_end', pexit: '0', outputs }), 'succeeded');
    assert.equal(await state({ status: 'task_postprocess_end', pexit: '0', outputs: [] }), 'failed');
    assert.equal(await state({ status: 'task_postprocess_end', pexit: '1', outputs }), 'failed');
    assert.equal(await state({ status: 'task_cancel' }), 'canceled');
  });

  test('reads what was charged apart from the list price', async () => {
    const { wiro } = client(() => ok({ result: true, tasklist: [{ status: 'task_postprocess_end', pexit: '1', totalcost: '0.0035', chargedcost: null }] }));
    const task = await wiro.task('1');
    assert.equal(task.chargedUsd, null);
    assert.equal(task.totalUsd, 0.0035);
  });

  test('stops a run that is past the queue by killing it', async () => {
    const { wiro, calls } = client(({ url }) => ok(url.endsWith('/Cancel') ? { result: false, errors: [{ code: 0, message: 'running' }] } : { result: true, errors: [] }));
    await wiro.stop('9');
    assert.deepEqual(calls.map((c) => c.url.split('/').at(-1)), ['Cancel', 'Kill']);
    const queued = client(() => ok({ result: true, errors: [] }));
    await queued.wiro.stop('9');
    assert.equal(queued.calls.length, 1);
  });

  test('a model gone from the catalogue is null, a failed call is an error', async () => {
    assert.equal(await client(() => ok({ tool: [], errors: [{ code: 1, message: 'not found' }] })).wiro.detail('a/b'), null);
    await assert.rejects(client(() => ok({ errors: [{ code: 0, message: 'down' }] }, 500)).wiro.detail('a/b'));
  });
});

describe('errors in words', () => {
  test('sorts a failed run', () => {
    assert.equal(taskError('Request blocked by our SAFETY system').code, 'safety');
    assert.equal(taskError('Too many requests').code, 'busy');
    assert.equal(taskError('width must be a multiple of 16').code, 'input');
    assert.equal(taskError('CUDA out of memory').code, 'provider');
    assert.ok(taskError('x '.repeat(500)).message.length <= 200);
    assert.ok(taskError('').message);
  });
  test('never tells a user about our balance or limits', () => {
    for (const code of [92, 93, 97]) {
      const e = submitError(new WiroError('Insufficient balance: add funds', 'refused', code));
      assert.equal(e.code, 'provider');
      assert.doesNotMatch(e.message, /balance|funds/i);
    }
    assert.equal(submitError(new WiroError('duration is not an option', 'refused', 120)).code, 'input');
  });
});
