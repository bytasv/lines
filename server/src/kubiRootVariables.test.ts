import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { ROOT_VARIABLES } from '../../.kubi/rootVariables.ts';

/**
 * Kubi renders each island in a shadow root, where index.css's `:root` rules match nothing, so
 * `.kubi/rootVariables.ts` carries the same values onto the island's wrapper (kubi.config.tsx). This
 * keeps the copy in step: every dark-scheme root variable index.css declares, with the same value,
 * and none it no longer declares.
 */

/** Set elsewhere for islands: the decorators size each window, kubi.config.tsx pins the insets to 0px. */
const SET_ELSEWHERE = new Set(['--lines-viewport', '--lines-safe-top', '--lines-keyboard']);

/** The page root, as the app styles it in the dark scheme Kubi renders islands in. */
const DARK_ROOT = /^:root(?::root)?(?:\[data-mantine-color-scheme='dark'\])?$/;

const read = (relative: string) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Every top-level rule's selector and body; an at-rule's nested rules are skipped whole. */
function topLevelRules(css: string): { selector: string; body: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: { selector: string; body: string }[] = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('{', at);
    if (open < 0) break;
    let depth = 1;
    let close = open + 1;
    while (close < text.length && depth > 0) {
      if (text[close] === '{') depth++;
      else if (text[close] === '}') depth--;
      close++;
    }
    rules.push({ selector: text.slice(at, open).trim(), body: text.slice(open + 1, close - 1) });
    at = close;
  }
  return rules;
}

function darkRootVariables(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { selector, body } of topLevelRules(css)) {
    if (body.includes('{') || !DARK_ROOT.test(selector)) continue;
    for (const [, name, value] of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      if (!SET_ELSEWHERE.has(name)) out[name] = normalize(value);
    }
  }
  return out;
}

test('islands get every dark-scheme root variable index.css declares, with its value', () => {
  const expected = darkRootVariables(read('../../web/src/index.css'));
  const copied = Object.fromEntries(Object.entries(ROOT_VARIABLES).map(([name, value]) => [name, normalize(value)]));
  assert.deepEqual(copied, expected);
  // The ones the 920px column and the shell surfaces depend on, by name, in case the parse ever finds nothing.
  assert.equal(ROOT_VARIABLES['--lines-transcript-width'], '920px');
  assert.ok(ROOT_VARIABLES['--lines-card'] && ROOT_VARIABLES['--lines-chrome']);
});

test('kubi.config.tsx puts them on the island wrapper and its overlays', () => {
  const config = read('../../.kubi/kubi.config.tsx');
  assert.match(config, /import \{ ROOT_VARIABLES \} from '\.\/rootVariables'/);
  assert.match(config, /\.\.\.ROOT_VARIABLES,/);
  assert.match(config, /Object\.entries\(ROOT_VARIABLES\)/);
});
