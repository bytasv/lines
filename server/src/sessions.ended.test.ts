import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type {
  PermissionRequestData,
  ServerMessage,
  SessionMeta,
  TranscriptEvent,
} from '@lines/shared';
import { formatPlanComments, KEEP_PLANNING_MESSAGE } from '@lines/shared';
import { AuthManager, type TokenRejection } from './auth.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { QUICK_PROMPT } from './quickPrompt.ts';
import { SessionManager } from './sessions.ts';
import { SpendHistory } from './spendHistory.ts';
import { createStore, type Store, type StoredAuth } from './store.ts';

const meta = (id: string): SessionMeta =>
  ({
    id,
    name: id,
    cwd: '/tmp',
    model: 'claude-opus-5-6',
    permissionMode: 'default',
    status: 'running',
    createdAt: 1,
  }) as SessionMeta;

/** What the fake worker was asked to send, message included: a transparent
 *  recovery re-pushes without writing anything to the transcript, so the pushed
 *  message is the only place its content can be asserted. */
interface Push {
  sessionId: string;
  message: Record<string, unknown>;
}

/**
 * A manager over a throwaway store, with token-rejection notifications counted.
 * `rejection` is what the fake AuthManager reports back; `withAuth: false` builds
 * the ambient-token manager, which has no login flow to offer. `realAuth` swaps
 * in an actual AuthManager, and `ids` adds sessions beside s1.
 */
function harness(
  rejection: TokenRejection = { outcome: 'refreshed' },
  withAuth = true,
  { realAuth, ids = ['s1'] }: { realAuth?: AuthManager; ids?: string[] } = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-ended-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify(ids.map(meta)));
  const store = createStore(root);
  let rejections = 0;
  let reports = rejection;
  const auth = realAuth ?? ({
    isSuperseded: () => false,
    getAccessTokenSync: () => 'tok',
    ensureFreshToken: async () => 'tok',
    handleTokenRejected: async () => {
      rejections++;
      return reports;
    },
  } as unknown as AuthManager);
  const broadcasts: ServerMessage[] = [];
  const spendHistory = new SpendHistory(store, (msg) => broadcasts.push(msg));
  const sessions = new SessionManager(
    store,
    new GuardAllowlist(store),
    (msg) => broadcasts.push(msg),
    withAuth ? auth : undefined,
    undefined,
    undefined,
    undefined,
    spendHistory,
  );
  // index.ts wires a worker before any client can prompt; the model and permission
  // setters forward to it, so an unwired manager is not a state production has.
  const closes: string[] = [];
  const pushes: Push[] = [];
  sessions.attachWorker({
    setModel: () => {},
    close: (sessionId: string) => closes.push(sessionId),
    push: (sessionId: string, message: Record<string, unknown>) => pushes.push({ sessionId, message }),
    interrupt: () => {},
  } as never);
  const transcript = () => store.loadTranscript('s1');
  return {
    root,
    sessions,
    spendHistory,
    broadcasts,
    transcript,
    closes,
    pushes,
    rejections: () => rejections,
    /** Change what the next recovery refresh reports — e.g. a machine coming back online. */
    setRejection: (next: TokenRejection) => {
      reports = next;
    },
  };
}

/** The text blocks of a pushed message, joined: what the model was actually sent. */
const pushedText = (push: Push): string => {
  const content = (push.message.message as { content?: { type: string; text?: string }[] }).content ?? [];
  return content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('\n');
};

/** Let the recovery promise and its banner rewrite settle. */
async function drain() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** The trailing transcript event, which is what the web Retry button keys off. */
const lastResult = (events: TranscriptEvent[]) => {
  const last = events.at(-1);
  assert.equal(last?.kind, 'sdk');
  return last!.data as {
    type?: string;
    is_error?: boolean;
    subtype?: string;
    result?: string;
    stopped?: unknown;
    recovering?: unknown;
  };
};

test('a crashed query writes a failed result so the transcript can offer Retry', () => {
  const h = harness();
  h.sessions.handleWorkerEnded('s1', 'read ECONNRESET');
  h.sessions.flushPersist();

  const result = lastResult(h.transcript());
  assert.equal(result.type, 'result');
  assert.equal(result.is_error, true);
  assert.equal(result.subtype, 'error_during_execution');
  assert.equal(result.result, 'read ECONNRESET');
});

test('the failed result lands before the error status, so it is the trailing item', () => {
  const h = harness();
  h.sessions.handleWorkerEnded('s1', 'boom');

  const upserts = h.broadcasts.filter((m) => m.type === 'sessionUpsert');
  assert.equal(upserts.at(-1)?.type === 'sessionUpsert' && upserts.at(-1)?.session.status, 'error');
  // The transcript event is emitted first; the status upsert follows it.
  assert.equal(h.transcript().at(-1)?.kind, 'sdk');
});

test('an ordinary crash does not touch auth', () => {
  const h = harness();
  h.sessions.handleWorkerEnded('s1', 'Claude Code process exited with code 1');
  assert.equal(h.rejections(), 0);
});

/** The CLI's own wording for the case this recovery exists to make actionable. */
const CLI_401 = 'Failed to authenticate. API Error: 401 OAuth access token has expired. Re-authenticate to continue.';

test('a rejected-token crash notifies auth so the login modal can open', () => {
  const h = harness();
  h.sessions.handleWorkerEnded('s1', 'API Error: 401 Unauthorized');
  assert.equal(h.rejections(), 1);
});

/** A revoked token: the wording that fell through raw before, on the 403 the CLI
 *  raises it on as well as the reported 401. */
const CLI_REVOKED = 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.';

test('a revoked token is recognised as an auth failure, not left raw', async () => {
  const h = harness({ outcome: 'refreshed' });
  h.sessions.emitEvent('s1', 'user', { text: 'go on', source: 'user' });
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: CLI_REVOKED,
  });
  await drain();

  // Recognised, refreshed and re-driven: the user is never asked to do anything.
  assert.equal(h.rejections(), 1);
  assert.equal(h.sessions.get('s1')!.errorMessage, undefined);
  assert.equal(h.pushes.length, 1);
});

test('an auth failure drops the query, so Retry cannot reuse the child that failed', async () => {
  const h = harness({ outcome: 'refreshed' });
  h.sessions.handleWorkerEnded('s1', CLI_REVOKED);
  await drain();

  assert.deepEqual(h.closes, ['s1']);
});

test('any failed turn drops its query, so one Retry is enough even unclassified', async () => {
  // The wording-independent half: a child the API has started rejecting is wedged
  // whether or not we recognise what it said, so no failure keeps its query.
  const h = harness();
  h.sessions.handleWorkerEvent('s1', failedResult('Claude Code process exited with code 1'));
  await drain();

  assert.deepEqual(h.closes, ['s1']);
  assert.equal(h.rejections(), 0); // still no token refresh — only auth acts
});

test('a recovered token on a crashed query rewrites the banner to say Retry will now work', async () => {
  // The crashed-query path still settles and still asks for a click: there is no
  // turn left in flight to re-drive (that is handleWorkerEvent's `result` branch,
  // covered by the transparent-recovery tests below).
  const h = harness({ outcome: 'refreshed' });
  h.sessions.handleWorkerEnded('s1', CLI_401);
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.match(meta.errorMessage!, /Retry to continue/);
  assert.equal(meta.errorKind, undefined);
  // The transcript keeps the raw CLI text as the durable diagnostic record.
  assert.equal(lastResult(h.transcript()).result, CLI_401);
});

test('a dead refresh token asks for a sign-in and flags the session', async () => {
  const h = harness({ outcome: 'signed-out' });
  h.sessions.handleWorkerEnded('s1', CLI_401);
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.match(meta.errorMessage!, /Sign in to Claude, then Retry/);
  assert.equal(meta.errorKind, 'auth');
});

test('a transient refresh failure explains itself without offering a sign-in', async () => {
  const h = harness({ outcome: 'refresh-failed', error: new Error('Token refresh failed (500)') });
  h.sessions.handleWorkerEnded('s1', CLI_401);
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.match(meta.errorMessage!, /Could not refresh the Claude login/);
  assert.match(meta.errorMessage!, /500/);
  assert.equal(meta.errorKind, undefined);
});

test('a session that moved on keeps its new status instead of the revised banner', async () => {
  const h = harness({ outcome: 'signed-out' });
  h.sessions.handleWorkerEnded('s1', CLI_401);
  // A queued prompt flushed / the user hit Retry before the refresh resolved.
  h.sessions.setStatus('s1', 'running');
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'running');
  assert.equal(meta.errorMessage, undefined);
  assert.equal(meta.errorKind, undefined);
  // Recovery itself still ran — only the banner rewrite was dropped.
  assert.equal(h.rejections(), 1);
});

test('a failure result carrying only errors[] recovers its reason instead of degrading', async () => {
  const h = harness({ outcome: 'signed-out' });
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    errors: [CLI_401],
  });
  await drain();

  assert.equal(h.rejections(), 1);
  const meta = h.sessions.get('s1')!;
  assert.match(meta.errorMessage!, /Sign in to Claude, then Retry/);
  assert.equal(meta.errorKind, 'auth');
});

test('failTurn is itself a classification point, so every caller is covered', async () => {
  const h = harness();
  h.sessions.failTurn('s1', `Failed to start the turn: ${CLI_401}`);
  await drain();
  assert.equal(h.rejections(), 1);
});

test('the recovery messages cannot re-classify themselves into a loop', async () => {
  const h = harness();
  h.sessions.failTurn('s1', 'Not signed in to Claude. Sign in, then Retry.');
  await drain();
  assert.equal(h.rejections(), 0);

  const h2 = harness();
  h2.sessions.failTurn('s1', 'The Claude login expired and could not be renewed. Sign in to Claude, then Retry.');
  await drain();
  assert.equal(h2.rejections(), 0);
});

test('ambient-token mode keeps the raw message and offers no sign-in', async () => {
  const h = harness({ outcome: 'signed-out' }, false);
  h.sessions.handleWorkerEnded('s1', CLI_401);
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.errorMessage, CLI_401);
  assert.equal(meta.errorKind, undefined);
  assert.equal(h.rejections(), 0);
});

/** The failure this second class of banner exists for: a content-filter block. */
const FILTERED =
  'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Output blocked by content filtering policy"}}';

/** A failed SDK result carrying `text` as its reason. */
const failedResult = (text: string) => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  result: text,
});

test('a blocked request is rewritten into the choices the user actually has', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', failedResult(FILTERED));

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.equal(meta.errorKind, 'filtered');
  assert.match(meta.errorMessage!, /smaller pieces/);
  // No workflow, so nothing to skip — the banner must not offer it.
  assert.equal(meta.errorMessage!.includes('approve the step'), false);
  // The raw text stays in the transcript as the durable diagnostic record.
  assert.equal(lastResult(h.transcript()).result, FILTERED);
  // Classification is local: no token refresh was attempted.
  assert.equal(h.rejections(), 0);
});

test('the other named API failures each get their own banner', () => {
  // Deterministic failures only: an overload is re-driven transparently instead
  // (see the transparent-recovery section), so it has no banner until it gives up.
  const cases: [string, string, RegExp][] = [
    ['context', 'API Error: 400 prompt is too long: 214331 tokens > 200000 maximum', /context window/],
    ['invalid', 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error"}}', /malformed/],
  ];
  for (const [kind, text, banner] of cases) {
    const h = harness();
    h.sessions.handleWorkerEvent('s1', failedResult(text));
    const meta = h.sessions.get('s1')!;
    assert.equal(meta.errorKind, kind, text);
    assert.match(meta.errorMessage!, banner);
  }
});

test('an unrecognised failure keeps its raw text and offers only Retry', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', failedResult('Claude Code process exited with code 1'));

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.errorMessage, 'Claude Code process exited with code 1');
  assert.equal(meta.errorKind, undefined);
});

test('an auth failure still wins over the other classifications', async () => {
  // Auth is the only kind that also acts (one refresh), so its async rewrite must
  // not be pre-empted — even though this text also carries a 400.
  const h = harness({ outcome: 'signed-out' });
  h.sessions.handleWorkerEvent('s1', failedResult(`API Error: 400 Bad Request — ${CLI_401}`));
  await drain();

  assert.equal(h.rejections(), 1);
  assert.equal(h.sessions.get('s1')!.errorKind, 'auth');
});

// ---------------------------------------------------------------------------
// Transparent turn recovery. A rejected token or a momentarily overloaded API
// says nothing about the work, so the turn is re-driven instead of settled: the
// session never leaves 'running', and the failed attempt stays in the transcript
// as a hidden `recovering` result. Only a credential the user has to fix surfaces.
// ---------------------------------------------------------------------------

/** A session one prompt into a turn — what every recovery is anchored to. */
function midTurn(rejection: TokenRejection = { outcome: 'refreshed' }) {
  const h = harness(rejection);
  h.sessions.get('s1')!.turnSource = 'user';
  h.sessions.emitEvent('s1', 'user', { text: 'go on', source: 'user' });
  return h;
}

/** The API's own wording for a transient overload. */
const OVERLOADED = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}';

test('a refreshed token re-sends the same turn instead of settling it', async () => {
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();
  h.sessions.flushPersist();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'running');
  assert.equal(meta.errorMessage, undefined);
  assert.equal(meta.errorKind, undefined);
  assert.equal(meta.turnSource, 'user', 'the turn was never settled');

  assert.equal(h.pushes.length, 1);
  assert.equal(pushedText(h.pushes[0]!), `go on\n${QUICK_PROMPT}`);
  // No second 'user' event: one turn with two attempts, so every turn-scoped scan
  // still slices from the same prompt.
  assert.equal(h.transcript().filter((e) => e.kind === 'user').length, 1);
  // The failed attempt is the durable diagnostic record, stamped to read neutrally.
  const result = lastResult(h.transcript());
  assert.equal(result.recovering, true);
  assert.equal(result.result, CLI_REVOKED);
  // Recovery closes the old query; token replacement may close it idempotently again.
  assert.ok(h.closes.length > 0);
  assert.ok(h.closes.every((id) => id === 's1'), 'only the rejected query is closed');
});

test('a third auth failure on the same turn settles for real', async () => {
  const h = midTurn();
  for (const sent of [1, 2]) {
    h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
    await drain();
    assert.equal(h.sessions.get('s1')!.status, 'running');
    assert.equal(h.pushes.length, sent);
  }
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();
  h.sessions.flushPersist();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.match(meta.errorMessage!, /Retry to continue/); // today's banner, unchanged
  assert.equal(h.pushes.length, 2, 'the budget is spent, so nothing is re-sent');
  assert.equal(lastResult(h.transcript()).recovering, undefined);
});

test('a dead stored credential is the one failure the user is asked to fix', async () => {
  const h = midTurn({ outcome: 'signed-out' });
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.equal(meta.errorKind, 'auth');
  assert.match(meta.errorMessage!, /Sign in to Claude, then Retry/);
  assert.deepEqual(h.pushes, []);
});

test('giving up settles the turn so a workflow step can park on it', async () => {
  const h = midTurn({ outcome: 'signed-out' });
  const completions: [string, string, boolean, boolean][] = [];
  h.sessions.setTurnCompleteListener((id, source, interrupted, failed) =>
    completions.push([id, source, interrupted, failed]),
  );
  h.sessions.get('s1')!.turnSource = 'workflow';
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();

  assert.deepEqual(completions, [['s1', 'workflow', false, true]]);
});

test('a turn being re-driven reports no completion, so no step parks mid-recovery', async () => {
  const h = midTurn();
  const completions: string[] = [];
  h.sessions.setTurnCompleteListener((id) => completions.push(id));
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();

  assert.deepEqual(completions, []);
});

test('the failed attempt still bills what it burned', async () => {
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', {
    ...failedResult(CLI_REVOKED),
    total_cost_usd: 0.2,
    usage: { input_tokens: 900, output_tokens: 100 },
  });
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.totalCostUsd, 0.2);
  assert.equal(meta.totalTokens, 1_000);
});

test('an overloaded turn is re-sent after a backoff, not immediately', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();

  assert.deepEqual(h.pushes, [], 'nothing is re-sent before the backoff elapses');
  assert.equal(h.sessions.get('s1')!.status, 'running');
  assert.equal(h.rejections(), 0, 'an overload is not a token problem');

  t.mock.timers.tick(2_000);
  await drain();
  assert.equal(h.pushes.length, 1);
  assert.equal(pushedText(h.pushes[0]!), `go on\n${QUICK_PROMPT}`);
});

test('a third overload settles with the banner that names the wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  for (const delay of [2_000, 8_000]) {
    h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
    await drain();
    t.mock.timers.tick(delay);
    await drain();
  }
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.equal(meta.errorKind, 'overloaded');
  assert.match(meta.errorMessage!, /Wait a moment/);
  assert.equal(h.pushes.length, 2, 'two re-drives, then the real failure');
});

test('Stop during a recovery abandons it and leaves the session idle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  h.sessions.interrupt('s1');

  t.mock.timers.tick(30_000);
  await drain();

  assert.equal(h.sessions.get('s1')!.status, 'idle');
  assert.deepEqual(h.pushes, []);
});

test('a new prompt supersedes the recovery of the turn before it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  h.sessions.prompt('s1', 'do this instead');
  await drain();

  t.mock.timers.tick(30_000);
  await drain();

  assert.equal(h.pushes.length, 1, 'only the new prompt was sent');
  assert.equal(pushedText(h.pushes[0]!), `do this instead\n${QUICK_PROMPT}`);
});

test('an offline refresh holds the turn rather than spending its attempt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  const h = midTurn({ outcome: 'refresh-failed', error: offline });
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();

  // Held, not failed: no banner, no button, nothing re-sent into a dead network.
  assert.equal(h.sessions.get('s1')!.status, 'running');
  assert.equal(h.sessions.get('s1')!.errorMessage, undefined);
  assert.deepEqual(h.pushes, []);

  // The probe that finally succeeds is the came-back-online signal.
  h.setRejection({ outcome: 'refreshed' });
  t.mock.timers.tick(5_000);
  await drain();

  assert.equal(h.pushes.length, 1);
  assert.equal(pushedText(h.pushes[0]!), `go on\n${QUICK_PROMPT}`);
});

test('a hold that never reconnects fails the turn with the refusal banner', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'EAI_AGAIN' } });
  const h = midTurn({ outcome: 'refresh-failed', error: offline });
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();

  // Past the 5-minute hold budget, probing on a doubling backoff throughout.
  for (let i = 0; i < 12; i++) {
    t.mock.timers.tick(60_000);
    await drain();
  }

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.match(meta.errorMessage!, /Could not refresh the Claude login/);
  assert.equal(meta.errorKind, undefined, 'no sign-in button: the credential is fine');
  assert.deepEqual(h.pushes, []);
});

/**
 * Sessions on an actual AuthManager, each one prompt into a turn sent with
 * `tok0`. Every refresh request hands out the next token (`tok1`, `tok2`, …).
 */
async function onOneToken(t: { after: (fn: () => void) => void }, ids: string[]) {
  const original = globalThis.fetch;
  let refreshes = 0;
  globalThis.fetch = (async () => {
    refreshes++;
    return new Response(
      JSON.stringify({ access_token: `tok${refreshes}`, refresh_token: `r${refreshes}`, expires_in: 86_400 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let saved: StoredAuth | null = {
    version: 1,
    accessToken: 'tok0',
    refreshToken: 'r0',
    expiresAt: Date.now() + 24 * 60 * 60_000,
    scopes: [],
  };
  const auth = new AuthManager({
    loadAuth: () => saved,
    saveAuth: (next: StoredAuth) => (saved = next),
    deleteAuth: () => (saved = null),
  } as unknown as Store);
  const h = harness(undefined, true, { realAuth: auth, ids });
  for (const id of ids) {
    h.sessions.get(id)!.status = 'idle';
    h.sessions.prompt(id, `go on ${id}`);
  }
  // Real I/O promises (Response.json) take more than microtasks.
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  await settle();
  assert.equal(h.pushes.length, ids.length);
  return { ...h, auth, settle, refreshes: () => refreshes };
}

test('parallel sessions on one old token cause a single refresh, and all recover', async (t) => {
  const ids = ['s1', 's2', 's3'];
  const h = await onOneToken(t, ids);
  // Late rejections land past the 5 s memo of the refresh that replaced the token.
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const id of ids) {
    h.sessions.handleWorkerEvent(id, failedResult(CLI_REVOKED));
    await h.settle();
    t.mock.timers.tick(20_000);
  }

  assert.equal(h.refreshes(), 1);
  assert.equal(h.pushes.length, 6, 'each turn was sent again once');
  for (const id of ids) assert.equal(h.sessions.get(id)!.status, 'running');
});

test('a rejection of a replaced token spends no attempt', async (t) => {
  const h = await onOneToken(t, ['s1']);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  // Another session's refresh replaces the token under this turn, over and over:
  // more times than the budget would allow.
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(20_000);
    await h.auth.forceRefresh();
    h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
    await h.settle();
    assert.equal(h.sessions.get('s1')!.status, 'running');
  }
  assert.equal(h.refreshes(), 4, 'the session itself never asked for one');

  // The budget is still whole: two re-sends for the current token, then the failure.
  for (const status of ['running', 'running', 'error']) {
    t.mock.timers.tick(20_000);
    h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
    await h.settle();
    assert.equal(h.sessions.get('s1')!.status, status);
  }
});

test('a replaced token is still re-sent once the budget is spent', async (t) => {
  const h = await onOneToken(t, ['s1']);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(20_000);
    h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
    await h.settle();
  }
  await h.auth.forceRefresh();
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await h.settle();

  assert.equal(h.sessions.get('s1')!.status, 'running');
  assert.equal(lastResult(h.transcript()).recovering, true);
});

test('a crash on a replaced token does not rotate the current one', async (t) => {
  const h = await onOneToken(t, ['s1']);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await h.auth.forceRefresh();
  t.mock.timers.tick(20_000);
  h.sessions.handleWorkerEnded('s1', CLI_REVOKED);
  await h.settle();

  assert.equal(h.refreshes(), 1);
  assert.match(h.sessions.get('s1')!.errorMessage!, /Retry to continue/);
});

/** The `recovering` values the client was sent, repeats dropped. */
const recoveringSent = (h: { broadcasts: ServerMessage[] }) => {
  // Metas are broadcast by reference, so read them as they are sent.
  const seen: (string | undefined)[] = [];
  const push = h.broadcasts.push.bind(h.broadcasts);
  h.broadcasts.push = (...msgs) => {
    for (const m of msgs) {
      if (m.type === 'sessionUpsert' && seen.at(-1) !== m.session.recovering) seen.push(m.session.recovering);
    }
    return push(...msgs);
  };
  return seen;
};

test('the client is told what a turn is waiting for until the new attempt reports', async () => {
  const h = midTurn();
  const seen = recoveringSent(h);
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();
  assert.equal(h.sessions.get('s1')!.recovering, 'auth');

  h.sessions.handleWorkerEvent('s1', { type: 'system', subtype: 'init', model: 'claude-opus-5-6' });
  assert.equal(h.sessions.get('s1')!.recovering, undefined);
  assert.deepEqual(seen.slice(-2), ['auth', undefined]);
});

test('a leftover event of the replaced query does not end the wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  h.sessions.handleWorkerEvent('s1', { type: 'system', subtype: 'commands_changed' });
  assert.equal(h.sessions.get('s1')!.recovering, 'overloaded');

  t.mock.timers.tick(2_000);
  await drain();
  h.sessions.handleWorkerEvent('s1', { type: 'system', subtype: 'init', model: 'claude-opus-5-6' });
  assert.equal(h.sessions.get('s1')!.recovering, undefined);
});

test('only a machine with no network reads as offline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  const h = midTurn({ outcome: 'refresh-failed', error: offline });
  const seen = recoveringSent(h);
  h.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();
  assert.equal(h.sessions.get('s1')!.recovering, 'offline');

  // The endpoint answers again, unhelpfully: that is not offline.
  h.setRejection({ outcome: 'refresh-failed', error: new Error('Token refresh failed (500)') });
  t.mock.timers.tick(5_000);
  await drain();
  assert.equal(h.sessions.get('s1')!.recovering, 'auth');
  assert.deepEqual(seen.slice(-3), ['auth', 'offline', 'auth']);
});

test('Stop, a new prompt and giving up all end the wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stopped = midTurn();
  stopped.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  stopped.sessions.interrupt('s1');
  assert.equal(stopped.sessions.get('s1')!.recovering, undefined);

  const prompted = midTurn();
  prompted.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  prompted.sessions.prompt('s1', 'do this instead');
  assert.equal(prompted.sessions.get('s1')!.recovering, undefined);

  const signedOut = midTurn({ outcome: 'signed-out' });
  signedOut.sessions.handleWorkerEvent('s1', failedResult(CLI_REVOKED));
  await drain();
  assert.equal(signedOut.sessions.get('s1')!.recovering, undefined);
});

test('a recovery cut off by a restart is not still shown after it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', failedResult(OVERLOADED));
  await drain();
  h.sessions.flushPersist();

  const store = createStore(h.root);
  assert.equal(store.loadSessions()[0]!.recovering, 'overloaded', 'persisted mid-recovery');
  const next = new SessionManager(store, new GuardAllowlist(store), () => {});
  assert.equal(next.get('s1')!.recovering, undefined);
  // The hidden attempt left no failed row, so the session has to say it stopped.
  next.reconcileWithWorker([], { autoContinue: false });
  assert.equal(next.get('s1')!.status, 'idle');
  assert.ok(next.get('s1')!.interruptedAt);
});

test('failTurn classifies the same way, so a refused push is covered too', () => {
  const h = harness();
  h.sessions.failTurn('s1', FILTERED);
  assert.equal(h.sessions.get('s1')!.errorKind, 'filtered');
});

test('a Retry after a blocked turn asks for the same result in a different shape', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'Write out the whole licence', source: 'user' });
  h.sessions.handleWorkerEvent('s1', failedResult(FILTERED));

  const last = h.sessions.lastPromptForRetry('s1')!;
  assert.match(last.text, /^Write out the whole licence\n\n/);
  assert.match(last.text, /verbatim/);
  assert.equal(last.source, 'user');
  assert.deepEqual(last.attachments, []);
});

test('a Retry re-sends the prompt untouched where re-phrasing would not help', () => {
  for (const text of [
    'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}',
    'Claude Code process exited with code 1',
  ]) {
    const h = harness();
    h.sessions.emitEvent('s1', 'user', { text: 'go on', source: 'user' });
    h.sessions.handleWorkerEvent('s1', failedResult(text));
    assert.equal(h.sessions.lastPromptForRetry('s1')!.text, 'go on', text);
  }
});

// ---------------------------------------------------------------------------
// Retry after a mid-turn gesture. Answering a card writes no 'user' event, so
// without the gesture scan a Retry re-sends the prompt that opened the turn —
// on a workflow plan step, the whole rendered step template.
// ---------------------------------------------------------------------------

/** The card as it is recorded when it is asked: the only place its tool name lives. */
const permissionRequest = (h: ReturnType<typeof harness>, requestId: string, toolName: string) =>
  h.sessions.emitEvent('s1', 'permission', { requestId, toolName, input: {} });

/** …and as it is recorded when it is answered (`toolName: ''`, by design). */
const permissionResolution = (
  h: ReturnType<typeof harness>,
  requestId: string,
  data: Partial<PermissionRequestData>,
) =>
  h.sessions.emitEvent('s1', 'permission', {
    requestId,
    toolName: '',
    input: {},
    resolution: 'allow',
    resolvedBy: 'user',
    ...data,
  } as PermissionRequestData);

/** A step prompt, a plan, then "Refine with comments" — the reported case. */
function refinedPlan(failure = 'boom') {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  permissionRequest(h, 'p1', 'ExitPlanMode');
  permissionResolution(h, 'p1', {
    resolution: 'deny',
    denyMessage: formatPlanComments([{ id: 'a', quote: 'step 3', note: 'add a rollback' }], 'refine'),
  });
  h.sessions.handleWorkerEvent('s1', failedResult(failure));
  return h;
}

test('a Retry after refining a plan re-sends the notes, not the prompt that opened the turn', () => {
  const last = refinedPlan().sessions.lastPromptForRetry('s1')!;

  assert.match(last.text, /^The previous turn failed before this reached you\./);
  assert.ok(last.text.includes(KEEP_PLANNING_MESSAGE));
  assert.match(last.text, /On "step 3": add a rollback/);
  assert.ok(!last.text.includes('do step 3'), 'the step template is not replayed');
  // A gesture has no attachments of its own; the opening prompt's are not its.
  assert.deepEqual(last.attachments, []);
  assert.equal(last.source, 'workflow', 'inherited from the turn that failed');
});

test('a retry hint still rides the gesture text', () => {
  const last = refinedPlan(FILTERED).sessions.lastPromptForRetry('s1')!;
  assert.match(last.text, /On "step 3": add a rollback/);
  assert.match(last.text, /verbatim/, 'the hint follows the gesture');
});

test('an auto-approved read is not the user speaking, so Retry re-sends the prompt', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  permissionRequest(h, 'p1', 'Read');
  permissionResolution(h, 'p1', { resolvedBy: 'auto', auto: true });
  h.sessions.handleWorkerEvent('s1', failedResult('boom'));

  assert.equal(h.sessions.lastPromptForRetry('s1')!.text, 'do step 3');
});

test('a server-synthesized resolution never becomes retry text', () => {
  for (const resolvedBy of ['workflow-advance', 'recovery'] as const) {
    const h = harness();
    h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
    permissionRequest(h, 'p1', 'ExitPlanMode');
    permissionResolution(h, 'p1', { resolvedBy, denyMessage: 'synthesized' });
    h.sessions.handleWorkerEvent('s1', failedResult('boom'));

    assert.equal(h.sessions.lastPromptForRetry('s1')!.text, 'do step 3', resolvedBy);
  }
});

test('answered questions are replayed as answers, with an instruction not to re-ask', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  permissionRequest(h, 'p1', 'AskUserQuestion');
  permissionResolution(h, 'p1', { answers: { 'Which store?': 'Postgres', 'Which auth?': 'Clerk' } });
  h.sessions.handleWorkerEvent('s1', failedResult('boom'));

  const last = h.sessions.lastPromptForRetry('s1')!;
  assert.match(last.text, /- Which store\?\n  Answer: Postgres/);
  assert.match(last.text, /- Which auth\?\n  Answer: Clerk/);
  assert.match(last.text, /Do not re-ask them/);
});

test('a plain allow is left to the CLI: it re-sends the prompt', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  permissionRequest(h, 'p1', 'Bash');
  permissionResolution(h, 'p1', { updatedInput: { command: 'ls' } });
  h.sessions.handleWorkerEvent('s1', failedResult('boom'));

  assert.equal(h.sessions.lastPromptForRetry('s1')!.text, 'do step 3');
});

test('the newest gesture wins: an interjection outranks the resolution before it', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  permissionRequest(h, 'p1', 'ExitPlanMode');
  permissionResolution(h, 'p1', { resolution: 'deny', denyMessage: 'earlier notes' });
  h.sessions.emitEvent('s1', 'interject', { text: 'also drop the index first' });
  h.sessions.handleWorkerEvent('s1', failedResult('boom'));

  const last = h.sessions.lastPromptForRetry('s1')!;
  assert.match(last.text, /also drop the index first/);
  assert.ok(!last.text.includes('earlier notes'));
});

test('a Retry keeps the attachments of an interjection, with or without text', () => {
  for (const text of ['match this', '']) {
    const h = harness();
    const store = createStore(h.root);
    const data = Buffer.from('png').toString('base64');
    const file = store.saveAttachment('s1', 'shot.png', data);
    const ref = { name: 'shot.png', mediaType: 'image/png', kind: 'image', url: `/attachments/s1/${file}` };
    h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
    h.sessions.emitEvent('s1', 'interject', { text, attachments: [ref] });
    h.sessions.handleWorkerEvent('s1', failedResult('boom'));

    const last = h.sessions.lastPromptForRetry('s1')!;
    assert.ok(!last.text.includes('do step 3'));
    assert.ok(last.text.endsWith(text));
    assert.deepEqual(last.attachments, [{ name: 'shot.png', mediaType: 'image/png', data }]);
    assert.deepEqual(last.stored, [ref]);
  }
});

test('a gesture still staged on the queue is held, not re-sent as a retry', () => {
  const h = harness();
  h.sessions.emitEvent('s1', 'user', { text: 'do step 3', source: 'workflow' });
  h.sessions.emitEvent('s1', 'interject', { text: 'also drop the index first' });
  h.sessions.handleWorkerEvent('s1', failedResult('boom'));
  const meta = h.sessions.get('s1')!;
  meta.queued = [{ id: 'q1', ts: 1, text: 'also drop the index first' }];

  assert.equal(h.sessions.lastPromptForRetry('s1')!.text, 'do step 3');
});

/** How the SDK reports a user interrupt: an error result with no `result` at all. */
const interruptResult = () => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  errors: ['Interrupted by user'],
});

test('a stopped turn is recorded as stopped, not failed', async () => {
  const h = harness();
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', interruptResult());
  await drain();
  h.sessions.flushPersist();

  // Annotated, never rewritten: the raw SDK verdict stays verbatim beside the stamp.
  const result = lastResult(h.transcript());
  assert.equal(result.stopped, true);
  assert.equal(result.is_error, true);
  assert.equal(result.subtype, 'error_during_execution');

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'idle');
  assert.equal(meta.errorMessage, undefined);
  assert.equal(meta.errorKind, undefined);
});

test('a stopped turn keeps its query', async () => {
  // An interrupt leaves the CLI child healthy, so dropping it only buys the next
  // prompt a resume respawn.
  const h = harness();
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', interruptResult());
  await drain();

  assert.deepEqual(h.closes, []);
});

test('a genuine error result is still a failed turn', async () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', interruptResult());
  await drain();
  h.sessions.flushPersist();

  assert.equal(lastResult(h.transcript()).stopped, undefined);
  const meta = h.sessions.get('s1')!;
  assert.equal(meta.status, 'error');
  assert.equal(meta.errorMessage, 'Interrupted by user');
  assert.deepEqual(h.closes, ['s1']);
});

test('the Stop flag is consumed exactly once', async () => {
  // A dangling flag would neutralise the next genuine failure.
  const h = harness();
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', interruptResult());
  await drain();
  h.sessions.handleWorkerEvent('s1', interruptResult());
  await drain();
  h.sessions.flushPersist();

  assert.equal(lastResult(h.transcript()).stopped, undefined);
});

test('a clean end writes no synthetic result', () => {
  const h = harness();
  h.sessions.handleWorkerEnded('s1');
  assert.deepEqual(h.transcript(), []);
});

/**
 * A workflow turn the user stopped, whose `result` has not arrived. Once its query
 * is closed nothing will ever report it — a closed query is killed and sends no
 * `ended` — so the close has to deliver the settle a workflow step parks on.
 */
function stoppedStep() {
  const h = harness();
  const settles: [string, string, boolean, boolean][] = [];
  h.sessions.setTurnCompleteListener((...args) => settles.push(args));
  const m = h.sessions.get('s1')!;
  m.turnSource = 'workflow';
  m.claudeSessionId = 'cli-1';
  h.sessions.emitEvent('s1', 'user', { text: 'do step 1', source: 'workflow' });
  h.sessions.interrupt('s1');
  return { ...h, settles };
}

test('a stopped turn settles when an idle recycle closes its query', () => {
  const h = stoppedStep();
  h.sessions.recycleIdleQueries();

  assert.deepEqual(h.closes, ['s1']);
  assert.deepEqual(h.settles, [['s1', 'workflow', true, false]], 'settled as stopped, not failed');
  assert.equal(h.sessions.get('s1')!.turnSource, undefined);
  assert.deepEqual(h.sessions.devReloadBlockers(), [], 'and the Stop no longer counts as in flight');
});

test('a stopped turn settles when a rewind drops its query', async () => {
  const h = stoppedStep();
  const rewound = await h.sessions.rewindSession('s1', 0);

  assert.equal(rewound.ok, true);
  assert.deepEqual(h.settles, [['s1', 'workflow', true, false]]);
  assert.deepEqual(h.sessions.devReloadBlockers(), []);
});

test('a close under a turn started on top of the Stop leaves that turn alone', () => {
  const h = stoppedStep();
  // A fresh-start step on entry: its own turn already reads 'running' when the
  // old conversation is dropped, and only its prompt, which clears the Stop, is
  // still to come.
  h.sessions.setStatus('s1', 'running');
  h.sessions.resetClaudeSession('s1');

  assert.deepEqual(h.settles, [], 'the new turn was not settled before it ran');
  assert.equal(h.sessions.get('s1')!.turnSource, 'workflow');
});

test('deleting a session mid-Stop leaves nothing blocking a dev reload', () => {
  const h = stoppedStep();
  h.sessions.deleteSession('s1');

  assert.deepEqual(h.settles, [], 'a deleted session has no step left to settle');
  assert.deepEqual(h.sessions.devReloadBlockers(), []);
});

test('an auth-failure result message notifies auth', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: 'OAuth token has expired',
  });
  assert.equal(h.rejections(), 1);
});

test('a successful result message does not notify auth', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', result: 'done' });
  assert.equal(h.rejections(), 0);
});

/**
 * A settled turn's cost/usage payload, the shape the by-model split reads.
 * `cumulativeCostUsd` is what `total_cost_usd` really carries: the running total
 * for the query lifetime so far, not this turn's own spend.
 */
const settled = (cumulativeCostUsd: number, inputTokens: number) => ({
  type: 'result',
  subtype: 'success',
  result: 'done',
  total_cost_usd: cumulativeCostUsd,
  usage: { input_tokens: inputTokens, output_tokens: 0 },
});

test('a settled turn splits its spend under the session model', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.25, 1_000));
  h.sessions.handleWorkerEvent('s1', settled(0.75, 500));

  const meta = h.sessions.get('s1')!;
  assert.deepEqual(meta.costByModel, {
    'claude-opus-5-6': { costUsd: 0.75, tokens: 1_500, turns: 2 },
  });
  const summed = Object.values(meta.costByModel!).reduce((n, s) => n + s.costUsd, 0);
  assert.equal(summed, meta.totalCostUsd);
});

test('a second turn in one query lifetime bills the delta, not the reading', () => {
  const h = harness();
  h.sessions.prompt('s1', 'one');
  h.sessions.handleWorkerEvent('s1', settled(0.25, 1_000));
  h.sessions.prompt('s1', 'two');
  h.sessions.handleWorkerEvent('s1', settled(0.75, 500));

  const meta = h.sessions.get('s1')!;
  // Not 1.0: the second reading already contains the first turn's $0.25.
  assert.equal(meta.totalCostUsd, 0.75);
  assert.equal(meta.lastCostUsd, 0.5);
});

/**
 * A result as the CLI reports it: Claude Code's running total for session `sid`,
 * with one model's cumulative counters, for a turn whose own usage was `turn`.
 */
const reading = (
  sid: string,
  costUsd: number,
  cumulative: [input: number, output: number],
  turn: [input: number, output: number],
  extra: Record<string, unknown> = {},
) => ({
  type: 'result',
  subtype: 'success',
  result: 'done',
  session_id: sid,
  total_cost_usd: costUsd,
  usage: { input_tokens: turn[0], output_tokens: turn[1] },
  modelUsage: {
    'claude-opus-5-6': { inputTokens: cumulative[0], outputTokens: cumulative[1], costUSD: costUsd },
  },
  ...extra,
});

test('a query resumed after a recycle that carries the total on bills only its growth', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', reading('c1', 0.25, [1_000, 100], [1_000, 100]));
  // The settled result left the session idle, so this closes its query. The CLI
  // restores the session's running total on resume — the old rule forgot the
  // last reading here and billed all $0.75 again.
  h.sessions.recycleIdleQueries();
  h.sessions.handleWorkerEvent('s1', reading('c1', 0.75, [1_500, 150], [500, 50]));

  assert.equal(h.sessions.get('s1')!.totalCostUsd, 0.75);
});

test('a query that starts over after a recycle bills its first reading whole', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', reading('c1', 0.25, [1_000, 100], [1_000, 100]));
  h.sessions.recycleIdleQueries();
  // Counters equal to the turn's own usage: the new process started from zero.
  h.sessions.handleWorkerEvent('s1', reading('c1', 0.5, [500, 50], [500, 50]));

  assert.equal(h.sessions.get('s1')!.totalCostUsd, 0.75);
});

test('a new session id starts its own total, billed whole however high it opens', () => {
  // The fresh-start workflow step that was billed $0.18 for $14.62 of work: its
  // new session's total opened above the old one's, so it read as a delta.
  const h = harness();
  h.sessions.handleWorkerEvent('s1', reading('plan', 14.44, [1_000, 50_000], [1_000, 50_000]));
  h.sessions.handleWorkerEvent(
    's1',
    // More in the counters than the turn alone — a subagent ran — so only the
    // session id says this is a new total.
    reading('impl', 14.62, [3_000, 90_000], [2_000, 80_000]),
  );

  assert.equal(h.sessions.get('s1')!.totalCostUsd, 14.44 + 14.62);
});

test('a bridge restart picks the lineage back up from the transcript', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', reading('c1', 0.25, [1_000, 100], [1_000, 100]));
  h.sessions.flushPersist();

  // A new bridge over the same store; the worker — and its query — lived on.
  const store = createStore(h.root);
  const restarted = new SessionManager(store, new GuardAllowlist(store), () => {});
  restarted.attachWorker({ setModel: () => {}, close: () => {}, push: () => {}, interrupt: () => {} } as never);
  restarted.handleWorkerEvent('s1', reading('c1', 0.75, [1_500, 150], [500, 50]));

  // Not $1.00: the first $0.25 was billed before the restart, and is not again.
  assert.equal(restarted.get('s1')!.totalCostUsd, 0.75);
});

test('spend splits by the models that spent it, subagents and helpers included', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'success',
    result: 'done',
    session_id: 'c1',
    total_cost_usd: 0.505,
    usage: { input_tokens: 1_000, output_tokens: 100 },
    modelUsage: {
      'claude-opus-5-6': { inputTokens: 1_000, outputTokens: 100, costUSD: 0.4 },
      // An Explore agent on Sonnet, and a CLI-internal Haiku call under its dated id.
      'claude-sonnet-5-6': { inputTokens: 2_000, outputTokens: 200, costUSD: 0.1 },
      'claude-haiku-4-5-20251001': {
        inputTokens: 900,
        outputTokens: 10,
        costUSD: 0.005,
        canonicalModel: 'claude-haiku-4-5',
      },
    },
  });

  const meta = h.sessions.get('s1')!;
  assert.deepEqual(meta.costByModel, {
    'claude-opus-5-6': { costUsd: 0.4, tokens: 1_100, turns: 1 },
    'claude-sonnet-5-6': { costUsd: 0.1, tokens: 2_200, turns: 1 },
    'claude-haiku-5-5': { costUsd: 0.005, tokens: 910, turns: 1 },
  });
  // Tokens are every model's, not just the main thread's `usage`.
  assert.equal(meta.totalTokens, 1_100 + 2_200 + 910);
  assert.deepEqual(onlyDay(h), meta.costByModel);
});

test('a re-driven turn’s figures add up its attempts, and the next prompt starts them empty', async () => {
  const h = midTurn();
  h.sessions.handleWorkerEvent('s1', { ...failedResult(CLI_REVOKED), total_cost_usd: 0.2 });
  await drain();
  h.sessions.handleWorkerEvent('s1', settled(0.5, 100));

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.totalCostUsd, 0.5);
  assert.equal(meta.lastCostUsd, 0.5, 'the failed attempt’s $0.20 and the last one’s $0.30');

  h.sessions.prompt('s1', 'next');
  assert.equal(h.sessions.get('s1')!.lastCostUsd, undefined);
  assert.equal(h.sessions.get('s1')!.lastTokens, undefined);
});

test('a cumulative reading that went backwards bills whole', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.5, 1_000));
  h.sessions.handleWorkerEvent('s1', settled(0.125, 500));

  assert.equal(h.sessions.get('s1')!.totalCostUsd, 0.625);
});

test('a new lifetime is billed whole even when it opens above the last one', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.25, 1_000));
  // modelUsage is cumulative like the cost, so a per-model total that equals this
  // turn's own usage says the counters just reset — which "the cost went down"
  // would miss here, since $2 is more than $0.25.
  h.sessions.handleWorkerEvent('s1', {
    ...settled(2, 500),
    modelUsage: { 'claude-opus-5-6': { inputTokens: 500 } },
  });

  assert.equal(h.sessions.get('s1')!.totalCostUsd, 2.25);
});

test('switching model mid-session opens a second row instead of moving the first', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.5, 1_000));
  h.sessions.setModel('s1', 'claude-haiku-4-5');
  // A reading below the last one is a restarted lifetime, so it bills whole.
  h.sessions.handleWorkerEvent('s1', settled(0.25, 200));

  const meta = h.sessions.get('s1')!;
  assert.deepEqual(meta.costByModel, {
    'claude-opus-5-6': { costUsd: 0.5, tokens: 1_000, turns: 1 },
    'claude-haiku-5-5': { costUsd: 0.25, tokens: 200, turns: 1 },
  });
});

test('a costless result on a provider that reports cost stays uncosted', () => {
  // The session is on the harness default, an Anthropic model, and Anthropic
  // reports cost — so a result that carries none is a gap, not something to
  // estimate. Filling it in would make one model's row part-reported and
  // part-computed, which is the thing the capability gate exists to prevent.
  const h = harness();
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'success',
    result: 'done',
    usage: { input_tokens: 900, output_tokens: 100 },
  });

  const meta = h.sessions.get('s1')!;
  assert.equal(meta.totalCostUsd, undefined);
  assert.deepEqual(meta.costByModel, {
    'claude-opus-5-6': { costUsd: 0, tokens: 1_000, turns: 1 },
  });
});

test('a codex-shaped result is costed from the price table instead', () => {
  const h = harness();
  h.sessions.setModel('s1', 'gpt-6.1-terra');
  // The codexEvents fixture's usage, verbatim: cached reads are already inside
  // input_tokens, and reasoning is billed as output.
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'success',
    result: 'done',
    usage: {
      input_tokens: 100,
      output_tokens: 30,
      cache_read_input_tokens: 20,
      cache_creation_input_tokens: 5,
      reasoning_output_tokens: 7,
    },
  });

  // (80 × $1 + 20 × $0.05 + 5 × $1 + 37 × $5) / 1M.
  const expected = 271 / 1_000_000;
  const meta = h.sessions.get('s1')!;
  assert.equal(meta.lastCostUsd, expected);
  assert.equal(meta.totalCostUsd, expected);
  assert.deepEqual(meta.costByModel, {
    'gpt-6.1-terra': { costUsd: expected, tokens: 162, turns: 1 },
  });
  // The ledger is fed the same number from the same guard.
  assert.deepEqual(onlyDay(h), meta.costByModel);
});

test('a result carrying neither cost nor usage opens no row', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', result: 'done' });
  assert.equal(h.sessions.get('s1')!.costByModel, undefined);
});

// ---------------------------------------------------------------------------
// The day-resolution ledger. It is fed from the same guard as `costByModel`,
// with the same arguments, so these assert that the two agree — not that a
// second accumulator works.
// ---------------------------------------------------------------------------

/** The one day row a single-day test produces. */
function onlyDay(h: { spendHistory: SpendHistory }) {
  const days = Object.entries(h.spendHistory.snapshot.days);
  assert.equal(days.length, 1, 'one turn, one day');
  return days[0]![1];
}

test('a settled turn opens a day row carrying its billed delta', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.25, 1_000));
  h.sessions.handleWorkerEvent('s1', settled(0.75, 500));

  // The same numbers as costByModel, under the same resolved model id: $0.75, not
  // the $1.00 the two raw readings sum to.
  assert.deepEqual(onlyDay(h), {
    'claude-opus-5-6': { costUsd: 0.75, tokens: 1_500, turns: 2 },
  });
  assert.deepEqual(onlyDay(h), h.sessions.get('s1')!.costByModel);
});

test('a transparently re-driven attempt bills into the day too', async () => {
  const h = midTurn();
  // The failed attempt burned tokens, so it counts — and it is not a settle.
  h.sessions.handleWorkerEvent('s1', {
    ...failedResult(OVERLOADED),
    total_cost_usd: 0.1,
    usage: { input_tokens: 400, output_tokens: 0 },
  });
  await drain();

  assert.deepEqual(onlyDay(h), {
    'claude-opus-5-6': { costUsd: 0.1, tokens: 400, turns: 1 },
  });
  // The attempt did not settle the turn, so the ledger and the session agree
  // about spend while the turn is still open.
  assert.deepEqual(onlyDay(h), h.sessions.get('s1')!.costByModel);
});

test('a result with neither cost nor usage writes no day row at all', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', result: 'done' });
  assert.deepEqual(h.spendHistory.snapshot.days, {});
});

test('a settled turn broadcasts the whole day row, so a dropped one self-heals', () => {
  const h = harness();
  h.sessions.handleWorkerEvent('s1', settled(0.25, 1_000));
  h.sessions.handleWorkerEvent('s1', settled(0.75, 500));

  const rows = h.broadcasts.filter((m) => m.type === 'spendDay');
  assert.equal(rows.length, 2);
  // Not the delta: the second message carries the day as it now stands.
  assert.deepEqual(rows.at(-1), {
    type: 'spendDay',
    day: Object.keys(h.spendHistory.snapshot.days)[0],
    spend: { 'claude-opus-5-6': { costUsd: 0.75, tokens: 1_500, turns: 2 } },
  });
});
