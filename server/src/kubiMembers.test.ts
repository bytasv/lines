import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  fullGuestEmails,
  membersAfter,
  membersDiff,
  readSentMembers,
  writeSentMembers,
  type MemberGrant,
  type MemberStore,
} from '../../web/src/lib/kubiMembers.ts';

/**
 * Who the owner's Design pane makes a member of the session's Kubi document:
 * the people with Full access to the session or its machine, and nobody once
 * that access is gone.
 */

const grant = (over: Partial<MemberGrant> & { email?: string | null }): MemberGrant => {
  const { email = 'guest@example.com', ...rest } = over;
  return { kind: 'machine', deviceId: 'dev-1', preset: 'full', profile: email === null ? null : { email }, ...rest };
};

describe('fullGuestEmails', () => {
  test('Full grants on this machine, or on this session, count', () => {
    const emails = fullGuestEmails(
      [
        grant({ email: 'Machine@Example.com' }),
        grant({ kind: 'session', sessionId: 's1', email: 'session@example.com' }),
        grant({ kind: 'session', sessionId: 's1', email: 'machine@example.com' }),
      ],
      'dev-1',
      's1',
    );
    assert.deepEqual(emails, ['machine@example.com', 'session@example.com']);
  });

  test('every other preset, machine and session is left out', () => {
    const emails = fullGuestEmails(
      [
        grant({ preset: 'collaborator', email: 'collab@example.com' }),
        grant({ preset: 'view', email: 'view@example.com' }),
        grant({ preset: null, email: 'custom@example.com' }),
        grant({ deviceId: 'dev-2', email: 'other-machine@example.com' }),
        grant({ kind: 'session', sessionId: 's2', email: 'other-session@example.com' }),
        grant({ email: null }),
      ],
      'dev-1',
      's1',
    );
    assert.deepEqual(emails, []);
  });
});

describe('membersDiff', () => {
  test('adds the new, removes the revoked and the downgraded', () => {
    // b was downgraded to collaborator (no longer in the Full list), c is new.
    assert.deepEqual(membersDiff(['a@x.io', 'c@x.io'], ['a@x.io', 'b@x.io']), { add: ['c@x.io'], remove: ['b@x.io'] });
  });
  test('nothing to send when nothing changed, case and order aside', () => {
    assert.equal(membersDiff(['B@x.io', 'a@x.io'], ['a@x.io', 'b@x.io']), null);
    assert.equal(membersDiff([], []), null);
  });
});

describe('membersAfter', () => {
  test('a failed add is not recorded (retried next time), a failed remove stays (retried too)', () => {
    const diff = { add: ['new@x.io', 'ok@x.io'], remove: ['gone@x.io', 'stuck@x.io'] };
    const after = membersAfter(['gone@x.io', 'kept@x.io', 'stuck@x.io'], diff, [
      { email: 'new@x.io' },
      { email: 'stuck@x.io' },
    ]);
    assert.deepEqual(after, ['kept@x.io', 'ok@x.io', 'stuck@x.io']);
    assert.deepEqual(membersDiff(['kept@x.io', 'new@x.io', 'ok@x.io'], after), { add: ['new@x.io'], remove: ['stuck@x.io'] });
  });
});

describe('sent members per document', () => {
  const memory = (): MemberStore & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };
  test('round-trips per document, and reads junk as none', () => {
    const store = memory();
    writeSentMembers(store, 'p1', ['B@x.io', 'a@x.io']);
    assert.deepEqual(readSentMembers(store, 'p1'), ['a@x.io', 'b@x.io']);
    assert.deepEqual(readSentMembers(store, 'p2'), []);
    store.data.set('lines.kubiMembers.p3', '{nope');
    assert.deepEqual(readSentMembers(store, 'p3'), []);
  });
});
