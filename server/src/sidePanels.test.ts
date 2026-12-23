import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flipSidePanels, hiddenChat } from '../../web/src/lib/sidePanels.ts';

describe('flipSidePanels', () => {
  it('hides both and brings both back', () => {
    const hidden = flipSidePanels({ projects: true, chat: true }, null);
    assert.deepEqual(hidden, { open: { projects: false, chat: false }, hid: { projects: true, chat: true } });
    assert.deepEqual(flipSidePanels(hidden.open, hidden.hid).open, { projects: true, chat: true });
  });

  it('brings back only the one that was open', () => {
    for (const open of [
      { projects: true, chat: false },
      { projects: false, chat: true },
    ]) {
      const hidden = flipSidePanels(open, null);
      assert.deepEqual(hidden, { open: { projects: false, chat: false }, hid: open });
      assert.deepEqual(flipSidePanels(hidden.open, hidden.hid), { open, hid: null });
    }
  });

  it('opens everything when it hid nothing', () => {
    assert.deepEqual(flipSidePanels({ projects: false, chat: false }, null).open, { projects: true, chat: true });
  });

  it('hides over what it remembered', () => {
    const next = flipSidePanels({ projects: false, chat: true }, { projects: true, chat: true });
    assert.deepEqual(next.hid, { projects: false, chat: true });
  });

  it('leaves the chat out without a Design pane', () => {
    const hidden = flipSidePanels({ projects: true, chat: null }, null);
    assert.deepEqual(hidden, { open: { projects: false, chat: null }, hid: { projects: true, chat: false } });
    assert.deepEqual(flipSidePanels(hidden.open, hidden.hid).open, { projects: true, chat: null });
    // It hid a chat whose pane has closed since: the press still opens something.
    assert.deepEqual(flipSidePanels({ projects: false, chat: null }, { projects: false, chat: true }).open, {
      projects: true,
      chat: null,
    });
  });
});

describe('hiddenChat', () => {
  it('is null with no Design pane on screen', () => {
    assert.equal(hiddenChat({ designSession: null, chatHidden: { a: true } }), null);
  });

  it('is null while the chat is shown', () => {
    assert.equal(hiddenChat({ designSession: 'a', chatHidden: {} }), null);
  });

  it('names the session whose chat is hidden', () => {
    assert.equal(hiddenChat({ designSession: 'a', chatHidden: { a: true } }), 'a');
  });

  it('ignores a chat hidden in another session', () => {
    assert.equal(hiddenChat({ designSession: 'a', chatHidden: { b: true } }), null);
  });
});
