import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attachedKubiSelection,
  dismissKubiSelection,
  kubiSelectionMention,
  setKubiSelection,
} from '../../web/src/lib/kubiSelection.ts';

/**
 * The Kubi canvas selection as the composer attaches it: an @mention whose
 * expansion names the layers by id, so the agent can target exactly them.
 */

const sel = (ids: string[]) => ({
  pageId: 'page-1',
  items: ids.map((id, i) => ({ id, name: `Layer ${i + 1}`, width: i === 0 ? 320 : null, height: i === 0 ? 48 : null })),
});

test('the mention names every layer by id and size, and says how to change them', () => {
  const m = kubiSelectionMention(sel(['n1', 'inst~n2']));
  assert.equal(m.kind, 'kubi');
  assert.equal(m.label, 'Kubi: Layer 1 +1');
  assert.match(m.expansion, /page page-1/);
  assert.match(m.expansion, /#n1 "Layer 1" 320×48/);
  assert.match(m.expansion, /#inst~n2 "Layer 2"$/m);
  assert.match(m.expansion, /mcp__lines__render_design/);
  assert.match(m.expansion, /a 3D scene with mcp__lines__edit_3d/);
});

test('things picked in a drawing come with what they are and measure, and are changed by the drawing’s id and theirs', () => {
  const s = {
    pageId: 'page-2',
    items: [
      { id: 'sofa', name: 'Sofa', width: null, height: null, kind: 'group', size: '228 × 95 × 88 cm', drawing: 'Scene3D-1' },
      { id: 'w3', name: 'Wall 3', width: null, height: null, kind: 'wall', drawing: 'Scene3D-1' },
    ],
  };
  const { expansion } = kubiSelectionMention(s);
  assert.match(expansion, /\(page page-2, the drawing #Scene3D-1\)/);
  assert.match(expansion, /#sofa "Sofa" group, 228 × 95 × 88 cm$/m);
  assert.match(expansion, /#w3 "Wall 3" wall$/m);
  assert.match(expansion, /They are in a drawing\. What is in one is changed with mcp__lines__edit_3d: the drawing's id as `nodeId`/);
  assert.doesNotMatch(expansion, /render_design/);
});

test('of several notes the last says how to change what they are about, on web pages and in drawings', () => {
  const wall = { pageId: 'page-2', items: [{ id: 'w3', name: 'Wall 3', width: null, height: null, kind: 'wall', drawing: 'Scene3D-1' }] };
  assert.doesNotMatch(kubiSelectionMention(wall, { note: 1 }).expansion, /mcp__lines__/);
  const last = (about: ReturnType<typeof sel>[]) => kubiSelectionMention(about.at(-1)!, { note: about.length, about }).expansion;
  assert.match(last([sel(['n1']), wall]), /Change the layers of each note with mcp__lines__render_design[^]*What is in a drawing is changed with mcp__lines__edit_3d/);
  assert.match(last([wall, sel(['n1'])]), /mcp__lines__render_design[^]*What is in a drawing is changed/);
  assert.doesNotMatch(last([sel(['n1']), sel(['n2'])]), /drawing/);
});

test('attached until dismissed; a new selection is attached again', () => {
  setKubiSelection('s1', sel(['n1']));
  assert.deepEqual(attachedKubiSelection('s1')?.items.map((i) => i.id), ['n1']);
  dismissKubiSelection('s1');
  assert.equal(attachedKubiSelection('s1'), null);
  setKubiSelection('s1', sel(['n1']));
  assert.equal(attachedKubiSelection('s1'), null, 'the same selection stays dismissed');
  setKubiSelection('s1', sel(['n2']));
  assert.deepEqual(attachedKubiSelection('s1')?.items.map((i) => i.id), ['n2']);
  setKubiSelection('s1', null);
  assert.equal(attachedKubiSelection('s1'), null);
  assert.equal(attachedKubiSelection('other'), null, 'per session');
});
