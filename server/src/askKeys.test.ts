import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { askKeyAction, isTyping } from '../../web/src/lib/askKeys.ts';

describe('askKeyAction', () => {
  const ctx = { count: 3, own: true };

  test('number keys pick, one past the options is the own answer', () => {
    assert.deepEqual(askKeyAction('1', ctx), { type: 'pick', index: 0 });
    assert.deepEqual(askKeyAction('3', ctx), { type: 'pick', index: 2 });
    assert.deepEqual(askKeyAction('4', ctx), { type: 'own' });
    assert.equal(askKeyAction('5', ctx), null);
    assert.equal(askKeyAction('4', { count: 3 }), null);
  });

  test('arrows move, Enter enters, Esc goes back', () => {
    assert.deepEqual(askKeyAction('ArrowDown', ctx), { type: 'move', delta: 1 });
    assert.deepEqual(askKeyAction('ArrowUp', ctx), { type: 'move', delta: -1 });
    assert.deepEqual(askKeyAction('Enter', ctx), { type: 'enter' });
    assert.deepEqual(askKeyAction('Escape', ctx), { type: 'back' });
    assert.equal(askKeyAction('a', ctx), null);
  });

  test('space toggles only in a multiSelect question', () => {
    assert.deepEqual(askKeyAction(' ', { ...ctx, multi: true }), { type: 'toggle' });
    assert.equal(askKeyAction(' ', ctx), null);
  });

  test('nothing inside a text field or with a modifier held', () => {
    for (const key of ['1', 'ArrowDown', 'Enter', 'Escape', ' ']) {
      assert.equal(askKeyAction(key, { ...ctx, multi: true, typing: true }), null, key);
      assert.equal(askKeyAction(key, { ...ctx, multi: true, modifiers: true }), null, key);
    }
  });
});

describe('isTyping', () => {
  test('text fields and editable elements', () => {
    assert.equal(isTyping({ tagName: 'INPUT' }), true);
    assert.equal(isTyping({ tagName: 'TEXTAREA' }), true);
    assert.equal(isTyping({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(isTyping({ tagName: 'BUTTON' }), false);
    assert.equal(isTyping(null), false);
  });
});
