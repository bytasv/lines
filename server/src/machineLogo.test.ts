import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MACHINE_LOGO_MAX, isSafeMachineLogo } from '@lines/shared';
import { parseDevicePatch } from '../../storage/src/deviceAppearance.ts';

/**
 * A machine's custom logo is untrusted SVG shown to every guest of the machine.
 * The client renders it through `<img>` only; this check is the second layer.
 */
describe('isSafeMachineLogo', () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="red"/></svg>';

  test('accepts a plain SVG, with or without an XML prolog', () => {
    assert.equal(isSafeMachineLogo(ok), true);
    assert.equal(isSafeMachineLogo(`<?xml version="1.0" encoding="UTF-8"?>\n${ok}`), true);
  });

  test('accepts local and data references', () => {
    assert.equal(
      isSafeMachineLogo('<svg><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>'),
      true,
    );
    assert.equal(isSafeMachineLogo('<svg><image href="data:image/png;base64,AAAA"/></svg>'), true);
  });

  test('rejects scripts and event handlers', () => {
    assert.equal(isSafeMachineLogo('<svg><script>alert(1)</script></svg>'), false);
    assert.equal(isSafeMachineLogo('<svg onload="alert(1)"></svg>'), false);
    assert.equal(isSafeMachineLogo('<svg><a href="javascript:alert(1)"><rect/></a></svg>'), false);
  });

  test('rejects foreignObject', () => {
    assert.equal(isSafeMachineLogo('<svg><foreignObject><div/></foreignObject></svg>'), false);
  });

  test('rejects external references', () => {
    assert.equal(isSafeMachineLogo('<svg><image href="https://evil.example/x.png"/></svg>'), false);
    assert.equal(isSafeMachineLogo('<svg><use xlink:href="other.svg#a"/></svg>'), false);
    assert.equal(isSafeMachineLogo('<svg><rect fill="url(https://evil.example/p)"/></svg>'), false);
  });

  test('rejects oversize and non-SVG input', () => {
    const big = `<svg>${' '.repeat(MACHINE_LOGO_MAX)}</svg>`;
    assert.equal(isSafeMachineLogo(big), false);
    assert.equal(isSafeMachineLogo('<html><svg></svg></html>'), false);
    assert.equal(isSafeMachineLogo('not svg'), false);
    assert.equal(isSafeMachineLogo(42), false);
  });
});

describe('parseDevicePatch (PATCH /v1/devices/:id)', () => {
  test('any subset of fields, null clears', () => {
    assert.deepEqual(parseDevicePatch({ icon: 'rocket' }), { ok: true, data: { icon: 'rocket' } });
    assert.deepEqual(parseDevicePatch({ color: null, logoSvg: null }), {
      ok: true,
      data: { color: null, logoSvg: null },
    });
    assert.deepEqual(parseDevicePatch({ name: '  Desk  ' }), { ok: true, data: { name: 'Desk' } });
  });

  test('bad values are refused', () => {
    assert.equal(parseDevicePatch({ icon: 'nope' }).ok, false);
    assert.equal(parseDevicePatch({ color: '#fff' }).ok, false);
    assert.equal(parseDevicePatch({ logoSvg: '<svg onload="x()"></svg>' }).ok, false);
    assert.equal(parseDevicePatch({ name: '' }).ok, false);
    assert.equal(parseDevicePatch({ name: 'x'.repeat(65) }).ok, false);
    assert.equal(parseDevicePatch({}).ok, false);
    assert.equal(parseDevicePatch(null).ok, false);
  });
});
