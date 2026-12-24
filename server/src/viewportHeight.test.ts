import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { standaloneScreenHeight } from '../../web/src/lib/screenHeight.ts';

/** The cap on the shell's height in an iPhone home-screen app, on heights logged from a real one. */

const iphone = {
  standalone: true,
  screenWidth: 393,
  screenHeight: 852,
  innerWidth: 393,
  visualHeight: 852,
  scale: 1,
};

describe('standaloneScreenHeight', () => {
  test('is the screen, whichever height iOS reports', () => {
    for (const visualHeight of [793, 812, 852]) {
      assert.equal(standaloneScreenHeight({ ...iphone, visualHeight }), 852, `${visualHeight}px`);
    }
  });

  test('is off while the keyboard is up', () => {
    assert.equal(standaloneScreenHeight({ ...iphone, visualHeight: 449 }), null);
  });

  test('is off in landscape, where iOS still reports the portrait screen', () => {
    assert.equal(standaloneScreenHeight({ ...iphone, innerWidth: 852, visualHeight: 393 }), null);
  });

  test('does not take a pinch zoom for a keyboard', () => {
    assert.equal(standaloneScreenHeight({ ...iphone, visualHeight: 426, scale: 2 }), 852);
  });

  test('is off in an iPad window narrower than the screen', () => {
    const ipad = { ...iphone, screenWidth: 820, screenHeight: 1180, visualHeight: 1180 };
    assert.equal(standaloneScreenHeight({ ...ipad, innerWidth: 393 }), null);
    assert.equal(standaloneScreenHeight({ ...ipad, innerWidth: 820 }), 1180);
  });

  test('is off outside a home-screen app', () => {
    assert.equal(standaloneScreenHeight({ ...iphone, standalone: false }), null);
  });
});
