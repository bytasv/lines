import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ServerMessage, SessionMeta, SessionStatus } from '@lines/shared';
import {
  hasDesktopShell,
  reportActivity,
  reportRelayStatus,
  requestKubiShot,
  resetActivityForTests,
  UpdateManager,
} from './updates.ts';

/**
 * A restart always kills in-flight turns — bridge and worker go down together
 * under one atomic app update. So the only interesting behaviour here is the
 * refusal, and the fact that none of it exists outside the desktop shell.
 */

const session = (status: SessionStatus): SessionMeta => ({ id: 's', status }) as SessionMeta;

function manager(sessions: SessionMeta[]) {
  const sent: ServerMessage[] = [];
  const mgr = new UpdateManager(
    () => sessions,
    (msg) => sent.push(msg),
  );
  return { mgr, sent };
}

/**
 * Pretend the tray app spawned us — and that the channel is open, since every
 * send is guarded on `process.connected` and a test run has no real IPC channel.
 */
function withSend<T>(fn: (calls: unknown[]) => T): T {
  const original = process.send;
  const connected = Object.getOwnPropertyDescriptor(process, 'connected');
  const calls: unknown[] = [];
  (process as { send?: unknown }).send = (msg: unknown) => {
    calls.push(msg);
    return true;
  };
  Object.defineProperty(process, 'connected', { value: true, configurable: true });
  // Set when the suite runs from a shell the Lines dev supervisor started, and it
  // turns the desktop-shell path off entirely.
  const supervised = process.env.LINES_DEV_SUPERVISED;
  delete process.env.LINES_DEV_SUPERVISED;
  try {
    return fn(calls);
  } finally {
    if (supervised !== undefined) process.env.LINES_DEV_SUPERVISED = supervised;
    (process as { send?: unknown }).send = original;
    if (connected) Object.defineProperty(process, 'connected', connected);
    else delete (process as { connected?: unknown }).connected;
  }
}

test('an idle app restarts on request', () => {
  withSend((calls) => {
    const { mgr } = manager([session('idle'), session('done')]);
    assert.equal(mgr.busy, false);
    assert.equal(mgr.requestRestart(), true);
    assert.deepEqual(calls, [{ type: 'updateRestartRequest' }]);
  });
});

test('a running turn blocks the restart', () => {
  withSend((calls) => {
    const { mgr } = manager([session('idle'), session('running')]);
    assert.equal(mgr.busy, true);
    assert.equal(mgr.requestRestart(), false);
    assert.deepEqual(calls, [], 'the shell must not even be asked');
    assert.equal(mgr.current().restartBlocked, true);
  });
});

test('a check is passed to the shell, also while a session is running', () => {
  for (const status of ['idle', 'running'] as const) {
    withSend((calls) => {
      const { mgr } = manager([session(status)]);
      // Unlike a restart, a check kills nothing, so a live turn must not refuse it.
      assert.equal(mgr.requestCheck(), true);
      assert.deepEqual(calls, [{ type: 'updateCheckRequest' }]);
    });
  }
});

test('a check is not sent into a closed shell channel', () => {
  withSend((calls) => {
    Object.defineProperty(process, 'connected', { value: false, configurable: true });
    const { mgr } = manager([session('idle')]);
    assert.equal(mgr.requestCheck(), false);
    assert.deepEqual(calls, []);
  });
});

test('only a running turn or a live background task blocks it', () => {
  withSend(() => {
    // A parked waiting-approval step has no live turn and is persisted on the
    // meta, so it survives the restart; waiting-permission is recovered as an
    // interrupted turn. Neither is CLI work a restart would silently kill.
    {
      const { mgr } = manager([session('running')]);
      assert.equal(mgr.requestRestart(), false, 'running must block a restart');
    }
    for (const status of ['waiting-permission', 'waiting-approval', 'idle', 'done', 'error'] as const) {
      const { mgr } = manager([session(status)]);
      assert.equal(mgr.requestRestart(), true, `${status} must not block a restart`);
    }
  });
});

test('an idle session with a live background task blocks it', () => {
  withSend((calls) => {
    const idle = {
      ...session('idle'),
      backgroundTasks: [{ id: 't1', type: 'bash', description: 'npm run watch' }],
    } as SessionMeta;
    const { mgr } = manager([idle]);
    assert.equal(mgr.busy, true);
    assert.equal(mgr.requestRestart(), false);
    assert.deepEqual(calls, []);
  });
});

test('current() names the blocking sessions only', () => {
  const { mgr } = manager([
    { id: 'a', name: 'Alpha', status: 'running' } as SessionMeta,
    { id: 'b', name: 'Beta', status: 'waiting-approval' } as SessionMeta,
    {
      id: 'c',
      name: 'Gamma',
      status: 'idle',
      backgroundTasks: [{ id: 't', type: 'subagent', description: 'x' }],
    } as SessionMeta,
    { id: 'd', name: 'Delta', status: 'idle' } as SessionMeta,
  ]);
  const status = mgr.current();
  assert.equal(status.restartBlocked, true);
  assert.deepEqual(status.restartBlockers, [
    { id: 'a', title: 'Alpha' },
    { id: 'c', title: 'Gamma' },
  ]);
});

test('without the desktop shell it is completely inert', () => {
  const original = process.send;
  (process as { send?: unknown }).send = undefined;
  try {
    const { mgr, sent } = manager([session('idle')]);
    assert.equal(mgr.supervised, false);
    // Tilt and `npm run dev` must never see an update path at all.
    assert.equal(mgr.requestRestart(), false);
    assert.equal(mgr.requestCheck(), false);
    assert.deepEqual(sent, []);
  } finally {
    (process as { send?: unknown }).send = original;
  }
});

test('status from the shell is broadcast with the live busy flag folded in', () => {
  const { mgr, sent } = manager([session('running')]);
  process.emit('message', { type: 'updateStatus', status: { state: 'ready', version: '1.2.3' } } as never, undefined);

  const msg = sent.at(-1) as { type: string; status: { state: string; version: string; restartBlocked: boolean } };
  assert.equal(msg.type, 'updateStatus');
  assert.equal(msg.status.state, 'ready');
  assert.equal(msg.status.version, '1.2.3');
  // The shell cannot know this; the bridge supplies it.
  assert.equal(msg.status.restartBlocked, true);
  assert.equal(mgr.current().restartBlocked, true);
});

test('the check fields from the shell reach the browser unchanged', () => {
  const { mgr, sent } = manager([session('idle')]);
  const check = { canCheck: true, checking: false, checkedAt: 1_700_000_000_000 };
  process.emit('message', { type: 'updateStatus', status: { state: 'idle', ...check } } as never, undefined);

  const { status } = sent.at(-1) as { status: Record<string, unknown> };
  const current = mgr.current();
  for (const key of ['canCheck', 'checking', 'checkedAt'] as const) {
    assert.equal(status[key], check[key]);
    assert.equal(current[key], check[key]);
  }
});

test('a ready update is re-sent when a session starts or finishes', () => {
  // The shell sends 'ready' once. Without this, the Restart button would keep the
  // busy flag from that moment: blocked for good after a turn ends, or offered
  // while one is running.
  const sessions = [session('idle')];
  const { mgr, sent } = manager(sessions);
  process.emit('message', { type: 'updateStatus', status: { state: 'ready', version: '1.2.3' } } as never, undefined);
  assert.equal(sent.length, 1);

  mgr.syncBlocked();
  assert.equal(sent.length, 1, 'an unchanged flag sends nothing');

  sessions[0] = session('running');
  mgr.syncBlocked();
  assert.equal(sent.length, 2);
  assert.equal((sent[1] as { status: { restartBlocked: boolean } }).status.restartBlocked, true);

  sessions[0] = session('done');
  mgr.syncBlocked();
  assert.equal(sent.length, 3);
  assert.equal((sent[2] as { status: { restartBlocked: boolean } }).status.restartBlocked, false);
});

test('a ready update is re-sent when the blocker set changes but stays blocked', () => {
  // The banner counts blockers, so one session becoming two must reach the
  // browser even though `restartBlocked` reads true both times.
  const sessions: SessionMeta[] = [{ id: 'a', name: 'A', status: 'running' } as SessionMeta];
  const { mgr, sent } = manager(sessions);
  process.emit('message', { type: 'updateStatus', status: { state: 'ready', version: '1.2.3' } } as never, undefined);
  const before = sent.length;

  sessions.push({ id: 'b', name: 'B', status: 'running' } as SessionMeta);
  mgr.syncBlocked();
  assert.equal(sent.length, before + 1);
  const status = (sent.at(-1) as { status: { restartBlocked: boolean; restartBlockers: unknown[] } }).status;
  assert.equal(status.restartBlocked, true);
  assert.equal(status.restartBlockers.length, 2);

  mgr.syncBlocked();
  assert.equal(sent.length, before + 1, 'an unchanged set sends nothing');
});

test('only a ready update is re-sent on a busy change', () => {
  const sessions = [session('idle')];
  const { mgr, sent } = manager(sessions);
  for (const state of ['idle', 'available', 'downloading', 'error'] as const) {
    process.emit('message', { type: 'updateStatus', status: { state } } as never, undefined);
    const before = sent.length;
    sessions[0] = session(sessions[0].status === 'running' ? 'done' : 'running');
    mgr.syncBlocked();
    assert.equal(sent.length, before, `${state} carries nothing a browser acts on`);
  }
});

test('a failed check reaches the browser as an error with its message intact', () => {
  // The shell now emits 'error' routinely — a rejected checkForUpdates, a dev
  // build with no feed, an updater that would not start — rather than only in
  // theory, and the banner has nothing else to render from.
  const { mgr, sent } = manager([session('running')]);
  process.emit(
    'message',
    { type: 'updateStatus', status: { state: 'error', message: 'getaddrinfo ENOTFOUND' } } as never,
    undefined,
  );

  const msg = sent.at(-1) as { type: string; status: { state: string; message: string; restartBlocked: boolean } };
  assert.equal(msg.type, 'updateStatus');
  assert.equal(msg.status.state, 'error');
  assert.equal(msg.status.message, 'getaddrinfo ENOTFOUND');
  // Folded in the same way as on any other state, so an error does not read as
  // "safe to restart".
  assert.equal(msg.status.restartBlocked, true);
  assert.equal(mgr.current().state, 'error');
});

test('relay transitions reach the shell over the same channel', () => {
  withSend((calls) => {
    reportRelayStatus({ connected: true });
    // 1008 is the relay refusing this device — the shell turns that into
    // "Not paired", so the code has to survive the hop.
    reportRelayStatus({ connected: false, code: 1008, reason: 'unauthorized' });
    assert.deepEqual(calls, [
      { type: 'relayStatus', status: { connected: true } },
      { type: 'relayStatus', status: { connected: false, code: 1008, reason: 'unauthorized' } },
    ]);
  });
});

test('relay reporting is inert without the desktop shell', () => {
  const original = process.send;
  const connected = Object.getOwnPropertyDescriptor(process, 'connected');
  (process as { send?: unknown }).send = undefined;
  // `connected` is forced on so the missing `send` is what is under test here,
  // rather than the closed-channel guard short-circuiting ahead of it.
  Object.defineProperty(process, 'connected', { value: true, configurable: true });
  try {
    // Under Tilt and `npm run dev` there is no parent listening; this must not throw.
    reportRelayStatus({ connected: true });
  } finally {
    (process as { send?: unknown }).send = original;
    if (connected) Object.defineProperty(process, 'connected', connected);
    else delete (process as { connected?: unknown }).connected;
  }
});

test('relay reporting is inert once the shell channel closes', () => {
  const original = process.send;
  const connected = Object.getOwnPropertyDescriptor(process, 'connected');
  // A send into a closed channel throws synchronously, which is what killed the
  // shell on the other side of this contract.
  (process as { send?: unknown }).send = () => {
    throw new Error('Channel closed');
  };
  Object.defineProperty(process, 'connected', { value: false, configurable: true });
  try {
    reportRelayStatus({ connected: true });
  } finally {
    (process as { send?: unknown }).send = original;
    if (connected) Object.defineProperty(process, 'connected', connected);
    else delete (process as { connected?: unknown }).connected;
  }
});

test('activity reaches the shell once per transition, not once per broadcast', () => {
  withSend((calls) => {
    resetActivityForTests();
    // The bridge calls this on every session upsert and again on a 30s tick, so
    // the dedupe is what keeps a busy machine from flooding the IPC channel.
    reportActivity(true);
    reportActivity(true);
    reportActivity(false);
    reportActivity(false);
    reportActivity(true);
    assert.deepEqual(calls, [
      { type: 'activity', busy: true },
      { type: 'activity', busy: false },
      { type: 'activity', busy: true },
    ]);
  });
  resetActivityForTests();
});

test('activity reporting is inert without the desktop shell', () => {
  const original = process.send;
  (process as { send?: unknown }).send = undefined;
  try {
    resetActivityForTests();
    // Tilt and `npm run dev` have no parent listening; this must not throw.
    reportActivity(true);
  } finally {
    (process as { send?: unknown }).send = original;
    resetActivityForTests();
  }
});

const VIEW = { width: 1440, height: 900 };

test('a photograph of the Design worker is asked of the shell, and each answer finds its own request', async () => {
  // Kept open past the sends: the answers come later, as the shell's do.
  const asked: { type: string; id: string }[] = [];
  const [first, second, third] = withSend((calls) => {
    assert.equal(hasDesktopShell(), true);
    const waiting = [requestKubiShot({ view: VIEW }), requestKubiShot({ view: VIEW }), requestKubiShot({ view: VIEW })];
    asked.push(...(calls as typeof asked));
    return waiting;
  });
  assert.deepEqual(asked.map((c) => c.type), ['kubiShotWanted', 'kubiShotWanted', 'kubiShotWanted']);
  const answer = (msg: object) => process.emit('message', { type: 'kubiShot', ...msg }, undefined);
  answer({ id: 'nobody', ok: true });
  answer({ id: asked[1].id, ok: true, png: Buffer.from('full').toString('base64'), thumb: Buffer.from('small').toString('base64') });
  answer({ id: asked[0].id, ok: true });
  answer({ id: asked[2].id, ok: false, error: 'The Design worker is not open.' });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(await second, { ok: true, picture: { png: Buffer.from('full'), thumb: Buffer.from('small') } });
  assert.deepEqual(await third, { ok: false, error: 'The Design worker is not open.' });
});

test('a shell that never answers does not hold the pictures up for ever', async () => {
  const hold = setInterval(() => {}, 1000);
  const shot = withSend(() => requestKubiShot({ view: VIEW }, 10));
  assert.deepEqual(await shot, { ok: false, error: 'The desktop app did not answer in time.' });
  clearInterval(hold);
});

test('without the desktop app there is nothing to photograph with', async () => {
  const original = process.send;
  (process as { send?: unknown }).send = undefined;
  try {
    assert.equal(hasDesktopShell(), false);
    assert.equal((await requestKubiShot({ view: VIEW })).ok, false);
  } finally {
    (process as { send?: unknown }).send = original;
  }
  // Under Tilt a supervisor listens on the same channel, with no windows of its own.
  withSend(() => {
    process.env.LINES_DEV_SUPERVISED = '1';
    try {
      assert.equal(hasDesktopShell(), false);
    } finally {
      delete process.env.LINES_DEV_SUPERVISED;
    }
  });
});
