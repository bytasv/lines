import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chatCovered, isPreviewing } from '../../web/src/lib/fullPreview.ts';

describe('isPreviewing', () => {
  const open = { ready: true, mode: 'preview' as const, problem: null, picturing: false };

  it('is an open document in Preview', () => {
    assert.equal(isPreviewing(open), true);
    assert.equal(isPreviewing({ ...open, mode: 'design' }), false);
  });

  it('is not one still loading, with a problem to show, or being photographed', () => {
    assert.equal(isPreviewing({ ...open, ready: false }), false);
    assert.equal(isPreviewing({ ...open, problem: 'signedOut' }), false);
    assert.equal(isPreviewing({ ...open, picturing: true }), false);
  });
});

describe('chatCovered', () => {
  const plain = { previewSession: null, designSession: 'a', chatHidden: {} };

  it('covers the chat while previewing, and not after', () => {
    assert.equal(chatCovered({ ...plain, previewSession: 'a' }), true);
    assert.equal(chatCovered(plain), false);
  });

  it('still covers a chat hidden beside its Design pane', () => {
    assert.equal(chatCovered({ ...plain, chatHidden: { a: true } }), true);
    assert.equal(chatCovered({ ...plain, chatHidden: { b: true } }), false);
  });
});
