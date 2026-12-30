import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MESSAGE_AUTHZ,
  OWNER_ACCESS,
  authorizeMessage,
  capsForPreset,
  parseShareCaps,
  type ClientMessage,
  type ShareCaps,
  type SharePreset,
  type SocketAccess,
} from '@lines/shared';
import { tokenRefreshAction } from './connectionPolicy.ts';

/**
 * The default-deny gate every client message passes through.
 *
 * The exhaustive `Record<ClientMessage['type'], …>` makes an unclassified message
 * a *compile* error, so this file covers what the compiler cannot: that the
 * classifications are the intended ones, and that a guest cannot reach past their
 * grant. The cases worth caring about are all negative.
 */

/** A grant with exactly the capabilities named — everything else denied. */
const access = (caps: Partial<ShareCaps>, over: Partial<Omit<SocketAccess, 'caps'>> = {}): SocketAccess => ({
  scope: 'machine',
  ...over,
  caps: parseShareCaps(caps),
});

const guest = (preset: SharePreset, over: Partial<SocketAccess> = {}) => ({
  scope: 'machine' as const,
  caps: capsForPreset(preset, over.scope === 'session' ? 'session' : 'machine'),
  ...over,
});

/** Minimal well-formed messages, enough for the gate (which reads type + sessionId). */
const msg = (type: ClientMessage['type'], sessionId = 's1') =>
  ({ type, sessionId }) as unknown as ClientMessage;

describe('MESSAGE_AUTHZ', () => {
  test('the owner may send every classified message', () => {
    for (const type of Object.keys(MESSAGE_AUTHZ) as ClientMessage['type'][]) {
      const verdict = authorizeMessage(msg(type), OWNER_ACCESS);
      assert.equal(verdict.ok, true, `owner must be allowed to send ${type}`);
    }
  });

  test('a guest with no capabilities may only watch and heartbeat', () => {
    // Two classes survive an empty cap set, and only two: socket-level traffic,
    // and the session reads classified `cap: null` — a grant with no capabilities
    // is still a grant, and seeing the session is what it is for. Everything else
    // must deny, which is the default-deny property.
    const bare = access({});
    for (const type of Object.keys(MESSAGE_AUTHZ) as ClientMessage['type'][]) {
      const rule = MESSAGE_AUTHZ[type];
      const allowedWithNoCaps =
        rule.needs === 'connection' || (rule.needs === 'session' && rule.cap === null);
      assert.equal(
        authorizeMessage(msg(type), bare).ok,
        allowedWithNoCaps,
        `${type} with no capabilities should be ${allowedWithNoCaps ? 'allowed' : 'denied'}`,
      );
    }
  });

  test('the never-grantable set stays never-grantable, even for a collaborator', () => {
    // Settings, the guard allowlist, project and worktree management, the Claude
    // account, the step/recipe library, installing an update.
    const ownerOnly = (Object.keys(MESSAGE_AUTHZ) as ClientMessage['type'][]).filter(
      (t) => MESSAGE_AUTHZ[t].needs === 'owner',
    );
    // A canary: if someone reclassifies one of these away from owner-only, the
    // count changes and this test says so out loud.
    assert.ok(ownerOnly.includes('saveSettings'));
    assert.ok(ownerOnly.includes('saveWorkflow'));
    assert.ok(ownerOnly.includes('addGuardAllow'));
    // The Kubi design relay runs in the owner's browser against the owner's Kubi.
    assert.ok(ownerOnly.includes('kubiDesignClaim'));
    assert.ok(ownerOnly.includes('kubiDesignResult'));
    // What the owner has seen of them is the owner's to say.
    assert.ok(ownerOnly.includes('designsSeen'));
    // Pictures of the owner's designs, and the shots of the owner's own window they are made of.
    assert.ok(ownerOnly.includes('kubiPreview'));
    assert.ok(ownerOnly.includes('kubiPreviewShot'));
    // Starting kubi-connect runs a process that takes the owner's Kubi jobs.
    assert.ok(ownerOnly.includes('kubiRunner'));
    // MCP connections run third-party code inside every session on the machine,
    // and their status report names the host's servers. Both of the last two also
    // reach further than they read: authorizing signs the *host* in to a
    // third-party account, and a status read may bring a session's query (and so
    // a CLI child) up on the host's machine.
    assert.ok(ownerOnly.includes('addMcpConnection'));
    assert.ok(ownerOnly.includes('updateMcpConnection'));
    assert.ok(ownerOnly.includes('removeMcpConnection'));
    assert.ok(ownerOnly.includes('reviewMcpConnections'));
    assert.ok(ownerOnly.includes('authorizeMcpConnection'));
    assert.ok(ownerOnly.includes('mcpServerStatus'));
    assert.ok(ownerOnly.includes('authLogout'));
    // Spends a scarce reset credit on the host's OpenAI account.
    assert.ok(ownerOnly.includes('openaiConsumeResetCredit'));
    assert.ok(ownerOnly.includes('installUpdate'));
    assert.ok(ownerOnly.includes('checkForUpdate'));
    assert.ok(ownerOnly.includes('pickFolder'));
    // The host's own TypeSafe key, billed to them.
    assert.ok(ownerOnly.includes('setTypesafeKey'));
    assert.ok(ownerOnly.includes('clearTypesafeKey'));
    // Generations run on keys Lines pays for, and the library is the owner's.
    assert.ok(ownerOnly.includes('genSubmit'));
    assert.ok(ownerOnly.includes('genRequest'));
    assert.ok(ownerOnly.includes('genUpload'));

    for (const scope of ['machine', 'session'] as const) {
      for (const type of ownerOnly) {
        const verdict = authorizeMessage(msg(type), guest('collaborator', { scope, sessionIds: ['s1'] }));
        assert.equal(verdict.ok, false, `${type} must stay owner-only at ${scope} scope`);
      }
    }
  });

  test('push registration is open to every connection; the handler scopes guests', () => {
    // A guest row is stored apart and pushed only within the socket's reach (see
    // PushNotifier.registerGuest), so the gate itself admits even a view-only
    // session guest.
    assert.deepEqual(MESSAGE_AUTHZ.registerPush, { needs: 'connection' });
    assert.deepEqual(MESSAGE_AUTHZ.unregisterPush, { needs: 'connection' });
    const viewer = guest('view', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage(msg('registerPush'), viewer).ok, true);
    assert.equal(authorizeMessage(msg('unregisterPush'), viewer).ok, true);
  });

  test('only Full access can change the permission mode', () => {
    // It is the guard around every other capability, so it is the one control a
    // Collaborator still cannot touch.
    for (const preset of ['view', 'prompt', 'collaborator'] as const) {
      assert.equal(authorizeMessage(msg('setPermissionMode'), guest(preset)).ok, false, preset);
    }
    assert.equal(authorizeMessage(msg('setPermissionMode'), guest('full')).ok, true);
  });

  test('Design mode, Settle plan and revoking "Allow all" ride the permission-mode cap', () => {
    for (const type of ['setPlanDesign', 'settlePlanDesign', 'clearPlanAllowAll'] as const) {
      assert.deepEqual(MESSAGE_AUTHZ[type], { needs: 'session', cap: 'setPermissionMode' });
      for (const preset of ['view', 'prompt', 'collaborator'] as const) {
        assert.equal(authorizeMessage(msg(type), guest(preset)).ok, false, `${type} ${preset}`);
      }
      assert.equal(authorizeMessage(msg(type), guest('full')).ok, true, type);
    }
  });

  test('approving a plan later rides the cap that answers its card', () => {
    assert.deepEqual(MESSAGE_AUTHZ.approvePlan, { needs: 'session', cap: 'approvePermissions' });
    assert.equal(authorizeMessage(msg('approvePlan'), guest('view')).ok, false);
    assert.equal(authorizeMessage(msg('approvePlan'), guest('prompt')).ok, false);
    assert.equal(authorizeMessage(msg('approvePlan'), guest('collaborator')).ok, true);
  });

  test('archive, complete and delete need Full access, not collaborator', () => {
    const lifecycle = ['archiveSession', 'unarchiveSession', 'renameSession', 'completeSession', 'deleteSession'] as const;
    assert.deepEqual(MESSAGE_AUTHZ.archiveSession, { needs: 'session', cap: 'manageSessions' });
    assert.deepEqual(MESSAGE_AUTHZ.renameSession, { needs: 'session', cap: 'manageSessions' });
    assert.deepEqual(MESSAGE_AUTHZ.unarchiveSession, { needs: 'session', cap: 'manageSessions' });
    assert.deepEqual(MESSAGE_AUTHZ.completeSession, { needs: 'session', cap: 'manageSessions' });
    assert.deepEqual(MESSAGE_AUTHZ.deleteSession, { needs: 'session', cap: 'deleteSessions' });
    for (const type of lifecycle) {
      assert.equal(authorizeMessage(msg(type), guest('collaborator')).ok, false, type);
      assert.equal(authorizeMessage(msg(type), guest('full')).ok, true, type);
      // Session scope still clamps to the grant's own sessions.
      const scoped = guest('full', { scope: 'session', sessionIds: ['s1'] });
      assert.equal(authorizeMessage(msg(type, 's1'), scoped).ok, true, type);
      assert.equal(authorizeMessage(msg(type, 's2'), scoped).ok, false, type);
    }
    // Archiving does not imply deleting: the caps are separate.
    const archiver = access({ manageSessions: true });
    assert.equal(authorizeMessage(msg('archiveSession'), archiver).ok, true);
    assert.equal(authorizeMessage(msg('renameSession'), archiver).ok, true);
    assert.equal(authorizeMessage(msg('deleteSession'), archiver).ok, false);
  });

  test('Full access still cannot reshape the host’s library or machine', () => {
    for (const type of ['saveWorkflow', 'deleteWorkflow', 'saveSettings', 'runRecipe'] as const) {
      assert.equal(authorizeMessage(msg(type), guest('full')).ok, false, type);
    }
  });

  test('a guest cannot quiet the owner’s inbox', () => {
    for (const preset of ['view', 'full'] as const) {
      assert.equal(authorizeMessage(msg('markSeen'), guest(preset)).ok, false, preset);
      assert.equal(authorizeMessage(msg('setInboxHidden'), guest(preset)).ok, false, preset);
    }
  });

  test('view only may watch but not act', () => {
    const viewer = guest('view');
    assert.equal(authorizeMessage(msg('loadTranscript'), viewer).ok, true);
    assert.equal(authorizeMessage(msg('ackSession'), viewer).ok, true);
    assert.equal(authorizeMessage(msg('prompt'), viewer).ok, false);
    assert.equal(authorizeMessage(msg('interrupt'), viewer).ok, false);
    assert.equal(authorizeMessage(msg('permissionResponse'), viewer).ok, false);
  });

  test('can prompt may prompt, but not stop, retry or approve', () => {
    const prompter = guest('prompt');
    assert.equal(authorizeMessage(msg('prompt'), prompter).ok, true);
    assert.equal(authorizeMessage(msg('interrupt'), prompter).ok, false);
    assert.equal(authorizeMessage(msg('retryTurn'), prompter).ok, false);
    assert.equal(authorizeMessage(msg('permissionResponse'), prompter).ok, false);
    assert.equal(authorizeMessage(msg('setModel'), prompter).ok, false);
    // Effort rides the setModel cap rather than one of its own, so it has to be
    // denied in exactly the same places.
    assert.equal(authorizeMessage(msg('setReasoningEffort'), prompter).ok, false);
    // Answering a routing suggestion switches model and effort, so it rides the
    // same cap — and so does pausing routing.
    assert.equal(authorizeMessage(msg('routingChoice'), prompter).ok, false);
    assert.equal(authorizeMessage(msg('setRoutingPaused'), prompter).ok, false);
    // Per-run step overrides are the same model/effort choice, made ahead.
    assert.equal(authorizeMessage(msg('setWorkflowStepOverrides'), prompter).ok, false);
  });

  test('spoken answers and speech streams need the prompt capability, guests included; model downloads are owner-only', () => {
    for (const type of ['speak', 'speakCancel', 'ttsStatus', 'voiceStart', 'voiceAudio', 'voiceStop'] as const) {
      assert.deepEqual(MESSAGE_AUTHZ[type], { needs: 'cap', cap: 'prompt' }, type);
      assert.equal(authorizeMessage(msg(type), access({ prompt: true })).ok, true, `${type} with prompt`);
      assert.equal(authorizeMessage(msg(type), access({})).ok, false, `${type} without prompt`);
      // A session-scoped guest too: nothing in the message names a session.
      assert.equal(
        authorizeMessage(msg(type), access({ prompt: true }, { scope: 'session', sessionIds: ['other'] } as never)).ok,
        true,
        `${type} on a session grant`,
      );
    }
    assert.equal(MESSAGE_AUTHZ.installTtsModel.needs, 'owner');
    assert.equal(authorizeMessage(msg('installTtsModel'), guest('collaborator')).ok, false);
    assert.equal(MESSAGE_AUTHZ.installVoiceModels.needs, 'owner');
    assert.equal(authorizeMessage(msg('installVoiceModels'), guest('collaborator')).ok, false);
  });

  test('setWorkflowStepOverrides is session-scoped on the setModel cap', () => {
    assert.deepEqual(MESSAGE_AUTHZ.setWorkflowStepOverrides, { needs: 'session', cap: 'setModel' });
    const scoped = guest('collaborator', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage(msg('setWorkflowStepOverrides', 's1'), scoped).ok, true);
    assert.equal(authorizeMessage(msg('setWorkflowStepOverrides', 's2'), scoped).ok, false);
  });

  test('setPendingWorkflow needs the session and createSessions', () => {
    // Picking a workflow for a fresh session is creating a workflow session.
    assert.deepEqual(MESSAGE_AUTHZ.setPendingWorkflow, { needs: 'session', cap: 'createSessions' });
    const machine = guest('collaborator', { scope: 'machine' });
    assert.equal(authorizeMessage(msg('setPendingWorkflow', 's1'), machine).ok, true);
    // A session share never holds createSessions, whatever its preset.
    const scoped = guest('full', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage(msg('setPendingWorkflow', 's1'), scoped).ok, false);
    assert.equal(authorizeMessage(msg('setPendingWorkflow', 's1'), guest('prompt')).ok, false);
    const noCreate = access({ prompt: true, setModel: true, manageWorkflow: true });
    assert.equal(authorizeMessage(msg('setPendingWorkflow', 's1'), noCreate).ok, false);
  });

  test('editQueued follows prompt, not interrupt', () => {
    // Named on purpose: editQueued sits at `prompt` while cancelQueued sits at
    // `interrupt`, which reads as an inconsistency worth "tidying up". It is not.
    // The Can prompt preset is the one whose prompts land paused for approval, so
    // moving this to `interrupt` would deny a guest the fix of their own pending
    // prompt — the main reason the message exists.
    assert.equal(authorizeMessage(msg('editQueued'), guest('prompt')).ok, true);
    assert.equal(authorizeMessage(msg('editQueued'), guest('collaborator')).ok, true);
    assert.equal(authorizeMessage(msg('editQueued'), guest('view')).ok, false);
  });

  test('interjectQueued is a prompt, and its owner gate is not in this table', () => {
    // The split a future reader will get wrong. This table says "may you deliver a
    // prompt at all" — View only cannot, Can prompt can. What it *cannot* express
    // is "prompt but not `promptNeedsApproval`": a Can prompt guest passes here and
    // is then refused by SessionManager.interjectQueued's first line, so they can
    // never release their own held prompt onto the owner's machine. That refusal is
    // asserted in sessions.queue.test.ts, not here.
    assert.equal(authorizeMessage(msg('interjectQueued'), guest('view')).ok, false);
    assert.equal(authorizeMessage(msg('interjectQueued'), guest('prompt')).ok, true);
  });

  test('forkLockedSession needs the prompt cap: the copy exists to be prompted', () => {
    assert.equal(authorizeMessage(msg('forkLockedSession'), guest('view')).ok, false);
    assert.equal(authorizeMessage(msg('forkLockedSession'), guest('prompt')).ok, true);
  });

  test('a collaborator may drive a turn but still not delete the session', () => {
    const collab = guest('collaborator');
    assert.equal(authorizeMessage(msg('prompt'), collab).ok, true);
    assert.equal(authorizeMessage(msg('interrupt'), collab).ok, true);
    assert.equal(authorizeMessage(msg('permissionResponse'), collab).ok, true);
    assert.equal(authorizeMessage(msg('workflowApprove'), collab).ok, true);
    assert.equal(authorizeMessage(msg('workflowPackageControl'), collab).ok, false);
    assert.equal(authorizeMessage(msg('setModel'), collab).ok, true);
    assert.equal(authorizeMessage(msg('setReasoningEffort'), collab).ok, true);
    assert.equal(authorizeMessage(msg('setWorkflowStepOverrides'), collab).ok, true);
    assert.equal(authorizeMessage(msg('routingChoice'), collab).ok, true);
    assert.equal(authorizeMessage(msg('deleteSession'), collab).ok, false);
  });

  test('a session-scoped guest cannot reach a sibling session', () => {
    // The single most important negative case: holding a share on one session
    // must not be holding one on everything else on that machine.
    const scoped = guest('collaborator', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage(msg('prompt', 's1'), scoped).ok, true);
    assert.equal(authorizeMessage(msg('prompt', 's2'), scoped).ok, false);
    assert.equal(authorizeMessage(msg('loadTranscript', 's2'), scoped).ok, false);
    assert.equal(authorizeMessage(msg('interrupt', 's2'), scoped).ok, false);
  });

  test('a session-scoped guest with an empty list reaches nothing', () => {
    const empty = guest('collaborator', { scope: 'session', sessionIds: [] });
    assert.equal(authorizeMessage(msg('prompt', 's1'), empty).ok, false);
  });

  test('a session-scoped grant cannot create sessions', () => {
    // createSessions is machine-scope only: a session share has no folder to
    // create in, and creating one would escape the grant entirely.
    const scoped = guest('collaborator', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage(msg('createSession'), scoped).ok, false);
    const machine = guest('collaborator', { scope: 'machine' });
    assert.equal(authorizeMessage(msg('createSession'), machine).ok, true);
  });

  test('a session-scoped message with no sessionId is denied, not defaulted', () => {
    const scoped = guest('collaborator', { scope: 'session', sessionIds: ['s1'] });
    assert.equal(authorizeMessage({ type: 'prompt' } as ClientMessage, scoped).ok, false);
  });

  test('a denial always carries a reason a person can act on', () => {
    for (const type of Object.keys(MESSAGE_AUTHZ) as ClientMessage['type'][]) {
      const verdict = authorizeMessage(msg(type), access({}));
      if (!verdict.ok) assert.ok(verdict.reason.length > 10, `${type} needs a real reason`);
    }
  });
});

/**
 * `auth` is socket-level traffic, so the table lets every connection send it —
 * a guest's browser relays its own token every 50s. That makes the handler the
 * only thing standing between that token and the host's storage credential, and
 * it asks tokenRefreshAction. Both halves are pinned here, side by side: if the
 * classification ever tightens this stays true, and if the handler ever trusts
 * the table instead, the second half fails.
 */
describe('a refreshed token on a guest link', () => {
  test('passes the message gate — it is socket-level traffic', () => {
    assert.equal(MESSAGE_AUTHZ.auth.needs, 'connection');
    assert.equal(authorizeMessage(msg('auth'), guest('full')).ok, true);
  });

  test('never becomes the host context’s token, however it arrived', () => {
    for (const relayed of [true, false]) {
      for (const authEnabled of [true, false]) {
        assert.equal(tokenRefreshAction({ owner: false, relayed }, authEnabled), 'ignore');
      }
    }
  });

  test('an owner’s refresh still lands: relayed on the relay’s word, direct only when re-verifiable', () => {
    assert.equal(tokenRefreshAction({ owner: true, relayed: true }, false), 'accept');
    assert.equal(tokenRefreshAction({ owner: true, relayed: false }, true), 'verify');
    // A desktop install has no CLERK_SECRET_KEY: a direct socket's token cannot be
    // checked, so it is not believed — this was the LAN peer's way in.
    assert.equal(tokenRefreshAction({ owner: true, relayed: false }, false), 'ignore');
  });
});

describe('the Design pane for a Full-access guest', () => {
  // A Full guest opens the owner's Kubi document in their own pane, but the
  // agent's design calls and the runner stay the owner's: the guest's tab is
  // signed in to the guest's Kubi account, and the runner takes the owner's jobs.
  test('a Full guest still cannot claim or answer a design call, or touch the runner', () => {
    for (const scope of ['machine', 'session'] as const) {
      const full = guest('full', { scope, sessionIds: ['s1'] });
      for (const type of ['kubiDesignClaim', 'kubiDesignResult', 'kubiRunner', 'kubiPreview', 'kubiPreviewShot', 'designsSeen'] as const) {
        assert.equal(authorizeMessage(msg(type), full).ok, false, `${type} for a ${scope} Full guest`);
      }
    }
  });

  test('may have the looks of its page saved, like the owner, and nobody short of Full access', () => {
    assert.equal(authorizeMessage(msg('kubiLooks'), OWNER_ACCESS).ok, true);
    assert.equal(authorizeMessage(msg('kubiLooks'), guest('full')).ok, true);
    assert.equal(authorizeMessage(msg('kubiLooks'), guest('full', { scope: 'session', sessionIds: ['s1'] })).ok, true);
    assert.equal(authorizeMessage(msg('kubiLooks', 's2'), guest('full', { scope: 'session', sessionIds: ['s1'] })).ok, false);
    for (const preset of ['view', 'prompt', 'collaborator'] as const) {
      assert.equal(authorizeMessage(msg('kubiLooks'), guest(preset)).ok, false, preset);
    }
  });

  test('only Full access may link a document; the collaborator preset may not', () => {
    assert.equal(authorizeMessage(msg('setSessionDesign'), guest('full')).ok, true);
    assert.equal(authorizeMessage(msg('setSessionDesign'), guest('collaborator')).ok, false);
  });
});

describe('saveSessionLayout', () => {
  test('a machine guest who may manage sessions can save the layout; view-only and session guests cannot', () => {
    const save = { type: 'saveSessionLayout', layout: {} } as ClientMessage;
    assert.equal(authorizeMessage(save, guest('full', { scope: 'machine' })).ok, true);
    assert.equal(authorizeMessage(save, guest('view', { scope: 'machine' })).ok, false);
    assert.equal(authorizeMessage(save, guest('full', { scope: 'session', sessionIds: ['s1'] })).ok, false);
  });
});
